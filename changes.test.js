import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync, chmodSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseChanges, buildChanges, applyChanges, undoChanges } from './changes.js';
import { createQueue } from './queue.js';

const folder = t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'changes-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const until = async check => { for (let i = 0; i < 300 && !check(); i++) await new Promise(r => setTimeout(r, 10)); assert.ok(check()); };

test('reads EDIT, FILE and DELETE blocks out of a reply and keeps the plain text', () => {
  const reply = 'I renamed it.\n\n```\n<<<<<<< EDIT src/a.js\nconst a = 1\n=======\nconst alpha = 1\n>>>>>>> END\n```\n<<<<<<< FILE docs/new.md\n# New\n>>>>>>> END\n<<<<<<< DELETE old.txt\n>>>>>>> END\nDone.';
  const { text, blocks } = parseChanges(reply);
  assert.equal(text, 'I renamed it.\n\nDone.');
  assert.deepEqual(blocks, [
    { kind: 'EDIT', path: 'src/a.js', search: 'const a = 1\n', replace: 'const alpha = 1\n' },
    { kind: 'FILE', path: 'docs/new.md', content: '# New\n' },
    { kind: 'DELETE', path: 'old.txt', content: null }]);
  assert.match(parseChanges('<<<<<<< EDIT a.js\nno separator\n>>>>>>> END').blocks[0].error, /=======/);
});

test('only text files inside the project folder can be changed', t => {
  const dir = folder(t);
  writeFileSync(join(dir, 'a.js'), 'const a = 1\nconst b = 1\nconst b = 1\n');
  mkdirSync(join(dir, 'real'));
  symlinkSync(join(dir, 'real'), join(dir, 'linked'));
  for (const path of ['../outside.js', '/etc/hosts', '.env', '.git/config', 'node_modules/x.js', 'secrets.json', 'id_rsa', 'photo.png', 'src/../../x.js'])
    assert.throws(() => buildChanges(dir, [{ kind: 'FILE', path, content: 'x' }]), /cannot be changed/, path);
  assert.throws(() => buildChanges(dir, [{ kind: 'FILE', path: 'linked/x.js', content: 'x' }]), /symlinks/);
  assert.throws(() => buildChanges(dir, [{ kind: 'EDIT', path: 'a.js', search: 'missing', replace: 'x' }]), /not found/);
  assert.throws(() => buildChanges(dir, [{ kind: 'EDIT', path: 'a.js', search: 'const b = 1\n', replace: 'x' }]), /more than once/);
  assert.throws(() => buildChanges(dir, [{ kind: 'EDIT', path: 'new.js', search: 'a', replace: 'b' }]), /does not exist yet/);
  assert.throws(() => buildChanges(dir, [{ kind: 'FILE', path: 'a.js', content: 'const a = 1\nconst b = 1\nconst b = 1\n' }]), /would not change/);
  assert.throws(() => buildChanges(dir, [{ kind: 'FILE', path: 'big.md', content: 'x'.repeat(128 * 1024 + 1) }]), /larger than/);
});

test('a big file and a new folder are fine; a file changed after the suggestion is never overwritten', t => {
  const dir = folder(t);
  const big = 'x'.repeat(20000) + '\nend\n';
  writeFileSync(join(dir, 'big.txt'), big);
  const changes = buildChanges(dir, [{ kind: 'EDIT', path: 'big.txt', search: 'end\n', replace: 'END\n' }, { kind: 'FILE', path: 'deep/er/new.py', content: 'print(1)' }]);
  assert.equal(changes.files[1].after, 'print(1)\n');
  writeFileSync(join(dir, 'big.txt'), 'someone else edited this\n');
  assert.throws(() => applyChanges(dir, changes), /changed since/);
  assert.equal(existsSync(join(dir, 'deep')), false);
  writeFileSync(join(dir, 'big.txt'), big);
  const saved = applyChanges(dir, changes);
  assert.equal(saved.git, false);
  assert.equal(readFileSync(join(dir, 'deep/er/new.py'), 'utf8'), 'print(1)\n');
  const undone = undoChanges(dir, saved);
  assert.equal(undone.status, 'undone');
  assert.equal(readFileSync(join(dir, 'big.txt'), 'utf8'), big);
  assert.equal(existsSync(join(dir, 'deep')), false, 'folders made by the change are removed again');
});

test('chat with "Can edit files" shows a change, saves it only on approval and undoes it from git', async t => {
  const dir = folder(t), project = join(dir, 'project');
  mkdirSync(project);
  const run = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  run('init', '-q');
  writeFileSync(join(project, 'a.js'), 'export const a = 1\n');
  writeFileSync(join(project, 'tool.sh'), 'echo hi\n');
  chmodSync(join(project, 'tool.sh'), 0o755);
  writeFileSync(join(project, 'unrelated.txt'), 'uncommitted work\n');
  const prompts = [];
  const reply = 'Renamed a, added a note and removed the script.\n<<<<<<< EDIT a.js\nexport const a = 1\n=======\nexport const alpha = 1\n>>>>>>> END\n<<<<<<< FILE notes/todo.md\n- check alpha\n>>>>>>> END\n<<<<<<< DELETE tool.sh\n>>>>>>> END';
  const queue = createQueue({ file: join(dir, 'state.json'), projects: [project], runAgent: async args => { prompts.push(args); return reply; } });
  t.after(() => queue.close());
  queue.dispatch({ type: 'chat', project, agent: 'claude', prompt: 'Rename a to alpha', edit: true });
  await until(() => queue.snapshot().chats[0].status === 'ready');
  let chat = queue.snapshot().chats[0];
  const message = chat.messages.at(-1);
  assert.match(prompts[0].prompt, /<<<<<<< EDIT/);
  assert.equal(prompts[0].write, undefined, 'the assistant itself never gets write access');
  assert.equal(chat.messages[0].edit, true);
  assert.equal(message.content, 'Renamed a, added a note and removed the script.');
  assert.equal(message.changes.status, 'pending');
  assert.deepEqual(message.changes.files.map(f => f.target), ['a.js', 'notes/todo.md', 'tool.sh']);
  assert.equal(readFileSync(join(project, 'a.js'), 'utf8'), 'export const a = 1\n', 'nothing is written before approval');

  assert.throws(() => queue.dispatch({ type: 'chatUndo', id: chat.id, changeId: message.changes.id }), /most recent saved/);
  queue.dispatch({ type: 'chatApprove', id: chat.id, changeId: message.changes.id });
  chat = queue.snapshot().chats[0];
  const saved = chat.messages.at(-1).changes;
  assert.equal(saved.status, 'applied');
  assert.equal(saved.git, true);
  assert.equal(run('cat-file', 'blob', saved.blobs[0]), 'export const a = 1\n', 'the old file is kept in git');
  assert.equal(readFileSync(join(project, 'a.js'), 'utf8'), 'export const alpha = 1\n');
  assert.equal(readFileSync(join(project, 'notes/todo.md'), 'utf8'), '- check alpha\n');
  assert.equal(existsSync(join(project, 'tool.sh')), false);
  assert.throws(() => queue.dispatch({ type: 'chatApprove', id: chat.id, changeId: saved.id }), /no longer waiting/);
  assert.equal(run('status', '--porcelain').includes('A '), false, 'nothing was staged or committed');

  writeFileSync(join(project, 'a.js'), 'later edit\n');
  assert.throws(() => queue.dispatch({ type: 'chatUndo', id: chat.id, changeId: saved.id }), /changed since/);
  writeFileSync(join(project, 'a.js'), 'export const alpha = 1\n');
  queue.dispatch({ type: 'chatUndo', id: chat.id, changeId: saved.id });
  assert.equal(queue.snapshot().chats[0].messages.at(-1).changes.status, 'undone');
  assert.equal(readFileSync(join(project, 'a.js'), 'utf8'), 'export const a = 1\n');
  assert.equal(existsSync(join(project, 'notes')), false);
  assert.equal(readFileSync(join(project, 'tool.sh'), 'utf8'), 'echo hi\n');
  assert.equal(statSync(join(project, 'tool.sh')).mode & 0o777, 0o755);
  assert.equal(readFileSync(join(project, 'unrelated.txt'), 'utf8'), 'uncommitted work\n');
});

test('rejecting writes nothing, a bad suggestion is explained, and the switch is off by default', async t => {
  const dir = folder(t);
  writeFileSync(join(dir, 'a.js'), 'x\n');
  let reply = '<<<<<<< FILE ../escape.js\nbad\n>>>>>>> END';
  const prompts = [];
  const queue = createQueue({ file: join(dir, '.state.json'), projects: [dir], runAgent: async args => { prompts.push(args); return reply; } });
  t.after(() => queue.close());
  queue.dispatch({ type: 'chat', project: dir, agent: 'codex', prompt: 'escape', edit: true });
  await until(() => queue.snapshot().chats[0].status === 'ready');
  let m = queue.snapshot().chats[0].messages.at(-1);
  assert.equal(m.changes, undefined);
  assert.match(m.changeError, /cannot be changed/);
  reply = '<<<<<<< FILE a.js\ny\n>>>>>>> END';
  const id = queue.snapshot().chats[0].id;
  queue.dispatch({ type: 'chat', id, agent: 'codex', prompt: 'change a', edit: true });
  await until(() => queue.snapshot().chats[0].status === 'ready');
  m = queue.snapshot().chats[0].messages.at(-1);
  queue.dispatch({ type: 'chatReject', id, changeId: m.changes.id });
  assert.equal(queue.snapshot().chats[0].messages.at(-1).changes.status, 'rejected');
  assert.equal(readFileSync(join(dir, 'a.js'), 'utf8'), 'x\n');
  queue.dispatch({ type: 'chat', id, agent: 'codex', prompt: 'just talk' });
  await until(() => queue.snapshot().chats[0].status === 'ready');
  assert.doesNotMatch(prompts.at(-1).prompt, /<<<<<<< EDIT/);
  assert.equal(queue.snapshot().chats[0].messages.at(-1).changes, undefined, 'without the switch, blocks are left as plain text');
});

test('a local model gets the edit rules and related code in its last message', async t => {
  const dir = folder(t);
  writeFileSync(join(dir, 'price.js'), 'export function price(x) { return x * 2 }\n');
  const calls = [];
  const queue = createQueue({ file: join(dir, '.state.json'), projects: [dir], runAgent: async args => { calls.push(args); args.onText?.('<<<<<<< EDIT price.js\nx * 2\n=======\nx * 3\n>>>>>>> END'); return 'done'; } });
  t.after(() => queue.close());
  queue.dispatch({ type: 'chat', project: dir, agent: 'ollama', model: 'qwen3.5:4b', prompt: 'make price triple', edit: true });
  await until(() => queue.snapshot().chats[0].status !== 'running');
  const last = calls[0].messages.at(-1).content;
  assert.match(last, /<<<<<<< EDIT/);
  assert.match(last, /price\.js/);
  assert.match(last, /The user asks:\nmake price triple$/);
  assert.equal(queue.snapshot().chats[0].messages.at(-1).changes.files[0].after, 'export function price(x) { return x * 3 }\n');
});

test('an Undo that fails part-way puts files back, so it can be tried again', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'undo-half-')));
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'a.js'), 'old a\n'); writeFileSync(join(dir, 'sub', 'b.js'), 'old b\n');
  const saved = applyChanges(dir, buildChanges(dir, [
    { kind: 'FILE', path: 'a.js', content: 'new a\n' }, { kind: 'FILE', path: 'sub/b.js', content: 'new b\n' }]));
  chmodSync(join(dir, 'sub'), 0o555);
  try { assert.throws(() => undoChanges(dir, saved), /Undo stopped.*try again/); }
  finally { chmodSync(join(dir, 'sub'), 0o755); }
  assert.equal(readFileSync(join(dir, 'a.js'), 'utf8'), 'new a\n', 'a.js is back to the saved version');
  undoChanges(dir, saved);
  assert.equal(readFileSync(join(dir, 'a.js'), 'utf8'), 'old a\n');
  assert.equal(readFileSync(join(dir, 'sub', 'b.js'), 'utf8'), 'old b\n');
});
