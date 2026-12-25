import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, symlinkSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { useTool, runBuiltin, fit, TOOLS } from './builtin.js';
import { keepHistories, snapshotTree, changedFiles, treeDiff, undoWork } from './work.js';
import { engines } from './engines.js';
import { createQueue } from './queue.js';
import { serviceTurn, modelId } from './service.js';
import { providerService, serviceNote } from './connections.js';

const folder = t => { const dir = realpathSync(mkdtempSync(join(tmpdir(), 'plaindesk-builtin-'))); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const wait = async (ok, ms = 4000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw Error('Waited too long'); await new Promise(r => setTimeout(r, 10)); } };

test('built-in tools stay inside the folder and away from secrets', async t => {
  const dir = folder(t), out = folder(t);
  writeFileSync(join(out, 'far.txt'), 'outside'); symlinkSync(out, join(dir, 'link'));
  writeFileSync(join(dir, '.env'), 'A=1'); writeFileSync(join(dir, 'my-password.txt'), 'x'); writeFileSync(join(dir, 'tokenizer.js'), 'ok');
  writeFileSync(join(dir, 'config.js'), 'const apiKey = "abcdefgh12345678"'); mkdirSync(join(dir, 'sub'));
  for (const path of ['../far.txt', '/etc/passwd', 'link/far.txt', '.env', 'my-password.txt', 'sub/../../x', '', '-rf', 'node_modules/a.js'])
    for (const [name, args] of [['read_file', { path }], ['write_file', { path, content: 'x' }], ['edit_file', { path, old: 'a', new: 'b' }], ['move_file', { from: path, to: 'z.txt' }], ['move_file', { from: 'tokenizer.js', to: path }], ['make_document', { path: path + '.docx', content: 'x' }]])
      if (!(name === 'make_document' && path === '')) await assert.rejects(useTool(dir, name, args), undefined, name + ' ' + path);
  await assert.rejects(useTool(dir, 'read_file', { path: 'config.js' }), /key or password/);
  assert.equal(await useTool(dir, 'read_file', { path: 'tokenizer.js' }), 'ok');
  const list = await useTool(dir, 'list_files', {});
  assert.equal(await useTool(dir, 'list_files', { folder: null }), list);
  assert.deepEqual(list.split('\n').sort(), ['config.js', 'sub/', 'tokenizer.js']);
  assert.doesNotMatch(await useTool(dir, 'search_files', { text: 'apiKey' }), /abcdefgh/);
  assert.equal(readFileSync(join(out, 'far.txt'), 'utf8'), 'outside');
});
test('built-in tools write, change, move and make files, and never replace one by moving', async t => {
  const dir = folder(t);
  assert.match(await useTool(dir, 'write_file', { path: 'a/b/new page.md', content: 'one two one' }), /Created/);
  await assert.rejects(useTool(dir, 'edit_file', { path: 'a/b/new page.md', old: 'one', new: '1' }), /more than once/);
  await assert.rejects(useTool(dir, 'edit_file', { path: 'a/b/new page.md', old: 'zero', new: '1' }), /not found/);
  await useTool(dir, 'edit_file', { path: 'a/b/new page.md', old: 'two', new: '$& 2' });
  assert.equal(readFileSync(join(dir, 'a/b/new page.md'), 'utf8'), 'one $& 2 one');
  writeFileSync(join(dir, 'taken.md'), 'keep');
  await assert.rejects(useTool(dir, 'move_file', { from: 'a/b/new page.md', to: 'taken.md' }), /already exists/);
  await assert.rejects(useTool(dir, 'move_file', { from: 'taken.md', to: 'taken.sh' }), /same file ending/);
  await useTool(dir, 'move_file', { from: 'taken.md', to: 'kept/Taken.md' });
  assert.equal(readFileSync(join(dir, 'kept/Taken.md'), 'utf8'), 'keep'); assert.ok(!existsSync(join(dir, 'taken.md')));
  await useTool(dir, 'make_document', { path: 'letter.docx', content: 'Hello there' });
  assert.match(await useTool(dir, 'read_file', { path: 'letter.docx' }), /Hello there/);
  await assert.rejects(useTool(dir, 'make_document', { path: 'letter.docx', content: 'x' }), /already exists/);
  // A Mac screenshot has a narrow space in its name; models write an ordinary one.
  writeFileSync(join(dir, 'Shot 9.04\u202fPM.txt'), 'shot');
  assert.equal(await useTool(dir, 'read_file', { path: 'Shot 9.04 PM.txt' }), 'shot');
});
test('commands wait for a yes, get no keys, and end when stopped', async t => {
  const dir = folder(t), asks = [];
  process.env.TEST_API_KEY = 'hidden-value'; t.after(() => { delete process.env.TEST_API_KEY; });
  assert.match(await useTool(dir, 'run_command', { command: 'touch no' }, { onAsk: async q => { asks.push(q); return false; } }), /said no/);
  assert.match(await useTool(dir, 'run_command', { command: 'touch no' }), /said no/);
  assert.ok(!existsSync(join(dir, 'no'))); assert.equal(asks[0].detail, 'touch no');
  const said = await useTool(dir, 'run_command', { command: 'echo "k=$TEST_API_KEY"; pwd; exit 3' }, { onAsk: async () => true });
  assert.match(said, /code 3/); assert.match(said, /k=\n/); assert.ok(said.includes(dir));
  const stop = new AbortController(), started = Date.now();
  setTimeout(() => stop.abort(), 100);
  await assert.rejects(useTool(dir, 'run_command', { command: 'sleep 20 & sleep 20; touch late' }, { onAsk: async () => true, signal: stop.signal }), /cancelled/);
  assert.ok(Date.now() - started < 5000);
});
test('the loop reports errors to the model, stops repeating, and answers every request', async t => {
  const dir = folder(t), seen = [], steps = [];
  const plan = [
    { text: 'Looking', calls: [{ id: '1', name: 'read_file', args: { path: 'nope.txt' } }, { id: '2', name: 'made_up', args: {} }, { id: '3', name: 'write_file', args: {}, broken: true }] },
    { text: '', calls: [{ id: '4', name: 'write_file', args: { path: 'x.txt', content: 'hi' } }] },
    { text: 'Done.', calls: [] }
  ];
  const { answer } = await runBuiltin({ project: dir, messages: [{ role: 'user', content: 'go' }], onStep: s => steps.push(s), think: async ({ messages }) => { seen.push(messages); return plan.shift(); } });
  assert.equal(answer, 'Done.'); assert.equal(readFileSync(join(dir, 'x.txt'), 'utf8'), 'hi');
  const results = seen[1].filter(m => m.role === 'tool');
  assert.deepEqual(results.map(m => m.id), ['1', '2', '3']); assert.ok(results.every(m => m.content.startsWith('Error: ')));
  assert.ok(steps.some(s => s.text === 'Write x.txt'));
  let turns = 0;
  const same = await runBuiltin({ project: dir, messages: [{ role: 'user', content: 'go' }], think: async ({ tools }) => { turns++; return tools.length ? { text: '', calls: [{ id: 'a', name: 'list_files', args: {} }] } : { text: 'Stuck.', calls: [] }; } });
  assert.equal(same.answer, 'Stuck.'); assert.ok(turns <= 6, String(turns));
});
test('old results make room, the question and newest messages stay', () => {
  const messages = [{ role: 'system', content: 's' }, { role: 'user', content: 'question' }, { role: 'assistant', content: '', calls: [{ id: '1', name: 'read_file', args: {} }] }, { role: 'tool', content: 'x'.repeat(5000), id: '1' }, { role: 'assistant', content: '', calls: [] }, { role: 'tool', content: 'y'.repeat(3000), id: '2' }];
  const cut = fit(messages, 4000);
  assert.equal(cut.length, 6); assert.match(cut[3].content, /removed/); assert.equal(cut[3].id, '1'); assert.equal(cut[5].content.length, 3000); assert.equal(cut[1].content, 'question');
});
test('a folder without git can be undone, and secrets are not copied', t => {
  const dir = folder(t), data = folder(t);
  keepHistories(join(data, 'history')); t.after(() => keepHistories(null));
  writeFileSync(join(dir, 'a.txt'), 'old'); writeFileSync(join(dir, 'gone.txt'), 'gone'); writeFileSync(join(dir, '.env'), 'SECRET=1');
  const before = snapshotTree(dir);
  writeFileSync(join(dir, 'a.txt'), 'new'); rmSync(join(dir, 'gone.txt')); mkdirSync(join(dir, 'd')); writeFileSync(join(dir, 'd/tokenizer.js'), 'x'); writeFileSync(join(dir, '.env'), 'SECRET=2');
  const after = snapshotTree(dir), files = changedFiles(dir, before, after);
  assert.deepEqual(files, [{ path: 'a.txt', status: 'M' }, { path: 'd/tokenizer.js', status: 'A' }, { path: 'gone.txt', status: 'D' }]);
  assert.match(treeDiff(dir, before, after), /-old[\s\S]*\+new/);
  assert.ok(!existsSync(join(dir, '.git')));
  undoWork(dir, { before, after, files });
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'old'); assert.equal(readFileSync(join(dir, 'gone.txt'), 'utf8'), 'gone'); assert.ok(!existsSync(join(dir, 'd')));
  assert.equal(readFileSync(join(dir, '.env'), 'utf8'), 'SECRET=2');
});
test('a chat with a local model works in the folder in Agent mode, asks, and can be undone', async t => {
  const dir = folder(t), data = folder(t);
  keepHistories(join(data, 'history')); t.after(() => keepHistories(null));
  const plan = [{ text: 'I will do it.', calls: [{ id: '1', name: 'write_file', args: { path: 'made.txt', content: 'hi' } }, { id: '2', name: 'run_command', args: { command: 'echo ran > ran.txt', why: 'test' } }] }, { text: 'Made it.', calls: [] }];
  const got = [];
  const q = createQueue({ file: join(data, 'w.json'), projects: [dir], ...engines({ runAgent: async () => 'x', runSession: async () => ({ answer: 'x' }), local: async part => { got.push(part); return plan.shift(); } }) });
  t.after(() => q.close());
  const { chatId } = q.dispatch({ type: 'chat', project: dir, agent: 'ollama', model: 'm:1', prompt: 'make it', mode: 'agent' });
  const last = () => q.snapshot().chats.find(c => c.id === chatId).messages.at(-1);
  await wait(() => last().asks?.[0]?.status === 'waiting');
  q.dispatch({ type: 'chatAnswer', id: chatId, askId: last().asks[0].id, allow: true });
  await wait(() => last().work?.status === 'done');
  assert.equal(last().content, 'Made it.'); assert.equal(got[0].model, 'm:1'); assert.equal(got[0].tools.length, TOOLS.length);
  assert.deepEqual(last().work.files.map(f => f.path), ['made.txt', 'ran.txt']);
  q.dispatch({ type: 'chatUndoWork', id: chatId, workId: last().work.id });
  assert.ok(!existsSync(join(dir, 'made.txt')) && !existsSync(join(dir, 'ran.txt')));
});

const sse = parts => new Response(parts.map(p => 'data: ' + JSON.stringify(p) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
const tools = [{ name: 'read_file', description: 'd', parameters: { type: 'object', properties: {} } }];
test('OpenAI style: streams text and tool requests, sends results back, and never sends the key as text', async () => {
  const sent = [], texts = [];
  const send = async (url, o) => { sent.push([url, o]); return sse([{ choices: [{ delta: { content: 'Hel' } }] }, { choices: [{ delta: { content: 'lo', tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_file', arguments: '{"pa' } }] } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a"}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 5, completion_tokens: 2 } }]); };
  const config = { key: 'k-123456', kind: 'openai', base: 'https://s.invalid/v1' };
  const out = await serviceTurn({ config, model: 'a/B:c', send, tools, onText: x => texts.push(x), messages: [{ role: 'user', content: 'my key is k-123456' }, { role: 'assistant', content: '', calls: [{ id: 'z', name: 'read_file', args: { path: 'q' } }] }, { role: 'tool', id: 'z', name: 'read_file', content: 'r' }] });
  assert.deepEqual(out, { text: 'Hello', tokens: 7, calls: [{ id: 'c1', name: 'read_file', args: { path: 'a' } }] }); assert.deepEqual(texts, ['Hel', 'lo']);
  const body = sent[0][1].body, data = JSON.parse(body);
  assert.ok(!body.includes('k-123456')); assert.equal(data.model, 'a/B:c'); assert.equal(data.messages[1].tool_calls[0].id, 'z'); assert.equal(data.messages[2].tool_call_id, 'z'); assert.equal(sent[0][1].redirect, 'error');
});
test('Anthropic style: takes turns, groups results and reads tool requests', async () => {
  let data;
  const send = async (url, o) => { data = JSON.parse(o.body); return sse([{ type: 'message_start', message: { usage: { input_tokens: 4 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'text' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } }, { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't', name: 'read_file' } }, { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":"b"}' } }, { type: 'message_delta', delta: {}, usage: { output_tokens: 3 } }]); };
  const out = await serviceTurn({ config: { key: 'kkkkkkkk', kind: 'anthropic', base: 'https://s.invalid/v1' }, model: 'm', send, tools, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'u' }, { role: 'assistant', content: '', calls: [{ id: '1', name: 'read_file', args: {} }, { id: '2', name: 'read_file', args: {} }] }, { role: 'tool', id: '1', content: 'a' }, { role: 'tool', id: '2', content: 'b' }] });
  assert.deepEqual(out, { text: 'Hi', tokens: 7, calls: [{ id: 't', name: 'read_file', args: { path: 'b' } }] });
  assert.equal(data.system, 'S'); assert.deepEqual(data.messages.map(m => m.role), ['user', 'assistant', 'user']); assert.equal(data.messages[2].content.length, 2);
});
test('service errors say what to do, hide the key, and stopping works', async () => {
  const turn = (send, extra) => serviceTurn({ config: { key: 'secret-key-1', kind: 'openai', base: 'https://s.invalid/v1' }, model: 'm', messages: [{ role: 'user', content: 'u' }], send, ...extra });
  for (const [status, words] of [[401, /did not accept your key/], [429, /limit/], [404, /does not know this model/], [500, /problem right now/]])
    await assert.rejects(turn(async () => new Response(JSON.stringify({ error: { message: 'bad secret-key-1' } }), { status })), e => words.test(e.message) && !e.message.includes('secret-key-1'));
  await assert.rejects(turn(async () => { throw Error('secret-key-1'); }), e => /Could not reach/.test(e.message));
  const never = (_, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(Error('x'))));
  const stop = new AbortController(); setTimeout(() => stop.abort(), 20);
  await assert.rejects(turn(never, { signal: stop.signal }), /cancelled/);
  await assert.rejects(turn(never, { idle: 20 }), /stopped answering/);
});
test('a saved service offers several models without the key in its note, and answers in a saved chat', async t => {
  const dir = folder(t); let state = null, sent;
  const vault = { get: async () => state, set: async v => { state = v; }, remove: async () => { state = null; } };
  const file = join(dir, 'service.json');
  const service = providerService(vault, async (url, o) => { if (url.endsWith('/models')) return Response.json({ data: [{ id: 'b/two' }, { id: 'a:one' }] }); sent = JSON.parse(o.body); return sse([{ choices: [{ delta: { content: 'yes' } }] }]); }, serviceNote(file));
  await service({ op: 'save', key: 'the-secret', kind: 'openai', model: 'a:one', base: 'https://s.invalid/v1', consent: true });
  assert.deepEqual((await service({ op: 'offers' })).offers, ['a:one', 'b/two']);
  await assert.rejects(service({ op: 'models', models: ['bad name'] }));
  await service({ op: 'models', models: ['a:one', 'b/two'] });
  assert.ok(!readFileSync(file, 'utf8').includes('the-secret')); assert.equal(service.nameOf(modelId('b/two')), 'b/two');
  const q = createQueue({ file: join(dir, 'w.json'), projects: [dir], ...engines({ runAgent: async () => 'wrong', runSession: async () => ({ answer: 'wrong' }), service }), nameOf: service.nameOf });
  t.after(() => q.close());
  q.dispatch({ type: 'chat', project: dir, agent: 'service', cloudModel: modelId('b/two'), prompt: 'hello' });
  await wait(() => q.snapshot().chats[0].status !== 'running');
  const c = q.snapshot().chats[0];
  assert.equal(c.error, undefined); assert.equal(c.messages[1].content, 'yes'); assert.equal(c.messages[1].model, 'b/two'); assert.equal(sent.model, 'b/two');
  await service({ op: 'remove' }); assert.equal(service.info(), null); assert.ok(!existsSync(file));
});
