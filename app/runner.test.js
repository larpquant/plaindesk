import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAgent, localModelReady, startPressureGuard, codexModels, cloudModels } from './runner.js';

test('runs CLIs through stdin and parses final output', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runner-')); const old = process.env.PATH;
  try {
    for (const [name, output] of [['codex', '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'], ['claude', '{"result":"done","is_error":false}']]) {
      const path = join(dir, name); await writeFile(path, `#!/bin/sh\nread line\nprintf '%s\\n' '${output}'\n`); await chmod(path, 0o755);
    }
    process.env.PATH = dir + ':' + old;
    for (const agent of ['codex', 'claude']) assert.equal(await runAgent({ agent, project: dir, prompt: 'hello' }), 'done');
    await assert.rejects(runAgent({ agent: 'other', project: dir, prompt: 'x' }), /Invalid/);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(runAgent({ agent: 'codex', project: dir, prompt: 'x', signal: controller.signal }), /cancelled/);
  } finally { process.env.PATH = old; await rm(dir, { recursive: true, force: true }); }
});

import { withUltracode } from './runner.js';
test('Ultracode is offered by Claude models that support it, from the version of Claude Code that has it', () => {
  const on = (id, version) => withUltracode(id, version);
  for (const id of ['claude-opus-5-6', 'claude-sonnet-5', 'claude-haiku-5-5', 'claude-opus-4-7', 'claude-opus-4-8', 'claude-fable-5-2']) assert.equal(on(id, '2.1.354 (Claude Code)'), true, id);
  for (const id of ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5']) assert.equal(on(id, '2.1.354 (Claude Code)'), false, id);
  assert.equal(on('claude-opus-5-6', '2.1.203 (Claude Code)'), true); assert.equal(on('claude-opus-5-6', '2.1.202 (Claude Code)'), false);
  assert.equal(on('claude-opus-5-6', '3.0.0 (Claude Code)'), true); assert.equal(on('claude-opus-5-6', ''), false);
});

test('a signed-in Gemini CLI can plan a team job with the selected model', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gemini-plan-'));
  const { HOME, PATH, GEMINI_API_KEY } = process.env;
  try {
    process.env.HOME = dir;
    process.env.PATH = dir;
    delete process.env.GEMINI_API_KEY;
    const args = { agent: 'gemini', project: dir, prompt: 'Plan this task', cloudModel: 'gemini-2.5-pro', planSize: 2 };
    await assert.rejects(runAgent(args), /signed out/);
    await mkdir(join(dir, '.gemini'));
    await writeFile(join(dir, '.gemini', 'oauth_creds.json'), '{}');
    await writeFile(join(dir, 'gemini'), `#!/bin/sh
read line
case "$*" in
  *"-m gemini-2.5-pro"*) printf '%s' '{"response":"Plan ready"}' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
    assert.equal(await runAgent(args), 'Plan ready');
  } finally {
    for (const [k, v] of Object.entries({ HOME, PATH, GEMINI_API_KEY })) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test('Gemini works in any plain folder, and a folder with its own Gemini settings or .env is never trusted for you', async () => {
  const home = await mkdtemp(join(tmpdir(), 'gemini-trust-')), { HOME, PATH, GEMINI_API_KEY, GEMINI_CLI_TRUST_WORKSPACE } = process.env;
  try {
    process.env.HOME = home; process.env.PATH = home + ':/usr/bin:/bin'; delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_CLI_TRUST_WORKSPACE;
    await mkdir(join(home, '.gemini')); await writeFile(join(home, '.gemini', 'oauth_creds.json'), '{}');
    // Like the real one (0.74): in a folder that is not trusted it stops with code 55.
    await writeFile(join(home, 'gemini'), '#!/bin/sh\nread line\n[ "$GEMINI_CLI_TRUST_WORKSPACE" = true ] || exit 55\nprintf \'{"response":"done"}\'\n', { mode: 0o755 });
    const folder = async (...made) => { const dir = await mkdtemp(join(home, 'p-')); for (const f of made) { await mkdir(join(dir, f, '..'), { recursive: true }); await writeFile(join(dir, f), ''); } return dir; };
    const run = project => runAgent({ agent: 'gemini', project, prompt: 'hello' });
    assert.equal(await run(await folder('notes.txt')), 'done');
    assert.equal(await run(home), 'done', 'your own settings in your home folder are fine');
    for (const own of ['.env', '.gemini/settings.json']) await assert.rejects(run(await folder(own)), /does not trust this folder/, own);
    const outer = await folder('.env', 'inner/a.txt');
    await assert.rejects(run(join(outer, 'inner')), /does not trust this folder/, 'Gemini also looks in the folders above');
  } finally {
    for (const [k, v] of Object.entries({ HOME, PATH, GEMINI_API_KEY, GEMINI_CLI_TRUST_WORKSPACE })) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await rm(home, { recursive: true, force: true });
  }
});
test('a Gemini key uses a model that new keys can use, and says in plain words why Google refused', async () => {
  const original = globalThis.fetch, { GEMINI_API_KEY, PLAINDESK_GEMINI_MODEL } = process.env, urls = [];
  let reply;
  try {
    process.env.GEMINI_API_KEY = 'fixture'; delete process.env.PLAINDESK_GEMINI_MODEL;
    globalThis.fetch = async url => { urls.push(url); return new Response(reply[1], { status: reply[0] }); };
    const run = () => runAgent({ agent: 'gemini', project: '/tmp', prompt: 'hello', cloudModel: 'auto' });
    reply = [200, '{"candidates":[{"content":{"parts":[{"text":"hi"}]}}]}'];
    assert.equal(await run(), 'hi'); assert.match(urls[0], /models\/gemini-3\.5-flash-lite:generateContent$/);
    for (const [status, body, said] of [[400, '{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}', /did not accept your Gemini key/], [403, '{}', /did not accept your Gemini key/],
      [429, '{}', /limit of your Google plan/], [404, '{}', /model is not available/], [400, '{}', /returned an error/], [503, '', /returned an error/]]) {
      reply = [status, body]; await assert.rejects(run(), said, status + ' ' + body);
    }
    // Shut down by Google, or closed to people who did not use them before.
    const offered = (await cloudModels()).gemini.map(m => m.id);
    assert.ok(offered.includes('auto') && offered.length > 2);
    for (const gone of ['gemini-3-pro-preview', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']) assert.ok(!offered.includes(gone), gone);
  } finally { globalThis.fetch = original; for (const [k, v] of Object.entries({ GEMINI_API_KEY, PLAINDESK_GEMINI_MODEL })) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

test('uses tool-free chat requests and rejects cloud models', async () => {
  const original = globalThis.fetch, oldModel = process.env.PLAINDESK_MODEL, oldKey = process.env.GEMINI_API_KEY;
  const calls = [];
  try {
    globalThis.fetch = async (url, options) => { calls.push([url, options]); return new Response(JSON.stringify(url.endsWith('/api/show') ? {details:{family:'qwen'}} : url.startsWith('http:') ? {message:{content:'local'}} : {candidates:[{content:{parts:[{text:'remote'}]}}]})); };
    process.env.PLAINDESK_MODEL = 'qwen2.5-coder:1.5b'; process.env.GEMINI_API_KEY = 'fixture';
    assert.equal(await runAgent({agent:'ollama', project:'/tmp', prompt:'hello'}), 'local');
    assert.equal(await runAgent({agent:'gemini', project:'/tmp', prompt:'hello'}), 'remote');
    assert.equal(await runAgent({agent:'gemini', project:'/tmp', prompt:'hello', cloudModel:'gemini-2.5-pro'}), 'remote');
    assert.match(calls[3][0], /models\/gemini-2\.5-pro:generateContent$/);
    assert.equal(calls[0][0], 'http://127.0.0.1:11434/api/show');
    assert.equal(calls[1][0], 'http://127.0.0.1:11434/api/chat');
    assert.equal(JSON.parse(calls[0][1].body).tools, undefined);
    assert.equal(JSON.parse(calls[2][1].body).tools, undefined);
    process.env.PLAINDESK_MODEL = 'test:cloud';
    await assert.rejects(runAgent({agent:'ollama', project:'/tmp', prompt:'hello'}), /Invalid local model/);
    await assert.rejects(runAgent({agent:'claude', project:'/tmp', prompt:'hello', write:true}), /Invalid/);
  } finally { globalThis.fetch = original; if (oldModel === undefined) delete process.env.PLAINDESK_MODEL; else process.env.PLAINDESK_MODEL = oldModel; if (oldKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = oldKey; }
});

test('refuses remote-backed local models before sending a prompt', async () => {
  const original = globalThis.fetch, model = process.env.PLAINDESK_MODEL;
  let calls = 0;
  try {
    process.env.PLAINDESK_MODEL = 'local-alias';
    globalThis.fetch = async (url, options) => { calls++; assert.equal(options.redirect, 'error'); assert(url.endsWith('/api/show')); return new Response(JSON.stringify({remote_host:'example.com'})); };
    assert.equal(await localModelReady(), false);
    await assert.rejects(runAgent({agent:'ollama', project:'/tmp', prompt:'private prompt'}), /remote/);
    assert.equal(calls, 2);
  } finally { globalThis.fetch = original; if (model === undefined) delete process.env.PLAINDESK_MODEL; else process.env.PLAINDESK_MODEL = model; }
});

test('limits local memory and skips cancelled requests waiting behind a generation', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const calls = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/show')) return Response.json({details:{}});
    const body = JSON.parse(options.body);
    calls.push(body);
    started.resolve();
    await release.promise;
    return Response.json({message:{content:'ok'}});
  };
  const request = {agent:'ollama', project:'/tmp', prompt:'x'.repeat(30000)};
  const first = runAgent(request);
  await Promise.race([started.promise, first]);
  const controller = new AbortController();
  const second = runAgent({...request, signal:controller.signal});
  const third = runAgent(request);
  await new Promise(resolve => setTimeout(resolve, 50));
  controller.abort();
  release.resolve();
  await assert.rejects(second, /cancelled/);
  assert.deepEqual(await Promise.all([first, third]), ['ok','ok']);
  assert.equal(calls.length, 2);
  for (const body of calls) {
    assert.equal(body.keep_alive, '15s');
    assert.equal(body.options.num_ctx, 8192);
    assert.equal(body.think, false);
    assert.equal(body.truncate, false);
    assert.equal(body.shift, false);
  }
});

test('macOS memory guard refuses a pressured start and aborts on a later warning', { timeout: 1000 }, async t => {
  const controller = new AbortController();
  await assert.rejects(startPressureGuard(controller, async () => 2), /memory pressure/);
  let pressure = 1;
  const monitor = await startPressureGuard(controller, async () => pressure, 5);
  t.after(() => clearInterval(monitor));
  assert.equal(controller.signal.aborted, false);
  pressure = 2;
  await new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }));
  assert.match(controller.signal.reason, /memory pressure/);
});

test('one brief memory warning does not cut an answer off, a lasting or critical one does', { timeout: 2000 }, async t => {
  const watch = async (levels) => { const c = new AbortController(); let i = 0; const m = await startPressureGuard(c, async () => levels[Math.min(i++, levels.length - 1)], 5); t.after(() => clearInterval(m)); await new Promise(r => setTimeout(r, 120)); clearInterval(m); return c.signal.aborted; };
  assert.equal(await watch([1, 1, 2, 1, 2, 1]), false);
  assert.equal(await watch([1, 1, 2, 2, 1]), true);
  assert.equal(await watch([1, 1, 4, 1]), true);
  await assert.rejects(startPressureGuard(new AbortController(), async () => 2), /memory pressure/);
});

test('Ollama streams text and refuses an incomplete response',async t=>{
  const original = globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  let done = false;
  globalThis.fetch = async url => url.endsWith('/show') ? Response.json({details:{}}) :
    new Response('{"message":{"content":"code"}}\n'+JSON.stringify({message:{content:'!'},done}));
  const parts=[];
  const request={agent:'ollama',project:'/tmp',prompt:'try',onText:text=>parts.push(text)};
  await assert.rejects(runAgent(request),/incomplete/);
  done=true;
  assert.equal(await runAgent(request),'code!');
  assert.deepEqual(parts,['code','!','code','!']);
});

test('Claude login isolates API overrides to the selected child', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'claude-login-'));
  const keys = ['ANTHROPIC_BASE_URL','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN'];
  const before = {...process.env};
  try {
    await writeFile(join(dir,'claude'), `#!/bin/sh
read line
if [ -n "$ANTHROPIC_BASE_URL$ANTHROPIC_API_KEY$ANTHROPIC_AUTH_TOKEN" ]; then
  echo '{"result":"custom"}'
else
  echo '{"result":"login"}'
fi
`, {mode:0o755});
    process.env.PATH = dir + ':' + before.PATH;
    for (const key of keys) process.env[key] = 'fixture';
    const args = {agent:'claude',project:dir,prompt:'test'};
    assert.equal(await runAgent({...args,claudeLogin:true}), 'login');
    assert.equal(await runAgent(args), 'custom');
    for (const key of keys) assert.equal(process.env[key],'fixture');
  } finally {
    for (const key of [...keys,'PATH']) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    await rm(dir,{recursive:true,force:true});
  }
});

import { effortsFromHelp } from './runner.js';
test('Claude effort levels follow the installed CLI, so Ultra appears only once the CLI accepts it', () => {
  const today = '  --effort <level>                      Effort level for the current session\n                                        (low, medium, high, xhigh, max)\n  --environment <id>';
  assert.deepEqual(effortsFromHelp(today), ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(effortsFromHelp('--effort <level>  Effort (low, medium, high, xhigh, max, ultra)'), ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.deepEqual(effortsFromHelp('no such option'), ['low', 'medium', 'high', 'xhigh', 'max']);
});

import { claudeProgress, codexProgress } from './runner.js';
test('thinking and steps are passed on from Claude and Codex events', () => {
  const got = [], onStep = s => got.push(s);
  // Real event shapes seen from Claude Code 2.1.332 on 2026-12-21. Its task summary repeats the tool step, so it is left out.
  claudeProgress({ type: 'system', subtype: 'task_summary', detail: 'Reading math.js' }, onStep);
  claudeProgress({ type: 'system', subtype: 'task_summary', detail: null }, onStep);
  claudeProgress({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/tmp/demo/src/math.js' } }, { type: 'text', text: 'x' }] } }, onStep);
  claudeProgress({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Check the export.' } } }, onStep);
  claudeProgress({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'answer' } } }, onStep);
  // Codex exec --json item events (documented shapes; Codex was out of usage when this was written).
  codexProgress({ type: 'item.started', item: { type: 'command_execution', command: 'cat math.js' } }, onStep);
  codexProgress({ type: 'item.completed', item: { type: 'reasoning', text: 'Looking at exports' } }, onStep);
  codexProgress({ type: 'item.completed', item: { type: 'error', message: 'clamping SessionEnd hook timeout' } }, onStep);
  assert.deepEqual(got, [
    { kind: 'step', text: 'Read src/math.js' }, { kind: 'thinking', text: 'Check the export.' },
    { kind: 'step', text: 'Run: cat math.js' }, { kind: 'thinking', text: 'Looking at exports\n' }]);
});

test('Codex models come from the list the Codex CLI writes, or else from the desktop app', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-list-'));
  const cli = join(dir, 'models_cache.json'), desktop = join(dir, 'models_cache.codex_work_desktop.json');
  const list = (...slugs) => JSON.stringify({ models: slugs.map(slug => ({ slug, visibility: 'list', display_name: slug.toUpperCase(), supported_reasoning_levels: [{ effort: 'low' }] })) });
  const ids = async () => (await codexModels(dir)).map(m => m.id);
  try {
    assert.deepEqual(await ids(), [], 'Codex is not set up');
    await writeFile(desktop, list('from-desktop'));
    assert.deepEqual(await ids(), ['from-desktop']);
    await writeFile(cli, list('from-cli'));
    assert.deepEqual(await codexModels(dir), [{ id: 'from-cli', name: 'FROM-CLI', efforts: ['low'] }]);
    for (const bad of ['not json', '{}', 'null', list()]) { await writeFile(cli, bad); assert.deepEqual(await ids(), ['from-desktop'], bad); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('every Claude model can be picked, whatever plan you have', async () => {
  const { claude } = await cloudModels();
  assert.ok(claude.length > 5); assert.deepEqual(claude.filter(m => m.off), []);
  assert.match(claude.find(m => m.id === 'claude-fable-5-2').note, /may need/i);
});

test('an AI tool that cannot run on this computer does not break the rest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'broken-tool-')), old = process.env.PATH;
  try {
    // The start of a program made for another kind of processor.
    await writeFile(join(dir, 'claude'), Buffer.concat([Buffer.from('cffaedfe63000000', 'hex'), Buffer.alloc(4096)]), { mode: 0o755 });
    process.env.PATH = dir;
    const { cloudModels } = await import('./runner.js?broken-tool');
    const { claude } = await cloudModels();
    assert.deepEqual(claude[0].efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  } finally { process.env.PATH = old; await rm(dir, { recursive: true, force: true }); }
});
