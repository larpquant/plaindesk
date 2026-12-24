// Bugs found in the 2026-12-22 review, one test each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, readFileSync, existsSync, statSync, chmodSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { decide, runSession } from './agent.js';
import { snapshotTree, changedFiles, undoWork, treeDiff, commitFiles, gitStatus } from './work.js';
import { createQueue } from './queue.js';
import { createServer } from './server.js';
import { editablePath } from './edit.js';
import { runAgent } from './runner.js';

const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'reliable-')));
const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
function repo() {
  const dir = folder();
  git(dir, 'init', '-q'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'user.email', 't@t');
  return dir;
}
const until = async (check, ms = 3000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw Error('timed out waiting'); await new Promise(r => setTimeout(r, 5)); } };
function fake(script) {
  return (cmd, args) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.pid = 999999; child.kill = () => {}; child.stdin.resume();
    setImmediate(() => script(child, args));
    return child;
  };
}
const line = (child, o) => child.stdout.write(JSON.stringify(o) + '\n');
const saved = (dir, data) => { const file = join(dir, 'state', 'workspace.json'); mkdirSync(join(dir, 'state')); writeFileSync(file, JSON.stringify(data)); return file; };

test('undo restores files whose names are not plain ASCII', () => {
  const dir = repo();
  writeFileSync(join(dir, 'café.txt'), 'old\n'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'x');
  const before = snapshotTree(dir);
  writeFileSync(join(dir, 'café.txt'), 'new\n');
  const after = snapshotTree(dir), files = changedFiles(dir, before, after);
  assert.deepEqual(files, [{ path: 'café.txt', status: 'M' }]);
  undoWork(dir, { before, after, files });
  assert.equal(readFileSync(join(dir, 'café.txt'), 'utf8'), 'old\n');
});

test('undo removes folders made for new files, and keeps folders with other files', () => {
  const dir = repo(); mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'a.txt'), 'a'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'x');
  const before = snapshotTree(dir);
  mkdirSync(join(dir, 'src', 'new', 'deep'), { recursive: true }); writeFileSync(join(dir, 'src', 'new', 'deep', '[é].txt'), 'b');
  const after = snapshotTree(dir);
  undoWork(dir, { before, after, files: changedFiles(dir, before, after) });
  assert.equal(existsSync(join(dir, 'src', 'new')), false);
  assert.match(treeDiff(dir, before, after), /b\/src\/new\/deep\/\[é\]\.txt/);
  assert.ok(existsSync(join(dir, 'src', 'a.txt')));
});

test('files with accents or web-framework brackets can be changed; hidden and secret ones still cannot', () => {
  for (const ok of ['café.txt', 'cafe\u0301.txt', '日本/ノート.md', 'app/[id]/page.tsx', 'app/(shop)/@modal/[...slug].tsx', 'a b.js']) assert.ok(editablePath(ok), ok);
  for (const no of ['.env', 'a/.git/x.js', '-rf.js', '../x.js', '/etc/x.txt', 'a,b.js', 'a\nb.js', 'a;b.js', '$(x).js', 'secret.json', 'é/credentials.json', 'node_modules/x.js']) assert.ok(!editablePath(no), no);
});

test('undo covers every changed file, also past 500', () => {
  const dir = repo();
  writeFileSync(join(dir, 'a.txt'), 'a'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'x');
  const before = snapshotTree(dir);
  for (let i = 0; i < 510; i++) writeFileSync(join(dir, 'n' + i + '.txt'), String(i));
  assert.equal(changedFiles(dir, before, snapshotTree(dir)).length, 510);
});

test('undo keeps executables executable in a folder inside a bigger repo', () => {
  const root = repo(), dir = join(root, 'sub'); mkdirSync(dir);
  writeFileSync(join(dir, 'run.sh'), 'old\n'); chmodSync(join(dir, 'run.sh'), 0o755); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'x');
  const before = snapshotTree(dir);
  writeFileSync(join(dir, 'run.sh'), 'new\n');
  const after = snapshotTree(dir);
  undoWork(dir, { before, after, files: changedFiles(dir, before, after) });
  assert.equal(readFileSync(join(dir, 'run.sh'), 'utf8'), 'old\n');
  assert.equal(statSync(join(dir, 'run.sh')).mode & 0o111, 0o111);
});

test('a commit takes only the ticked file when its name has [brackets]', () => {
  const dir = repo();
  writeFileSync(join(dir, 'a.txt'), 'a'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'x');
  writeFileSync(join(dir, '[id].js'), '1\n'); writeFileSync(join(dir, 'i.js'), '2\n');
  commitFiles(dir, ['[id].js'], 'only one', () => null);
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD').trim(), '[id].js');
  assert.deepEqual(gitStatus(dir).files.map(f => f.path), ['i.js']);
});

test('an agent may create a file in a new folder, but not look outside with a file pattern', () => {
  const dir = folder();
  assert.equal(decide(dir, 'Write', { file_path: join(dir, 'src', 'deep', 'b.js') }), 'allow');
  assert.match(decide(dir, 'Write', { file_path: join(dir, '..', 'other', 'deep', 'b.js') }), /^deny:/);
  assert.equal(decide(dir, 'Glob', { pattern: '**/*.js' }), 'allow');
  assert.equal(decide(dir, 'Glob', { pattern: '/Users/**/*.pem' }), 'ask');
  assert.equal(decide(dir, 'Glob', { pattern: '../**' }), 'ask');
  assert.equal(decide(dir, 'Glob', { pattern: 'src/{a,../../x}/*' }), 'ask');
});

test('letters cut in half between two chunks arrive whole', async () => {
  const command = fake(async child => {
    line(child, { type: 'system', subtype: 'init', session_id: 'abc-session-1' });
    const bytes = Buffer.from(JSON.stringify({ type: 'result', subtype: 'success', result: 'Café – 日本' }) + '\n');
    for (const b of bytes) { child.stdout.write(Buffer.from([b])); await new Promise(r => setImmediate(r)); }
    child.stdout.end(); child.emit('close', 0);
  });
  const { answer } = await runSession({ agent: 'claude', project: folder(), prompt: 'hi', command });
  assert.equal(answer, 'Café – 日本');
});

test('Codex: an error it recovers from does not fail a finished answer', async () => {
  const command = fake(child => {
    line(child, { type: 'thread.started', thread_id: 'thread-12345' });
    line(child, { type: 'error', message: 'Reconnecting... 1/5' });
    line(child, { type: 'item.completed', item: { type: 'agent_message', text: 'Done.' } });
    line(child, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } });
    setImmediate(() => child.emit('close', 0));
  });
  assert.equal((await runSession({ agent: 'codex', project: folder(), prompt: 'hi', command })).answer, 'Done.');
  const failing = fake(child => { line(child, { type: 'error', message: 'usage limit' }); line(child, { type: 'turn.failed', error: { message: 'usage limit' } }); setImmediate(() => child.emit('close', 1)); });
  await assert.rejects(runSession({ agent: 'codex', project: folder(), prompt: 'hi', command: failing }), /usage limit/);
});

test('a restart leaves no chat stuck on working or waiting, and keeps what the agent did', () => {
  const dir = folder();
  const reply = () => ({ role: 'assistant', content: '', work: { id: 'w1', status: 'working', git: true }, asks: [{ id: 'q1', title: 'Run a command', status: 'waiting' }] });
  const chat = (id, status) => ({ id, project: dir, agent: 'claude', mode: 'agent', status, created: 1, messages: [{ role: 'user', content: 'go' }, reply()] });
  // One was cut off just now, the other was already marked failed by an older version.
  const q = createQueue({ file: saved(dir, { chats: [chat('c1', 'running'), chat('c2', 'failed')] }), projects: [dir], runAgent: async () => 'x' });
  for (const c of q.snapshot().chats) {
    assert.equal(c.status, 'failed');
    assert.equal(c.messages.length, 2, 'the reply with its commands is kept');
    assert.equal(c.messages[1].work.status, 'unknown');
    assert.match(c.messages[1].work.error, /restart/i);
    assert.equal(c.messages[1].asks[0].status, 'denied');
    assert.equal(c.messages[1].stopped, true, 'Continue is offered');
  }
  assert.ok(q.alerts().chats.every(c => !c.waiting));
  q.close();
});

test('an agent run that fails before doing anything can be tried again', async () => {
  const dir = repo(); writeFileSync(join(dir, 'a.txt'), 'a');
  let runs = 0;
  const runSession = async () => { runs++; if (runs === 1) throw Error('Claude Code: overloaded'); return { answer: 'ok', sessionId: 'session-1' }; };
  const q = createQueue({ file: join(folder(), 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  q.dispatch({ type: 'chat', project: dir, prompt: 'go', agent: 'claude', mode: 'agent' });
  const c = () => q.snapshot().chats[0];
  await until(() => c().status === 'failed');
  assert.equal(c().messages.at(-1).role, 'user');
  q.dispatch({ type: 'chatRetry', id: c().id });
  await until(() => c().status === 'ready');
  assert.equal(c().messages.at(-1).content, 'ok');
  q.close();
});

test('an agent you stop early still offers Continue', async () => {
  const dir = repo(); writeFileSync(join(dir, 'a.txt'), 'a');
  let started = false;
  const runSession = ({ signal }) => new Promise((_, no) => { started = true; signal.addEventListener('abort', () => no(Error('cancelled'))); });
  const q = createQueue({ file: join(folder(), 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  q.dispatch({ type: 'chat', project: dir, prompt: 'go', agent: 'claude', mode: 'agent' });
  await until(() => started);
  const c = () => q.snapshot().chats[0];
  q.dispatch({ type: 'stopChat', id: c().id });
  await until(() => c().status === 'ready');
  assert.equal(c().messages.at(-1).stopped, true);
  q.close();
});

test('a waiting message takes its own pictures and web search along', async () => {
  const dir = folder(), uploads = join(dir, 'uploads'), pic = randomUUID() + '.png'; mkdirSync(uploads); writeFileSync(join(uploads, pic), 'x');
  const calls = []; let release;
  const runSession = async a => { calls.push(a); if (calls.length === 1) await new Promise(r => { release = r; }); return { answer: 'ok', sessionId: 'session-1' }; };
  const q = createQueue({ file: join(dir, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  q.dispatch({ type: 'chat', project: dir, prompt: 'one', agent: 'claude', web: true });
  await until(() => release);
  const c = () => q.snapshot().chats[0];
  assert.throws(() => q.dispatch({ type: 'chatQueue', id: c().id, prompt: 'two', images: [randomUUID() + '.png'] }), /missing/);
  q.dispatch({ type: 'chatQueue', id: c().id, prompt: 'two', images: [pic] });
  release();
  await until(() => calls.length === 2 && c().status === 'ready');
  assert.equal(calls[1].images.length, 1);
  assert.equal(calls[1].web, undefined, 'web search was allowed for the first message only');
  assert.deepEqual(c().messages[2].images, [pic]);
  q.close();
});

test('live output larger than 1 MB (files it reads) does not end a run', async () => {
  const dir = folder(), bin = join(dir, 'bin'); mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
process.stdin.resume(); const big = JSON.stringify({ type: 'user', x: 'a'.repeat(300000) }) + '\\n';
for (let i = 0; i < 6; i++) process.stdout.write(big);
process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'fine' }) + '\\n');`);
  chmodSync(join(bin, 'claude'), 0o755);
  const path = process.env.PATH; process.env.PATH = bin + ':' + path;
  try { assert.equal(await runAgent({ agent: 'claude', project: dir, prompt: 'hi', onText() {} }), 'fine'); } finally { process.env.PATH = path; }
});

test('files added with @ and a long chat still fit a local model', async () => {
  const dir = folder(); for (const n of ['a.js', 'é.js', '[c].js']) writeFileSync(join(dir, n), '// ' + n + '\n' + 'x = 1\n'.repeat(6000));
  const old = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'old ' + 'y'.repeat(4000) }));
  writeFileSync(join(dir, 'w.json'), JSON.stringify({ chats: [{ id: 'c1', project: dir, model: 'm', status: 'ready', created: 1, messages: old }] }));
  let sent; const q = createQueue({ file: join(dir, 'w.json'), projects: [dir], runAgent: async a => { sent = a.messages; return 'ok'; } });
  q.dispatch({ type: 'chat', id: 'c1', model: 'm', prompt: 'Compare @a.js, @é.js and @[c].js.' });
  await until(() => q.snapshot().chats[0].status === 'ready');
  assert.ok(sent.reduce((n, m) => n + m.content.length, 0) <= 21000);
  for (const n of ['a.js', 'é.js', '[c].js']) assert.ok(sent.at(-1).content.includes('--- ' + n));
  assert.match(sent.at(-1).content, /cut to fit/);
  q.close();
});

test('a reply that failed half-way can be continued', async () => {
  const dir = folder();
  let runs = 0;
  const runSession = async ({ onText }) => { if (++runs === 1) { onText('Half an ans'); throw Error('Claude Code: overloaded'); } return { answer: 'rest', sessionId: 'session-1' }; };
  const q = createQueue({ file: join(dir, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  q.dispatch({ type: 'chat', project: dir, prompt: 'go', agent: 'claude' });
  const c = () => q.snapshot().chats[0];
  await until(() => c().status === 'failed');
  q.dispatch({ type: 'chatContinue', id: c().id });
  await until(() => c().status === 'ready');
  assert.equal(c().messages.at(-1).content, 'rest');
  q.close();
});

test('Claude is told what was said with another assistant in between', async () => {
  const dir = folder(), prompts = [];
  const runSession = async ({ prompt }) => { prompts.push(prompt); return { answer: 'A' + prompts.length, sessionId: 'session-1' }; };
  const q = createQueue({ file: join(dir, 'w.json'), projects: [dir], runAgent: async () => 'LOCAL-ANSWER', runSession });
  const c = () => q.snapshot().chats[0];
  const say = async a => { q.dispatch(a); await until(() => c().status === 'ready'); };
  await say({ type: 'chat', project: dir, prompt: 'first', agent: 'claude' });
  await say({ type: 'chat', id: c().id, prompt: 'second', agent: 'claude' });
  assert.doesNotMatch(prompts[1], /first/, 'Claude remembers its own part itself');
  await say({ type: 'chat', id: c().id, prompt: 'LOCAL-QUESTION', agent: 'ollama', model: 'm' });
  await say({ type: 'chat', id: c().id, prompt: 'third', agent: 'claude' });
  assert.match(prompts[2], /LOCAL-QUESTION[\s\S]*LOCAL-ANSWER[\s\S]*third/);
  assert.doesNotMatch(prompts[2], /first/);
  await say({ type: 'chat', id: c().id, prompt: 'fourth', agent: 'claude' });
  assert.doesNotMatch(prompts[3], /LOCAL/);
  q.close();
});

test('a failed save in the background does not take the app down', async () => {
  const dir = folder(), state = join(dir, 'state');
  let finish; const q = createQueue({ file: join(state, 'w.json'), projects: [dir], runAgent: () => new Promise(r => { finish = r; }) });
  const bad = []; const onBad = e => bad.push(e); process.on('unhandledRejection', onBad);
  q.dispatch({ type: 'chat', project: dir, prompt: 'hi', model: 'm' });
  await until(() => finish);
  rmSync(state, { recursive: true, force: true }); writeFileSync(state, 'not a folder');
  finish('answer');
  await until(() => q.snapshot().chats[0].status === 'ready');
  await new Promise(r => setTimeout(r, 30));
  process.off('unhandledRejection', onBad);
  assert.equal(bad.length, 0);
  rmSync(state); q.close();
});

test('a picture upload that is cut off does not take the server down', async () => {
  const dir = folder();
  const server = createServer({ snapshot: () => ({ projects: [dir], tasks: [], chats: [] }), uploads: join(dir, 'uploads') });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address(), host = '127.0.0.1:' + port;
  const bad = []; const onBad = e => bad.push(e); process.on('unhandledRejection', onBad);
  await new Promise(done => {
    const s = net.connect(port, '127.0.0.1', () => {
      s.write(`POST /api/upload HTTP/1.1\r\nHost: ${host}\r\nOrigin: http://${host}\r\nX-Plaindesk: 1\r\nContent-Type: image/png\r\nContent-Length: 5000\r\n\r\nabc`);
      setTimeout(() => { s.destroy(); setTimeout(done, 60); }, 40);
    });
  });
  process.off('unhandledRejection', onBad);
  assert.equal(bad.length, 0, String(bad[0]));
  const code = await new Promise(r => http.get({ port, host: '127.0.0.1', path: '/' }, res => { res.resume(); r(res.statusCode); }));
  assert.equal(code, 200);
  server.closeAllConnections(); server.close();
});

test('deleting a chat removes its pictures, but not ones another chat shows', async () => {
  const dir = folder(), uploads = join(dir, 'state', 'uploads'); mkdirSync(uploads, { recursive: true });
  const mine = randomUUID() + '.png', shared = randomUUID() + '.png', unsent = randomUUID() + '.png';
  for (const n of [mine, shared, unsent]) writeFileSync(join(uploads, n), 'x');
  const chat = (id, images) => ({ id, project: dir, status: 'ready', created: 1, messages: [{ role: 'user', content: 'x', images }] });
  writeFileSync(join(dir, 'state', 'w.json'), JSON.stringify({ chats: [chat('c1', [mine, shared]), chat('c2', [shared])] }));
  const q = createQueue({ file: join(dir, 'state', 'w.json'), projects: [dir], runAgent: async () => 'x' });
  q.dispatch({ type: 'deleteChat', id: 'c1' });
  assert.deepEqual([mine, shared, unsent].map(n => existsSync(join(uploads, n))), [false, true, true]);
  q.close();
});

test('new folders do not open a way to hidden files, git hooks or places outside the folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'aos-perm-')), dir = join(root, 'p');
  mkdirSync(join(root, 'out')); mkdirSync(dir); symlinkSync(join(root, 'out'), join(dir, 'link'));
  assert.equal(decide(dir, 'Write', { file_path: join(dir, 'a/b/c.js') }), 'allow');
  for (const path of ['.claude/settings.json', '.claude/hooks/x.sh', '.git/hooks/pre-commit', '.vscode/tasks.json', '.mcp.json', 'link/new/a.js', 'newdir/../../outside.txt'])
    assert.match(decide(dir, 'Write', { file_path: dir + '/' + path }), /^deny/, path);
});
