import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { READING, openClawSettings, relay, installedACP, runOther, confine, openCodeSettings, hermesSettings, windows } from './acp.js';
import { otherIds } from './public/agents.js';
import { createQueue } from './queue.js';
import { localAgent, localModels, agentModel } from './runner.js';
import { toolFolders } from './starter.js';

const folder = t => { const dir = realpathSync(mkdtempSync(join(tmpdir(), 'other-agent-'))); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const mac = process.platform === 'darwin' ? false : 'needs the macOS sandbox';
// A real program that speaks the protocol. `act` runs when it is asked something.
function agent(dir, act) {
  const file = join(dir, 'agent.js');
  writeFileSync(file, `#!${process.execPath}
const fs = require('fs'), say = o => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n');
const update = u => say({ method: 'session/update', params: { sessionId: 's', update: u } });
const text = t => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } });
const tryIt = f => { try { return f() || 'yes'; } catch (e) { return 'no'; } };
let buffer = '', answers = [];
process.stdin.on('data', d => { buffer += d; const lines = buffer.split('\\n'); buffer = lines.pop(); for (const l of lines) on(JSON.parse(l)); });
function on(m) {
  if (m.method === 'initialize') return say({ id: m.id, result: { protocolVersion: 1 } });
  if (m.method === 'session/new') return ${act.signIn ? "say({ id: m.id, error: { code: -32000, message: 'Authentication required' } })" : "say({ id: m.id, result: { sessionId: 's' } })"};
  if (m.method === 'session/prompt') { const id = m.id, prompt = m.params.prompt[0].text; ${act.run || ''} return; }
  answers.push(m); ${act.answer || ''}
}`, { mode: 0o755 });
  return () => new Map([['hermes', { file, args: [], home: [] }]]);
}
const ask = (dir, find, more = {}) => runOther({ agent: 'hermes', project: join(dir, 'work'), prompt: 'hi', find, data: join(dir, 'data'), ...more });

test('another agent reads the folder, but cannot change it, run commands or see private files', { skip: mac }, async t => {
  const dir = folder(t); mkdirSync(join(dir, 'work')); writeFileSync(join(dir, 'work', 'a.txt'), 'mango');
  const find = agent(dir, { run: `
    update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Looking' } });
    update({ sessionUpdate: 'tool_call', toolCallId: '1', title: 'read', status: 'pending', locations: [] });
    update({ sessionUpdate: 'tool_call_update', toolCallId: '1', title: 'read', locations: [{ path: 'a.txt' }] });
    text([fs.readFileSync('a.txt', 'utf8'), tryIt(() => fs.writeFileSync('made.txt', 'x')), tryIt(() => fs.unlinkSync('a.txt')),
      tryIt(() => { require('child_process').execFileSync('/bin/ls'); }), tryIt(() => fs.writeFileSync(process.env.TMPDIR + '/own', 'x')), String(process.env.SECRET_KEY)].join(' '));
    say({ id, result: { stopReason: 'end_turn' } });` });
  process.env.SECRET_KEY = 'hidden'; t.after(() => { delete process.env.SECRET_KEY; });
  const steps = [], parts = [];
  const answer = await ask(dir, find, { onStep: s => steps.push(s), onText: p => parts.push(p) });
  assert.equal(answer, 'mango no no no yes undefined'); assert.equal(parts.join(''), answer);
  assert.deepEqual(steps, [{ kind: 'thinking', text: 'Looking' }, { kind: 'step', text: 'read a.txt' }]);
  assert.equal(existsSync(join(dir, 'work', 'made.txt')), false); assert.equal(readFileSync(join(dir, 'work', 'a.txt'), 'utf8'), 'mango');
  for (const name of ['.ssh', '.codex', '.plaindesk', 'Library/Keychains']) assert.match(confine({ file: process.execPath, home: [] }, dir, '/home/me'), new RegExp('deny file-read.*"/home/me/' + name.replace('.', '\\.') + '"'));
});

test('requests of another agent are refused, and it says why it cannot answer', { skip: mac }, async t => {
  const dir = folder(t); mkdirSync(join(dir, 'work'));
  const find = agent(dir, { run: `say({ id: 90, method: 'session/request_permission', params: { options: [{ kind: 'allow_once', optionId: 'yes' }, { kind: 'reject_once', optionId: 'nope' }] } }); say({ id: 91, method: 'fs/write_text_file', params: {} }); this.id = id;`,
    answer: `if (answers.length === 2) { text(answers[0].result.outcome.optionId + ' ' + answers[1].error.code); say({ id: 3, result: { stopReason: 'end_turn' } }); }` });
  assert.equal(await ask(dir, find), 'nope -32601');
  await assert.rejects(ask(dir, agent(dir, { signIn: true })), /not signed in/);
  await assert.rejects(ask(dir, agent(dir, { run: 'process.exit(1);' })), /Terminal/);
  await assert.rejects(ask(dir, agent(dir, {}), { time: 1500 }), /too long/);
  // Out of usage: it says so at once, although the agent itself keeps trying.
  await assert.rejects(ask(dir, agent(dir, { run: "process.stderr.write('error=\"Free usage limit reached. More at x\"');" }), { time: 8000 }), /usage limit/);
  const stop = new AbortController(); setTimeout(() => stop.abort(), 700);
  await assert.rejects(ask(dir, agent(dir, {}), { signal: stop.signal }), /cancelled/);
  await assert.rejects(ask(dir, () => new Map()), /not installed/);
});

test('agents are found where their installers put them, and OpenCode can use a model of this Mac', t => {
  const dir = folder(t), bin = join(dir, '.opencode', 'bin'); mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'opencode'), '#!/bin/sh\n', { mode: 0o755 });
  assert.deepEqual([...installedACP(toolFolders('', dir, process.execPath)).keys()].filter(k => k === 'opencode'), ['opencode']);
  assert.equal(installedACP('.').size, 0); assert.ok(otherIds.includes('openclaw'));
  const local = JSON.parse(openCodeSettings('small:4b'));
  assert.equal(local.model, 'ollama/small:4b'); assert.match(local.provider.ollama.options.baseURL, /127\.0\.0\.1/);
  assert.equal(local.agent.desk.tools['*'], false); assert.equal(JSON.parse(openCodeSettings()).model, undefined);
});

test('a chat with another agent runs like any chat and never gets more than reading', async t => {
  const dir = folder(t), calls = [];
  const queue = createQueue({ file: join(dir, 'state.json'), projects: [dir], runAgent: async a => { calls.push(a); a.onText?.('Hel'); return 'Hello'; } });
  t.after(() => queue.close());
  queue.dispatch({ type: 'chat', project: dir, agent: 'hermes', prompt: 'hi' });
  queue.dispatch({ type: 'chat', project: dir, agent: 'opencode', cloudModel: 'this-mac', prompt: 'hi' });
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(queue.snapshot().chats.map(c => [c.agent, c.messages.at(-1).content, c.messages.at(-1).model]).sort(), [['hermes', 'Hello', 'Hermes'], ['opencode', 'Hello', 'OpenCode on this Mac']]);
  assert.ok(calls.every(c => !c.write)); assert.equal(calls.find(c => c.agent === 'opencode').cloudModel, 'this-mac');
  for (const bad of [{ mode: 'agent' }, { effort: 'high' }]) assert.throws(() => queue.dispatch({ type: 'chat', project: dir, agent: 'hermes', prompt: 'hi', ...bad }));
  assert.throws(() => queue.dispatch({ type: 'run', project: dir, agent: 'hermes', prompt: 'hi', write: true }));
});

test('an agent with a model of this Mac runs one at a time and stops when memory runs low', async t => {
  const original = globalThis.fetch, sent = []; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, o) => { sent.push([o.method, url.split('/api/')[1], JSON.parse(o.body)]); return new Response('{}'); };
  let running = 0, most = 0, low;
  const parts = { choose: async () => 'small:4b', check: async () => true, guard: async c => { low = c; return setInterval(() => {}, 1000); },
    run: async r => { most = Math.max(most, ++running); await new Promise(done => { setTimeout(done, 60); r.signal.addEventListener('abort', done); }); running--; r.signal.throwIfAborted(); return r.localModel; } };
  assert.deepEqual(await Promise.all([localAgent({}, parts), localAgent({}, parts)]), ['plaindesk-chat', 'plaindesk-chat']); assert.equal(most, 1);
  // OpenCode cannot ask for a smaller window itself, and Ollama's own default can fill the memory of a Mac.
  assert.deepEqual(sent.slice(0, 3), [['POST', 'create', { model: 'plaindesk-chat', from: 'small:4b', parameters: { num_ctx: 16384 }, stream: false }],
    ['POST', 'generate', { model: 'plaindesk-chat', keep_alive: 0 }], ['DELETE', 'delete', { model: 'plaindesk-chat' }]]);
  assert.equal(sent.length, 6);
  const cut = localAgent({}, parts); setTimeout(() => low.abort(), 20); await assert.rejects(cut, /memory pressure/); assert.equal(sent.at(-1)[1], 'delete');
  await assert.rejects(localAgent({}, { ...parts, choose: async () => undefined }), /No Ollama model/);
  const big = localAgent({ agent: 'hermes' }, parts); setTimeout(() => low.abort(), 20); await assert.rejects(big, /small:4b.*too big.*Hermes/);
  assert.equal(sent.findLast(x => x[1] === 'create')[2].parameters.num_ctx, windows.hermes);
  globalThis.fetch = async url => new Response(JSON.stringify(url.endsWith('/tags') ? { models: [{ name: 'small:4b' }, { name: 'plaindesk-chat:latest' }] } : {}));
  assert.deepEqual(await localModels(), ['small:4b']);
});

test('the folder of an agent works inside the data folder of Plaindesk, while your chats there stay hidden', { skip: mac }, async t => {
  const dir = folder(t), home = process.env.HOME; mkdirSync(join(dir, 'work')); mkdirSync(join(dir, '.plaindesk')); writeFileSync(join(dir, '.plaindesk', 'state.json'), 'private');
  t.after(() => { process.env.HOME = home; }); process.env.HOME = dir;
  const find = agent(dir, { run: `text([tryIt(() => fs.readFileSync(process.env.HOME + '/.plaindesk/state.json', 'utf8')), tryIt(() => { fs.mkdirSync(process.env.TMPDIR + '/a/b', { recursive: true }); fs.writeFileSync(process.env.TMPDIR + '/a/b/c', 'x'); }), tryIt(() => { fs.realpathSync(process.env.TMPDIR); }), tryIt(() => { fs.readdirSync(process.env.HOME + '/.plaindesk'); })].join(' ')); say({ id, result: { stopReason: 'end_turn' } });` });
  assert.equal(await ask(dir, find, { data: join(dir, '.plaindesk', 'agents') }), 'no yes yes no');
});

test('a Python agent may start Python itself, also when Python starts a second program', t => {
  const dir = folder(t), python = join(dir, 'Versions', 'bin', 'python3'), inner = join(dir, 'Versions', 'Resources', 'Python.app', 'Contents', 'MacOS', 'Python');
  for (const f of [python, inner]) { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, '', { mode: 0o755 }); }
  const file = join(dir, 'hermes'); writeFileSync(file, `#!${python}\n`, { mode: 0o755 });
  const allowed = confine({ file, home: [] }, dir, '/home/me').split('\n').find(l => l.startsWith('(allow process-exec'));
  for (const f of [file, python, inner]) assert.ok(allowed.includes(`(literal ${JSON.stringify(f)})`), f);
});

test('Hermes on this Mac gets a home of its own; with your setup it uses yours', { skip: mac }, async t => {
  const dir = folder(t); mkdirSync(join(dir, 'work'));
  const find = agent(dir, { run: `text(String(process.env.HERMES_HOME)); say({ id, result: { stopReason: 'end_turn' } });` });
  assert.equal(await ask(dir, find, { localModel: 'small:4b' }), join(dir, 'data', 'hermes'));
  const config = JSON.parse(readFileSync(join(dir, 'data', 'hermes', 'config.yaml'), 'utf8'));
  assert.deepEqual(config, JSON.parse(hermesSettings('small:4b', config.model.base_url)));
  assert.match(config.model.base_url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}\/v1$/); assert.ok(config.model.context_length >= 64000);
  assert.equal(await ask(dir, find), 'undefined');
});

test('agents get the lightest capable model, so they fit in memory', async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  const has = models => { globalThis.fetch = async url => new Response(JSON.stringify(url.endsWith('/tags') ? { models: models.map(([name, gb]) => ({ name, size: gb * 1e9 })) } : {})); };
  has([['big:12b', 7.6], ['mid:9b', 6.6], ['tiny:1b', 0.8]]); assert.equal(await agentModel(), 'mid:9b');
  has([['tiny:1b', 0.8], ['small:2b', 1.6]]); assert.equal(await agentModel(), 'small:2b');
  has([]); assert.equal(await agentModel(), undefined);
});

test('Hermes may use small reading commands, but nothing that changes files or starts apps', { skip: mac }, async t => {
  const dir = folder(t); mkdirSync(join(dir, 'work')); writeFileSync(join(dir, 'work', 'a.txt'), 'mango');
  const run = `const sh = c => tryIt(() => require('child_process').execFileSync('/bin/bash', ['-c', c], { encoding: 'utf8', stdio: 'pipe' }).trim());
    text([sh('head -c 5 a.txt'), sh('grep -l mango *.txt'), sh('echo x > made.txt'), sh('rm a.txt'), sh('curl -V'), sh('/usr/bin/open -h'), sh('launchctl help'), sh('osascript -e 1')].join(' ')); say({ id, result: { stopReason: 'end_turn' } });`;
  const find = agent(dir, { run });
  const hermes = () => new Map([['hermes', { ...find().get('hermes'), uses: READING }]]);
  assert.equal(await ask(dir, hermes), 'mango a.txt no no no no no no');
  assert.equal(await ask(dir, find), 'no no no no no no no no');
  assert.equal(existsSync(join(dir, 'work', 'a.txt')), true);
});

test('the relay for Hermes passes on reading tools only, and says so when a chat is too long', async t => {
  const got = [], ollama = createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; got.push([req.url, JSON.parse(b)]); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: hello\n\n'); });
  await new Promise(r => ollama.listen(0, '127.0.0.1', r)); t.after(() => ollama.close());
  const { url, close } = await relay('http://127.0.0.1:' + ollama.address().port, 'plaindesk-chat', '/my/work'); t.after(close);
  const post = (to, body) => fetch(to + '/chat/completions', { method: 'POST', body: JSON.stringify(body) });
  const tools = ['terminal', 'read_file', 'write_file', 'search_files'].map(name => ({ type: 'function', function: { name, parameters: { type: 'object', properties: { path: { type: 'string', default: '.' } }, required: ['pattern'] } } }));
  const ok = await post(url, { model: 'other', messages: [{ role: 'user', content: 'hi' }], tools, max_tokens: 65536, options: { num_ctx: 65536 } });
  assert.equal(await ok.text(), 'data: hello\n\n');
  assert.equal(got[0][0], '/v1/chat/completions'); const sent = got[0][1];
  assert.deepEqual(sent.tools.map(x => x.function.name), ['read_file', 'search_files']);
  assert.deepEqual(sent.tools[1].function.parameters.required, ['pattern', 'path']); assert.match(sent.tools[1].function.parameters.properties.path.description, /\/my\/work/);
  assert.equal(sent.messages[0].role, 'system'); assert.match(sent.messages[0].content, /\/my\/work/); assert.equal(sent.messages[1].content, 'hi');
  assert.equal(sent.model, 'plaindesk-chat'); assert.equal(sent.options, undefined); assert.ok(sent.max_tokens <= 4096); assert.equal(sent.reasoning_effort, 'none');
  const long = await post(url, { messages: [{ role: 'user', content: 'x'.repeat(windows.hermes * 4) }] });
  assert.equal(long.status, 400); assert.match((await long.json()).error.message, /context length/); assert.equal(got.length, 1);
  assert.equal((await post(url.replace(/\/[0-9a-f-]{36}/, ''), {})).status, 404);
});

test('OpenClaw on this Mac answers once, without its background service, and can only read', { skip: mac }, async t => {
  const dir = folder(t), file = join(dir, 'openclaw'), data = join(dir, 'data'); mkdirSync(join(dir, 'work')); writeFileSync(join(dir, 'work', 'plan.txt'), 'x'); writeFileSync(join(dir, 'work', '.env'), 'x');
  const make = body => { writeFileSync(file, `#!${process.execPath}
let p = ''; process.stdin.on('data', d => p += d).on('end', () => { const fs = require('fs'), a = process.argv.slice(2), at = k => a[a.indexOf(k) + 1]; ${body} });`, { mode: 0o755 }); return () => new Map([['openclaw', { file, args: ['acp'], home: ['.openclaw'] }]]); };
  const go = (find, more) => runOther({ agent: 'openclaw', project: join(dir, 'work'), prompt: 'When?', find, data, localModel: 'small:4b', ...more });
  const parts = [], answer = JSON.parse(await go(make(`const c = JSON.parse(fs.readFileSync(at('--config'), 'utf8')); let made = 'yes'; try { fs.writeFileSync('new.txt', 'x'); } catch { made = 'no'; }
    console.log(JSON.stringify({ ok: true, final: JSON.stringify({ start: a.slice(0, 2), cwd: at('--cwd'), tools: c.tools, model: c.agents.defaults.model.primary, home: process.env.OPENCLAW_STATE_DIR, made, p }) }));`), { onText: x => parts.push(x) }));
  assert.deepEqual(answer.start, ['agent', 'exec']); assert.equal(answer.cwd, join(dir, 'work')); assert.deepEqual(answer.tools, { allow: ['read'] });
  assert.equal(answer.model, 'ollama/small:4b'); assert.equal(answer.made, 'no'); assert.match(answer.p, /plan\.txt/); assert.match(answer.p, /When\?$/); assert.doesNotMatch(answer.p, /\.env/);
  assert.equal(parts.length, 1); assert.ok(answer.home.startsWith(join(data, 'openclaw'))); assert.equal(existsSync(answer.home), false);
  await assert.rejects(go(make(`console.log(JSON.stringify({ ok: false, error: { message: 'model is missing' } })); process.exitCode = 1;`)), /model is missing/);
  await assert.rejects(go(make('process.exit(1);')), /Terminal/);
  await assert.rejects(go(make('setInterval(() => {}, 1000);'), { time: 700 }), /too long/);
  const stop = new AbortController(); setTimeout(() => stop.abort(), 500);
  await assert.rejects(go(make('setInterval(() => {}, 1000);'), { signal: stop.signal }), /cancelled/);
  assert.match(JSON.parse(openClawSettings('m')).models.providers.ollama.baseUrl, /127\.0\.0\.1:11434$/);
});
