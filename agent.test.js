import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, readFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { execFileSync, spawn as realSpawn } from 'node:child_process';
import { decide, describe as describeTool, runSession } from './agent.js';
import { snapshotTree, changedFiles, undoWork, gitStatus, commitFiles, scanStaged } from './work.js';
import { createQueue } from './queue.js';

const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'agent-')));

test('agent mode: reads and edits inside the folder are allowed, everything else asks or is refused', () => {
  const dir = folder();
  writeFileSync(join(dir, 'a.js'), 'x');
  assert.equal(decide(dir, 'Read', { file_path: join(dir, 'a.js') }), 'allow');
  assert.equal(decide(dir, 'Grep', { pattern: 'x' }), 'allow');
  assert.equal(decide(dir, 'Read', { file_path: '/etc/hosts' }), 'ask');
  assert.equal(decide(dir, 'Edit', { file_path: join(dir, 'a.js') }), 'allow');
  assert.equal(decide(dir, 'Write', { file_path: join(dir, 'new', 'b.js') }), 'allow', 'a new file may be in a new folder');
  mkdirSync(join(dir, 'new')); assert.equal(decide(dir, 'Write', { file_path: join(dir, 'new', 'b.js') }), 'allow');
  assert.match(decide(dir, 'Write', { file_path: join(dir, '.env') }), /^deny:/);
  assert.match(decide(dir, 'Edit', { file_path: '/tmp/x.js' }), /^deny:/);
  symlinkSync('/tmp', join(dir, 'out'));
  assert.match(decide(dir, 'Write', { file_path: join(dir, 'out', 'x.js') }), /^deny:/, 'a link out of the folder is not inside');
  for (const tool of ['Bash', 'WebFetch', 'mcp__gmail__send_message', 'Unknown']) assert.equal(decide(dir, tool, {}), 'ask');
  assert.equal(describeTool('Bash', { command: 'npm test', description: 'Run tests' }).detail, 'npm test');
  assert.match(describeTool('mcp__gmail__send_message', { to: 'x' }).title, /gmail · send_message/);
});

// A stand-in for the claude command: answers the permission flow like the real one.
function fakeClaude(script) {
  return (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.pid = 999999; child.kill = () => {};
    child.args = args; fakeClaude.last = child;
    let input = '';
    child.stdin.on('data', d => { input += d; });
    setImmediate(() => script(child, () => input.split('\n').filter(Boolean).map(l => JSON.parse(l))));
    return child;
  };
}
const out = (child, o) => child.stdout.write(JSON.stringify(o) + '\n');

test('a Claude session asks before a command, sends pictures, and returns its id', async () => {
  const dir = folder();
  const img = join(dir, 'shot.png'); writeFileSync(img, Buffer.from([0x89, 0x50, 1, 2]));
  const asked = [];
  const command = fakeClaude(async (child, sent) => {
    out(child, { type: 'system', subtype: 'init', session_id: 'abc-session-1' });
    out(child, { type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } });
    out(child, { type: 'control_request', request_id: 'r2', request: { subtype: 'can_use_tool', tool_name: 'Edit', input: { file_path: join(dir, 'a.js') } } });
    await new Promise(r => setTimeout(r, 30));
    const msgs = sent();
    child.answers = msgs.filter(m => m.type === 'control_response');
    child.first = msgs[0];
    out(child, { type: 'result', subtype: 'success', result: 'All done.' });
    child.stdout.end(); setImmediate(() => child.emit('close', 0));
  });
  const result = await runSession({ agent: 'claude', project: dir, prompt: 'hi', mode: 'agent', images: [{ path: img }], command,
    onAsk: async q => { asked.push(q); return false; } });
  const child = fakeClaude.last;
  assert.deepEqual(result, { answer: 'All done.', sessionId: 'abc-session-1' });
  assert.equal(asked.length, 1); assert.equal(asked[0].detail, 'ls');
  const byId = Object.fromEntries(child.answers.map(a => [a.response.request_id, a.response.response]));
  assert.equal(byId.r1.behavior, 'deny'); assert.equal(byId.r2.behavior, 'allow');
  assert.ok(!JSON.stringify(child.answers).includes('updatedPermissions'));
  assert.equal(child.first.message.content[1].type, 'image');
  assert.ok(child.args.includes('--permission-prompt-tool') && !child.args.includes('--restricted'));
  assert.ok(!child.args.includes('bypassPermissions') && !child.args.includes('--dangerously-skip-permissions'));
});

test('read mode keeps Claude to reading; resume and fork use the saved id', async () => {
  const dir = folder();
  const command = fakeClaude((child) => { out(child, { type: 'result', subtype: 'success', result: 'ok' }); child.stdout.end(); setImmediate(() => child.emit('close', 0)); });
  await runSession({ agent: 'claude', project: dir, prompt: 'hi', sessionId: 'abcdef12-0000', resume: true, fork: true, cloudModel: 'claude-sonnet-4-6', effort: 'high', command });
  const a = fakeClaude.last.args;
  assert.ok(a.includes('--restricted') && a.includes('--safe-mode') && a.join(' ').includes('--tools Read,Glob,Grep'));
  assert.deepEqual(a.slice(a.indexOf('--resume'), a.indexOf('--resume') + 3), ['--resume', 'abcdef12-0000', '--fork-session']);
  assert.deepEqual(a.slice(a.indexOf('--model'), a.indexOf('--model') + 2), ['--model', 'claude-sonnet-4-6']);
  assert.deepEqual(a.slice(a.indexOf('--effort'), a.indexOf('--effort') + 2), ['--effort', 'high']);
  await assert.rejects(runSession({ agent: 'claude', project: dir, prompt: 'x', resume: true, sessionId: '../../x', command }), /Invalid/);
  await assert.rejects(runSession({ agent: 'claude', project: dir, prompt: 'x', images: [{ path: '/etc/passwd' }], command }), /Invalid/);
});

test('a missing saved session is reported as such, so the chat can start a fresh one', async () => {
  const dir = folder();
  const command = fakeClaude((child) => {
    child.stderr.write('No conversation found with session ID: abcdef12-0000\n');
    out(child, { type: 'result', subtype: 'error_during_execution', is_error: true });
    child.stdout.end(); setImmediate(() => child.emit('close', 0));
  });
  await assert.rejects(runSession({ agent: 'claude', project: dir, prompt: 'hi', sessionId: 'abcdef12-0000', resume: true, command }), /^Error: Session not found:/);
});

test('Codex agent mode works in its folder sandbox and resumes by id', async () => {
  const dir = folder();
  const command = fakeClaude((child) => {
    out(child, { type: 'thread.started', thread_id: 'th-123456789' });
    out(child, { type: 'item.completed', item: { type: 'agent_message', text: 'changed it' } });
    out(child, { type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 5 } });
    child.stdout.end(); setImmediate(() => child.emit('close', 0));
  });
  const usage = [];
  const r = await runSession({ agent: 'codex', project: dir, prompt: 'go', mode: 'agent', sessionId: 'th-123456789', resume: true, cloudModel: 'gpt-6', effort: 'xhigh', command, onUsage: u => usage.push(u) });
  assert.deepEqual(usage, [{ tokens: 65 }]);
  assert.deepEqual(r, { answer: 'changed it', sessionId: 'th-123456789' });
  const a = fakeClaude.last.args.join(' ');
  assert.match(a, /exec resume th-123456789/); assert.match(a, /-m gpt-6/); assert.match(a, /model_reasoning_effort="xhigh"/); assert.match(a, /sandbox_mode="workspace-write"/); assert.match(a, /exclude_slash_tmp=true/); assert.match(a, /network_access=false/); assert.match(a, /--ignore-user-config/); assert.ok(!a.includes('ephemeral'));
});

const repo = () => {
  const dir = folder();
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'start'], { cwd: dir });
  return dir;
};

test('agent work is undone from the snapshot, without touching the real index; changed-again files block it', () => {
  const dir = repo();
  writeFileSync(join(dir, 'a.js'), 'one\n'); writeFileSync(join(dir, 'gone.js'), 'bye\n');
  execFileSync('git', ['add', 'a.js'], { cwd: dir });
  const index = readFileSync(join(dir, '.git', 'index'));
  const before = snapshotTree(dir);
  writeFileSync(join(dir, 'a.js'), 'two\n'); writeFileSync(join(dir, 'new.js'), 'n\n'); execFileSync('rm', [join(dir, 'gone.js')]);
  const after = snapshotTree(dir);
  assert.deepEqual(readFileSync(join(dir, '.git', 'index')), index, 'staging area untouched');
  const files = changedFiles(dir, before, after);
  assert.deepEqual(files.map(f => f.status + f.path).sort(), ['Ma.js', 'Anew.js', 'Dgone.js'].sort());
  const work = { before, after, files, status: 'done' };
  writeFileSync(join(dir, 'a.js'), 'three\n');
  assert.throws(() => undoWork(dir, work), /changed after the agent finished.*a\.js/);
  assert.equal(readFileSync(join(dir, 'new.js'), 'utf8'), 'n\n', 'nothing undone');
  writeFileSync(join(dir, 'a.js'), 'two\n');
  assert.equal(undoWork(dir, work).status, 'undone');
  assert.equal(readFileSync(join(dir, 'a.js'), 'utf8'), 'one\n');
  assert.equal(readFileSync(join(dir, 'gone.js'), 'utf8'), 'bye\n');
  assert.ok(!existsSync(join(dir, 'new.js')));
  assert.equal(snapshotTree(folder()), null, 'not a git folder: no snapshot');
  writeFileSync(join(dir, 'big.bin'), Buffer.alloc(2048));
  assert.throws(() => snapshotTree(dir, 1024), /more than 0 MB/);
});

test('the Git panel commits only ticked files, refuses secret files and leaves other staged work alone', () => {
  const dir = repo();
  execFileSync('git', ['config', 'user.name', 't'], { cwd: dir }); execFileSync('git', ['config', 'user.email', 't@t'], { cwd: dir });
  writeFileSync(join(dir, 'a.js'), 'a\n'); writeFileSync(join(dir, 'b.js'), 'b\n'); writeFileSync(join(dir, '.env'), 'X=1\n');
  execFileSync('git', ['add', 'b.js'], { cwd: dir });
  assert.deepEqual(gitStatus(dir).files.map(f => f.path).sort(), ['.env', 'a.js', 'b.js']);
  assert.throws(() => commitFiles(dir, ['.env'], 'x', () => null), /secret/);
  assert.throws(() => commitFiles(dir, ['../x'], 'x', () => null), /Tick/);
  assert.throws(() => commitFiles(dir, ['a.js'], 'x', () => 'found a key'), /found a key/);
  const r = commitFiles(dir, ['a.js'], 'Add a', () => null);
  assert.equal(r.files, 1);
  assert.equal(execFileSync('git', ['log', '-1', '--format=%s', '--name-only'], { cwd: dir, encoding: 'utf8' }).trim(), 'Add a\n\na.js');
  assert.deepEqual(gitStatus(dir).files.map(f => f.code + '|' + f.path).sort(), ['??|.env', 'A |b.js'], 'b.js still staged, .env untouched');
});

test('chat with a session: new message only, resume by id, questions answered from the page, agent work recorded', async () => {
  const dir = repo();
  const data = folder();
  const calls = [];
  let answer;
  const runSession = async args => {
    calls.push(args);
    if (calls.length === 2) {
      const yes = await args.onAsk({ title: 'Run a command', detail: 'npm test' });
      answer = yes;
      writeFileSync(join(dir, 'made.js'), 'x\n');
    }
    return { answer: 'reply ' + calls.length, sessionId: 'sess-' + 'a'.repeat(8) };
  };
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async () => 'old path', runSession });
  q.dispatch({ type: 'chat', project: dir, agent: 'claude', prompt: 'first' });
  await new Promise(r => setTimeout(r, 20));
  let c = q.snapshot().chats[0];
  assert.equal(c.messages.at(-1).content, 'reply 1');
  assert.equal(calls[0].prompt, 'first'); assert.equal(calls[0].resume, undefined); assert.equal(calls[0].mode, 'read');
  q.dispatch({ type: 'chat', id: c.id, agent: 'claude', prompt: 'second', mode: 'agent' });
  await new Promise(r => setTimeout(r, 20));
  c = q.snapshot().chats[0];
  const ask = c.messages.at(-1).asks[0];
  assert.equal(ask.status, 'waiting');
  q.dispatch({ type: 'chatAnswer', id: c.id, askId: ask.id, allow: true });
  await new Promise(r => setTimeout(r, 30));
  c = q.snapshot().chats[0];
  assert.equal(answer, true);
  assert.equal(calls[1].prompt, 'second'); assert.equal(calls[1].resume, true); assert.equal(calls[1].sessionId, 'sess-aaaaaaaa'); assert.equal(calls[1].mode, 'agent');
  const work = c.messages.at(-1).work;
  assert.equal(work.status, 'done'); assert.deepEqual(work.files, [{ path: 'made.js', status: 'A' }]);
  assert.deepEqual(q.sessionIds(), ['sess-aaaaaaaa']);
  q.dispatch({ type: 'chatUndoWork', id: c.id, workId: work.id });
  assert.ok(!existsSync(join(dir, 'made.js')));
  assert.throws(() => q.dispatch({ type: 'chat', id: c.id, agent: 'ollama', prompt: 'x', mode: 'agent' }), /Agent mode works with Claude Code and Codex/);
  assert.throws(() => q.dispatch({ type: 'chat', id: c.id, agent: 'claude', prompt: 'x', images: ['../../etc/passwd'] }), /picture/);
  // Switching to Codex starts a new session that gets the chat so far once.
  q.dispatch({ type: 'chat', id: c.id, agent: 'codex', prompt: 'third' });
  await new Promise(r => setTimeout(r, 20));
  assert.match(calls[2].prompt, /Earlier in this chat[\s\S]*User: first[\s\S]*third$/);
  q.close();
});

test('the real secret scan refuses a staged key (made up at run time, so this file holds none)', { skip: (() => { try { execFileSync('gitleaks', ['version']); return false; } catch { return 'gitleaks is not installed'; } })() }, () => {
  const dir = repo();
  let x = 7, t = '';
  for (let i = 0; i < 36; i++) { x = (x * 48271) % 2147483647; t += 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789'[x % 58]; }
  writeFileSync(join(dir, 'conf.js'), 'const token = "gh' + 'p_' + t + '"\n');
  execFileSync('git', ['add', 'conf.js'], { cwd: dir });
  assert.match(scanStaged(dir, process.env), /found what looks like a key/);
  execFileSync('git', ['rm', '-q', '--cached', 'conf.js'], { cwd: dir });
  writeFileSync(join(dir, 'ok.js'), 'const a = 1\n'); execFileSync('git', ['add', 'ok.js'], { cwd: dir });
  assert.equal(scanStaged(dir, process.env), null);
});

test('a waiting MCP approval survives a long sequence of other requests', async () => {
  const project = repo(), file = join(folder(), 'state');
  let answer;
  const runSession = async ({ onAsk }) => {
    const pending = onAsk({ tool: 'mcp__notes__find', detail: 'find notes' });
    for (let i = 0; i < 50; i++) await onAsk({ tool: 'Bash', title: 'Command' });
    answer = await pending;
    return { answer: 'done' };
  };
  const queue = createQueue({ file, projects: [project], runAgent: async () => 'unused', runSession });
  queue.dispatch({ type: 'chat', project, agent: 'claude', prompt: 'go', mode: 'agent', allowAll: true });
  await new Promise(resolve => setImmediate(resolve));
  const chat = queue.snapshot().chats[0], asks = chat.messages.at(-1).asks;
  assert.equal(asks.length, 40);
  assert.equal(asks[0].status, 'waiting');
  queue.dispatch({ type: 'chatAnswer', id: chat.id, askId: asks[0].id, allow: false });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(answer, false);
  queue.close();
});

test('MCP requests stay manual and blocking a tool denies pending and later requests', async () => {
  const project = repo(), file = join(folder(), 'state'), name = 'mcp__notes__find';
  const answers = [];
  const runSession = async args => {
    const request = { tool: name, title: 'Find notes', detail: 'private query' };
    answers.push(await args.onAsk(request));
    answers.push(await args.onAsk(request));
    return { answer: 'done' };
  };
  const options = { file, projects: [project], runAgent: async () => 'unused', runSession };
  const queue = createQueue(options);
  queue.dispatch({ type: 'chat', project, agent: 'claude', prompt: 'go', mode: 'agent', allowAll: true });
  const chat = queue.snapshot().chats[0];
  queue.dispatch({ type: 'chatAllowAll', id: chat.id, on: true });
  assert.match(queue.snapshot().chats[0].messages.at(-1).asks[0].detail, /private query/);
  assert.throws(() => queue.dispatch({ type: 'toolPolicy', name: 'unknown', blocked: false }));
  queue.dispatch({ type: 'toolPolicy', name, blocked: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(answers, [false, false]);
  queue.close();
  assert.doesNotMatch(readFileSync(file, 'utf8'), /private query/);
  const reopened = createQueue(options);
  assert.deepEqual(reopened.snapshot().tools, [{ name, blocked: true }]);
  reopened.close();
});

test('Allow everything: what is waiting is allowed, later questions are allowed at once and still listed', async () => {
  const dir = repo(), data = folder();
  const answers = [];
  let release;
  const runSession = async args => {
    answers.push(await args.onAsk({ title: 'Run a command', detail: 'one' }));
    await new Promise(r => { release = r; });
    answers.push(await args.onAsk({ title: 'Run a command', detail: 'two' }));
    return { answer: 'done', sessionId: 'sess-bbbbbbbb' };
  };
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  q.dispatch({ type: 'chat', project: dir, agent: 'claude', prompt: 'go', mode: 'agent' });
  await new Promise(r => setTimeout(r, 20));
  const id = q.snapshot().chats[0].id;
  assert.throws(() => q.dispatch({ type: 'chatAllowAll', id, on: 'yes' }));
  q.dispatch({ type: 'chatAllowAll', id, on: true });
  await new Promise(r => setTimeout(r, 10));
  release();
  await new Promise(r => setTimeout(r, 30));
  const c = q.snapshot().chats[0];
  assert.deepEqual(answers, [true, true]);
  assert.deepEqual(c.messages.at(-1).asks.map(a => [a.detail, a.status, a.auto]), [['one', 'allowed', true], ['two', 'allowed', true]]);
  q.dispatch({ type: 'chatAllowAll', id, on: false });
  assert.equal(q.snapshot().chats[0].allowAll, undefined);
  assert.throws(() => q.dispatch({ type: 'chat', project: dir, agent: 'codex', prompt: 'x', mode: 'agent', allowAll: true }), /Claude Code/);
  q.close();
});

test('the session is remembered as soon as the tool starts, even if the reply never finishes', async () => {
  const dir = repo(), data = folder();
  const runSession = args => new Promise((_, reject) => { args.onSession('sess-early-1'); args.signal.addEventListener('abort', () => reject(Error('Agent run cancelled'))); });
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  q.dispatch({ type: 'chat', project: dir, agent: 'claude', prompt: 'go' });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(q.snapshot().chats[0].session.id, 'sess-early-1');
  q.close();
  const again = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  assert.equal(again.snapshot().chats[0].session.id, 'sess-early-1');
  again.close();
});

test('the workspace list leaves out finished tasks\' logs and diffs', async () => {
  const { lightTasks } = await import('./server.js');
  const [done, review] = lightTasks([
    { id: 'a', status: 'completed', logs: [{ text: 'x' }], proposal: { id: 'p', files: [{ before: 'a' }] }, steps: [{ role: 'r', agent: 'claude', status: 'done', output: 'long' }] },
    { id: 'b', status: 'review', logs: [{ text: 'y' }], proposal: { id: 'q', files: [] } }]);
  assert.equal(done.lite, true); assert.equal(done.logs, undefined); assert.deepEqual(done.proposal, { id: 'p' }); assert.deepEqual(done.steps, [{ role: 'r', agent: 'claude', status: 'done' }]);
  assert.equal(review.lite, undefined); assert.equal(review.logs.length, 1);
});

test('a "/skill" message sends the skill text to the tool, and a failed reply can be tried again', async () => {
  const dir = repo(), data = folder(), home = folder();
  mkdirSync(join(home, '.claude', 'skills', 'tidy'), { recursive: true });
  writeFileSync(join(home, '.claude', 'skills', 'tidy', 'SKILL.md'), '---\nname: tidy\ndescription: Tidy the code\n---\nAlways say TIDY-RULE first.\n');
  const { listSkills } = await import('./skills.js');
  assert.deepEqual(listSkills(home, dir).map(s => [s.name, s.description, s.from]), [['tidy', 'Tidy the code', 'Claude Code']]);
  const sent = [];
  let fail = true;
  const runSession = async args => { sent.push(args.prompt); if (fail) { fail = false; throw Error('boom'); } return { answer: 'done', sessionId: 'sess-skill-1' }; };
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession, home });
  q.dispatch({ type: 'chat', project: dir, agent: 'claude', prompt: '/tidy the readme' });
  await new Promise(r => setTimeout(r, 20));
  let c = q.snapshot().chats[0];
  assert.equal(c.status, 'failed');
  assert.match(sent[0], /Always say TIDY-RULE first\.[\s\S]*Request: the readme$/);
  assert.equal(c.messages.at(-1).content, '/tidy the readme');
  q.dispatch({ type: 'chatRetry', id: c.id });
  await new Promise(r => setTimeout(r, 20));
  c = q.snapshot().chats[0];
  assert.equal(c.status, 'ready', c.error); assert.equal(c.messages.filter(m => m.role === 'user').length, 1); assert.equal(c.messages.at(-1).content, 'done');
  assert.match(sent[1], /TIDY-RULE/);
  assert.throws(() => q.dispatch({ type: 'chatRetry', id: c.id }), /nothing to try again/);
  q.dispatch({ type: 'chat', id: c.id, agent: 'claude', prompt: '/nope hello' });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(sent[2], '/nope hello');
  q.close();
});

test('a chat can be renamed, and an empty name goes back to the first message', () => {
  const dir = repo(), data = folder();
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async () => 'ok' });
  q.dispatch({ type: 'chat', project: dir, prompt: 'hello there', model: 'm' });
  const id = q.snapshot().chats[0].id;
  q.dispatch({ type: 'chatRename', id, title: '  Release   notes ' });
  assert.equal(q.snapshot().chats[0].title, 'Release notes');
  assert.throws(() => q.dispatch({ type: 'chatRename', id, title: 'x'.repeat(101) }), /up to 100/);
  q.dispatch({ type: 'chatRename', id, title: '' });
  assert.equal(q.snapshot().chats[0].title, undefined);
  q.close();
});

test('renaming a chat while it replies keeps the reply', async () => {
  const dir = repo(), data = folder();
  let finish;
  const runSession = () => new Promise(r => { finish = r; });
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  q.dispatch({ type: 'chat', project: dir, agent: 'claude', prompt: 'go' });
  await new Promise(r => setTimeout(r, 10));
  const id = q.snapshot().chats[0].id;
  q.dispatch({ type: 'chatRename', id, title: 'Named' });
  finish({ answer: 'the reply', sessionId: 'sess-rename-1' });
  await new Promise(r => setTimeout(r, 20));
  const c = q.snapshot().chats[0];
  assert.equal(c.title, 'Named'); assert.equal(c.status, 'ready'); assert.equal(c.messages.at(-1).content, 'the reply');
  q.close();
});

test('pin and archive: archived chats leave the 50, come back when written to, and pins survive a reload', async () => {
  const dir = repo(), data = folder(), file = join(data, 'w.json');
  const q = createQueue({ file, projects: [dir], runAgent: async () => 'ok' });
  for (let i = 0; i < 50; i++) q.dispatch({ type: 'chat', project: dir, prompt: 'chat ' + i, model: 'm' });
  await new Promise(r => setTimeout(r, 20));
  assert.throws(() => q.dispatch({ type: 'chat', project: dir, prompt: 'one more', model: 'm' }), /Archive or delete/);
  const [first, second] = q.snapshot().chats;
  q.dispatch({ type: 'chatFlag', id: first.id, archived: true });
  q.dispatch({ type: 'chatFlag', id: second.id, pinned: true });
  assert.equal(q.snapshot().chats.find(c => c.id === first.id).archived, true);
  q.dispatch({ type: 'chat', project: dir, prompt: 'one more', model: 'm' });
  // Full again: an archived chat cannot be written to until there is room.
  assert.throws(() => q.dispatch({ type: 'chat', id: first.id, prompt: 'back', model: 'm' }), /Archive or delete/);
  q.dispatch({ type: 'chatFlag', id: second.id, archived: true });
  assert.equal(q.snapshot().chats.find(c => c.id === second.id).pinned, undefined, 'archiving takes the pin off');
  q.dispatch({ type: 'chat', id: first.id, prompt: 'back', model: 'm' });
  assert.equal(q.snapshot().chats.find(c => c.id === first.id).archived, undefined);
  assert.throws(() => q.dispatch({ type: 'chatFlag', id: first.id }), /Unknown change/);
  await new Promise(r => setTimeout(r, 20));
  q.dispatch({ type: 'chatFlag', id: first.id, pinned: true });
  q.close();
  const again = createQueue({ file, projects: [dir], runAgent: async () => 'ok' });
  assert.equal(again.snapshot().chats.find(c => c.id === first.id).pinned, true);
  assert.equal(again.snapshot().chats.find(c => c.id === second.id).archived, true);
  // The menu bar app's summary.
  const a = again.alerts().chats.find(c => c.id === first.id);
  assert.deepEqual(Object.keys(a).sort(), ['id', 'name', 'status', 'waiting']);
  assert.equal(a.name, first.messages[0].content);
  again.close();
});

test('a chat is saved as Markdown in Downloads, with a free file name', async () => {
  const { saveChat, chatMarkdown } = await import('./export-chat.js');
  const out = folder();
  const c = { project: '/p', created: Date.UTC(2026, 11, 21), title: 'Fix: the/login?', messages: [
    { role: 'user', content: 'fix it' },
    { role: 'assistant', model: 'Claude Code · Sonnet', content: 'Done.', work: { status: 'done', files: [{ path: 'a.js', status: 'M' }] } }] };
  const md = chatMarkdown([c]);
  assert.match(md, /^# Fix: the\/login\?/);
  assert.match(md, /\*\*You:\*\*\n\nfix it/);
  assert.match(md, /\*\*Claude Code · Sonnet:\*\*\n\nDone\./);
  assert.match(md, /_Files changed: a\.js_/);
  const one = saveChat(out, [c]), two = saveChat(out, [c]);
  assert.notEqual(one, two);
  assert.ok(!one.slice(out.length + 1).includes('/'), 'no folder from the title');
  assert.match(two, / 2\.md$/);
  assert.equal(readFileSync(one, 'utf8'), md);
});

test('a message written during a reply is sent after it, once, with the same settings', async () => {
  const dir = repo(), data = folder();
  const calls = [], finishers = [];
  const runSession = args => { calls.push(args); return new Promise(r => finishers.push(r)); };
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  q.dispatch({ type: 'chat', project: dir, agent: 'claude', cloudModel: 'sonnet', effort: 'low', prompt: 'first' });
  await new Promise(r => setTimeout(r, 10));
  const id = q.snapshot().chats[0].id;
  q.dispatch({ type: 'chatQueue', id, prompt: 'second' });
  q.dispatch({ type: 'chatQueue', id, prompt: 'and third' });
  assert.equal(q.snapshot().chats[0].next.prompt, 'second\n\nand third');
  finishers[0]({ answer: 'one', sessionId: 'sess-queue-1' });
  await new Promise(r => setTimeout(r, 30));
  let c = q.snapshot().chats[0];
  assert.equal(c.status, 'running'); assert.equal(c.next, undefined);
  assert.equal(calls.length, 2); assert.equal(calls[1].prompt, 'second\n\nand third'); assert.equal(calls[1].cloudModel, 'sonnet'); assert.equal(calls[1].sessionId, 'sess-queue-1');
  finishers[1]({ answer: 'two', sessionId: 'sess-queue-1' });
  await new Promise(r => setTimeout(r, 30));
  c = q.snapshot().chats[0];
  assert.equal(c.status, 'ready'); assert.equal(calls.length, 2, 'sent only once');
  assert.throws(() => q.dispatch({ type: 'chatQueue', id, prompt: 'late' }), /already finished/);
  q.close();
});

test('a stopped reply keeps the waiting message, says it stopped, and Continue picks up', async () => {
  const dir = repo(), data = folder();
  const calls = [];
  const runSession = args => { calls.push(args); return new Promise((resolve, reject) => args.signal.addEventListener('abort', () => { args.onText?.('half'); reject(Error('Stopped')); })); };
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession });
  q.dispatch({ type: 'chat', project: dir, agent: 'codex', prompt: 'work' });
  await new Promise(r => setTimeout(r, 10));
  const id = q.snapshot().chats[0].id;
  q.dispatch({ type: 'chatQueue', id, prompt: 'then this' });
  q.dispatch({ type: 'stopChat', id });
  await new Promise(r => setTimeout(r, 30));
  let c = q.snapshot().chats[0];
  assert.equal(c.messages.at(-1).stopped, true); assert.equal(c.next.prompt, 'then this'); assert.equal(calls.length, 1, 'not sent after a stop');
  q.dispatch({ type: 'chatContinue', id });
  await new Promise(r => setTimeout(r, 10));
  assert.match(calls[1].prompt, /Continue where you stopped/);
  q.dispatch({ type: 'stopChat', id });
  await new Promise(r => setTimeout(r, 30));
  q.dispatch({ type: 'chatSendNext', id });
  await new Promise(r => setTimeout(r, 10));
  assert.match(calls[2].prompt, /then this$/);
  assert.equal(q.snapshot().chats[0].next, undefined);
  q.dispatch({ type: 'stopChat', id });
  await new Promise(r => setTimeout(r, 30));
  assert.throws(() => q.dispatch({ type: 'chatSendNext', id }), /no message waiting/);
  q.close();
});

test('a local model gets the files named with @, only from the folder source list', async () => {
  const dir = repo(), data = folder();
  writeFileSync(join(dir, 'notes.js'), 'const answer = 42;\n');
  let seen;
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], runAgent: async args => { seen = args.messages.at(-1).content; return 'ok'; } });
  q.dispatch({ type: 'chat', project: dir, model: 'm', prompt: 'what is in @notes.js and @../secret.txt?' });
  await new Promise(r => setTimeout(r, 50));
  assert.match(seen, /--- notes\.js ---\nconst answer = 42;/);
  assert.ok(!seen.includes('--- ../secret.txt'));
  q.close();
});

function fakeTeam({ quietEnd = false } = {}) {
  const log = { answers: {}, closedAt: null, args: null };
  const command = (_c, args) => {
    const child = new EventEmitter(); log.args = args;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = undefined; child.kill = () => {};
    const say = o => child.stdout.emit('data', Buffer.from(JSON.stringify(o) + '\n')), tasks = list => say({ type: 'system', subtype: 'background_tasks_changed', tasks: list });
    const ask = (id, tool_name, input) => say({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name, input } });
    let step = 0;
    child.stdin = new EventEmitter();
    child.stdin.write = line => { const m = JSON.parse(line);
      if (m.type === 'user') setTimeout(() => ask('flow', 'Workflow', { script: "export const meta = { name: 'fix', description: 'Fix two files' }" }), 1);
      if (m.type === 'control_response') { log.answers[m.response.request_id] = m.response.response.behavior;
        if (++step === 1) { tasks([{ task_id: 't1', task_type: 'local_workflow', description: 'Fix two files' }]);
          say({ type: 'system', subtype: 'task_progress', task_id: 't1', workflow_progress: [{ type: 'workflow_agent', label: 'fix-math', state: 'start' }] });
          say({ type: 'system', subtype: 'task_progress', task_id: 't1', workflow_progress: [{ type: 'workflow_agent', label: 'fix-math', state: 'done' }] });
          say({ type: 'result', subtype: 'success', is_error: false, result: 'The helpers are working.' });
          setTimeout(() => { if (log.closedAt === null) { ask('safe', 'Write', { file_path: join(log.dir, 'notes.txt') }); ask('secret', 'Write', { file_path: join(log.dir, '.env.local') }); } else child.emit('close', 0); }, 10); }
        if (step === 3) { tasks([]); if (!quietEnd) say({ type: 'result', subtype: 'success', is_error: false, result: 'Both files are done.' }); } }
    };
    child.stdin.end = () => { log.closedAt ??= step; setTimeout(() => child.emit('close', 0), 1); };
    return child;
  };
  return { command, log };
}
test('ultracode: the line to Claude stays open until its helpers are done, and their changes follow the same rules', async () => {
  const dir = repo(), { command, log } = fakeTeam(), steps = []; log.dir = dir;
  const asked = [];
  const r = await runSession({ agent: 'claude', project: dir, prompt: 'go', mode: 'agent', cloudModel: 'claude-opus-5-6', effort: 'ultracode', command, onStep: s => steps.push(s.text), onAsk: async q => { asked.push(q.title); return true; } });
  assert.equal(r.answer, 'Both files are done.');
  assert.deepEqual(log.answers, { flow: 'allow', safe: 'allow', secret: 'deny' });
  assert.deepEqual(asked, [], 'choosing Ultracode is the yes to starting helpers');
  assert.equal(log.args[log.args.indexOf('--effort') + 1], 'ultracode');
  assert.equal(steps.filter(s => s === 'Helper: fix-math').length, 1);
});
test('without ultracode Claude asks before it starts a team of helpers, in plain words', async () => {
  const dir = repo(), { command, log } = fakeTeam(), asked = []; log.dir = dir;
  await runSession({ agent: 'claude', project: dir, prompt: 'go', mode: 'agent', effort: 'max', command, onAsk: async q => { asked.push([q.title, q.detail]); return true; } });
  assert.deepEqual(asked, [['Start a team of helpers', 'Fix two files']]);
});
test('ultracode: a run whose helpers end without another answer still finishes', async () => {
  const dir = repo(), { command, log } = fakeTeam({ quietEnd: true }); log.dir = dir;
  const r = await runSession({ agent: 'claude', project: dir, prompt: 'go', mode: 'agent', effort: 'ultracode', command, settle: 20 });
  assert.equal(r.answer, 'The helpers are working.');
});
test('ultracode: Claude can still ask while it finishes up after its helpers, however long that takes', async () => {
  const dir = repo(), asked = [], log = { closed: false, answers: {} };
  const command = () => {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter(); child.kill = () => {};
    const say = o => child.stdout.emit('data', Buffer.from(JSON.stringify(o) + '\n')), tasks = list => say({ type: 'system', subtype: 'background_tasks_changed', tasks: list });
    child.stdin.write = line => { const m = JSON.parse(line);
      if (m.type === 'user') setTimeout(() => {
        tasks([{ task_id: 't1', task_type: 'local_workflow' }]);
        say({ type: 'result', subtype: 'success', is_error: false, result: 'The helpers are working.' });
        tasks([{ task_id: 'b1', task_type: 'local_bash' }, { task_id: 'm1', task_type: 'something_new' }]);
        say({ type: 'system', subtype: 'init', session_id: 'abc-session-1' });
        setTimeout(() => { if (log.closed) return child.emit('close', 0);
          say({ type: 'control_request', request_id: 'last', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test' } } }); }, 60);
      }, 1);
      if (m.type === 'control_response') { log.answers[m.response.request_id] = m.response.response.behavior; say({ type: 'result', subtype: 'success', is_error: false, result: 'Tested and done.' }); } };
    child.stdin.end = () => { log.closed = true; setTimeout(() => child.emit('close', 0), 100); };
    return child;
  };
  const r = await runSession({ agent: 'claude', project: dir, prompt: 'go', mode: 'agent', effort: 'ultracode', command, settle: 15, onAsk: async q => { asked.push(q.detail); return true; } });
  assert.deepEqual(asked, ['npm test']); assert.deepEqual(log.answers, { last: 'allow' }); assert.equal(r.answer, 'Tested and done.');
});
test('Stop also ends the commands Claude and its helpers started, though they run in groups of their own', { skip: process.platform === 'win32' }, async () => {
  const dir = folder(), file = join(dir, 'pid'), c = new AbortController();
  const claude = `const { spawn } = require('child_process');
    spawn('/bin/sh', ['-c', 'sleep 40 & echo "$$ $!" > pid; wait'], { detached: true, stdio: 'ignore' });
    setInterval(() => {}, 1000);`;
  const run = runSession({ agent: 'claude', project: dir, prompt: 'go', mode: 'agent', signal: c.signal, command: (_c, _a, options) => realSpawn(process.execPath, ['-e', claude], options) });
  const deadline = Date.now() + 5000;
  while (!existsSync(file) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
  if (!existsSync(file)) { c.abort(); await assert.rejects(run); assert.fail('Missing command IDs'); }
  await new Promise(r => setTimeout(r, 30));
  const pids = readFileSync(file, 'utf8').split(' ').map(Number), alive = p => { try { process.kill(p, 0); return true; } catch { return false; } };
  assert.equal(pids.length, 2); assert.ok(pids.every(alive));
  c.abort(); await assert.rejects(run, /cancelled/); await new Promise(r => setTimeout(r, 150));
  const left = pids.filter(alive); left.forEach(p => process.kill(p, 'SIGKILL'));
  assert.deepEqual(left, [], 'nothing keeps running');
});

test('central connections persist disabled, require consent and only enter Claude Agent arguments', async () => {
  const project = folder(), file = join(project, 'state');
  const options = { file, projects:[project], runAgent:async()=>assert.fail() };
  const queue = createQueue(options);
  const action = { type:'connection', name:'notes', op:'add', port:8123 };
  assert.throws(() => queue.dispatch({...action,name:'../bad'}));
  queue.dispatch(action);
  assert.equal(queue.snapshot().connections[0].enabled,false);
  assert.throws(() => queue.dispatch({...action,op:'enable'}));
  queue.dispatch({...action,op:'enable',consent:true});
  queue.close();
  const reopened = createQueue(options), connections = reopened.snapshot().connections;
  for (const mode of ['agent','read']) {
    const command = fakeClaude(child => {
      out(child,{type:'result',result:'ok'});
      child.emit('close',0);
    });
    await runSession({agent:'claude',project,prompt:'check',mode,command,connections});
    const args = fakeClaude.last.args, index = args.indexOf('--mcp-config');
    if (mode === 'agent') assert.deepEqual(JSON.parse(args[index+1]),{mcpServers:{'desk-notes':{type:'http',url:'http://127.0.0.1:8123/mcp'}}});
    else assert.equal(index,-1);
  }
  reopened.dispatch({...action,op:'disable'});
  reopened.dispatch({...action,op:'remove'});
  assert.deepEqual(reopened.snapshot().connections,[]);
  reopened.close();
});
