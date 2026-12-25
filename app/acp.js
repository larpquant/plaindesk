// Other installed agents (OpenCode, Hermes, OpenClaw and more), over the Agent Client Protocol.
// They run under the macOS sandbox: they can read and go online, and only write in a folder of their own. The folder
// you chose stays as it is, commands are not started, and your keys, sign-ins of other tools and saved chats stay out of reach.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { accessSync, constants, existsSync, mkdirSync, openSync, readSync, readdirSync, closeSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';

// program, how to start it, and the folders in your home folder it keeps its own settings and sessions in
const clients = {
  hermes: [['hermes', ['acp']], ['.hermes'], true],
  openclaw: [['openclaw', ['acp']], ['.openclaw']],
  opencode: [['opencode', ['acp', '--print-logs', '--log-level', 'ERROR']], []],
  goose: [['goose', ['acp']], ['.config/goose', '.local/share/goose', '.local/state/goose']],
  qwen: [['qwen', ['--acp']], ['.qwen']],
  kimi: [['kimi', ['acp']], ['.kimi']],
  copilot: [['copilot', ['--acp', '--stdio']], ['.copilot']],
  droid: [['droid', ['exec', '--output-format', 'acp']], ['.factory']],
  auggie: [['auggie', ['--acp']], ['.augment']],
  vibe: [['vibe-acp', []], ['.vibe']]
};
// Hermes reads and searches files through these. The lock still stops them from changing anything outside its own folder.
export const READING = ['/bin/bash', '/bin/sh', '/bin/cat', '/bin/ls', '/usr/bin/head', '/usr/bin/tail', '/usr/bin/sed', '/usr/bin/wc', '/usr/bin/grep', '/usr/bin/find', '/usr/bin/sort', '/usr/bin/stat', '/usr/bin/file'];
const PRIVATE = ['.ssh', '.aws', '.gnupg', '.netrc', '.config/gh', '.claude', '.codex', '.gemini', '.plaindesk', 'Library/Keychains'];

function which(name, path = process.env.PATH) {
  for (const dir of (path || '').split(delimiter).filter(isAbsolute)) {
    try {
      const file = realpathSync(join(dir, name));
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch { /* not here */ }
  }
}
export function installedACP(path = process.env.PATH) {
  const found = new Map();
  for (const [name, [[program, args], home, reads]] of Object.entries(clients)) {
    const file = which(program, path);
    if (file) found.set(name, { file, args, home, ...(reads ? { uses: [...READING, which('rg', path)].filter(Boolean) } : {}) });
  }
  return found;
}

// A script needs the program its first line names, such as node or python.
function runners(file) {
  const list = [file];
  let fd;
  try {
    fd = openSync(file, 'r');
    const head = Buffer.alloc(200), line = head.toString('utf8', 0, readSync(fd, head)).split('\n')[0];
    if (!line.startsWith('#!')) return list;
    const [program, ...rest] = line.slice(2).trim().split(/\s+/);
    list.push(program);
    const next = basename(program) === 'env' ? which(rest.find(a => !a.startsWith('-')) || '') : realpathSync(program);
    if (next) list.push(next);
    // Python from Homebrew or python.org starts a second program inside its own folder.
    const inner = next && join(dirname(next), '..', 'Resources', 'Python.app', 'Contents', 'MacOS', 'Python');
    if (inner && existsSync(inner)) list.push(inner);
  } catch { /* the sandbox then stops it, and it says it could not start */ }
  finally { if (fd !== undefined) closeSync(fd); }
  return [...new Set(list)];
}
const real = path => { try { return realpathSync(path); } catch { return path; } };

export function confine(tool, own, home = homedir()) {
  const q = path => JSON.stringify(path);
  const write = [own, ...tool.home.map(dir => real(join(home, dir)))];
  const run = [...runners(tool.file), ...(tool.uses || [])];
  // Its own folder lies inside a hidden one: it may see that the folders above exist, not what is in them.
  const above = [dirname(own), dirname(dirname(own))];
  return ['(version 1)', '(allow default)', '(deny file-write*)', '(deny appleevent-send)', '(deny process-exec)',
    `(deny file-read* ${PRIVATE.map(p => `(subpath ${q(real(join(home, p)))})`).join(' ')})`,
    `(allow file-read* file-write* ${write.map(p => `(subpath ${q(p)})`).join(' ')})`,
    `(allow file-read-metadata ${above.map(p => `(literal ${q(p)})`).join(' ')})`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/tty"))',
    `(allow process-exec ${run.map(p => `(literal ${q(p)})`).join(' ')} ${write.map(p => `(subpath ${q(p)})`).join(' ')})`].join('\n');
}

// How much text Ollama keeps ready for each agent. More fills the memory of a small Mac.
export const windows = { opencode: 16384, hermes: 16384, openclaw: 16384 };
// Did you set up Hermes yourself (`hermes setup`)? Then it can also be used with the model you chose there.
export const hermesReady = (home = homedir()) => existsSync(join(home, '.hermes', 'config.yaml'));
// The same for OpenClaw (`openclaw onboard`): that one answers through its own background service.
export const openClawReady = (home = homedir()) => existsSync(join(home, '.openclaw', 'openclaw.json'));
// JSON is also valid YAML. No notes about you, no extra questions to the model in the background.
// It asks for a window of 64,000 because of its many tools; the relay below leaves out the ones the lock blocks anyway.
export function hermesSettings(model, url) {
  return JSON.stringify({ model: { default: model, provider: 'custom', base_url: url, context_length: 65536, ollama_num_ctx: 65536 },
    memory: { memory_enabled: false, user_profile_enabled: false, nudge_interval: 0 }, skills: { creation_nudge_interval: 0 } }, null, 2);
}
// OpenClaw gets one tool, reading, and only the model of this Mac.
export function openClawSettings(model, workspace) {
  return JSON.stringify({ agents: { defaults: { model: { primary: 'ollama/' + model }, contextInjection: 'never', ...(workspace ? { workspace } : {}) } }, tools: { allow: ['read'] },
    models: { mode: 'replace', providers: { ollama: { baseUrl: 'http://127.0.0.1:11434', api: 'ollama', apiKey: 'ollama-local',
      models: [{ id: model, name: model, reasoning: false, input: ['text'], contextWindow: windows.openclaw, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } } }, null, 2);
}
// One answer from a program that prints JSON when it is done.
function oneAnswer(child, prompt, signal) {
  return new Promise((resolve, reject) => {
    let out = '';
    const end = (error, answer) => { signal.removeEventListener('abort', stop); if (error) reject(Error(error)); else resolve(answer); };
    const stop = () => end(signal.reason?.name === 'TimeoutError' ? 'It took too long to answer.' : 'Agent run cancelled');
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) return stop();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', part => { if ((out += part).length > 8388608) end('It sent too much.'); });
    child.stderr?.resume();
    child.stdin.on('error', () => { /* it closed early; the end says why */ });
    child.once('error', () => end('It could not start.'));
    child.once('close', () => {
      let data; try { data = JSON.parse(out); } catch { /* no answer */ }
      if (data?.ok && typeof data.final === 'string' && data.final.trim()) return end(null, data.final.slice(0, 64000));
      end(typeof data?.error?.message === 'string' ? 'It answered with an error: ' + data.error.message.slice(0, 200) : 'It could not start or gave no answer. Open it once in Terminal to check that it works.');
    });
    child.stdin.end(prompt);
  });
}
// It can read files but not list them, so it is told what is there. Hidden files are left out.
function filesIn(project) {
  try {
    const names = readdirSync(project, { withFileTypes: true }).filter(f => !f.name.startsWith('.')).slice(0, 100).map(f => f.name + (f.isDirectory() ? '/' : ''));
    return `The folder ${project} has: ${names.join(', ') || 'no files'}. You can read files in it, not change them.\n\n`;
  } catch { return ''; }
}
// Stands between Hermes and Ollama for one answer: only its reading tools go along, so the small window is enough.
// A chat that does not fit gets a clear error, because Ollama would leave out the beginning without telling.
export async function relay(ollama = 'http://127.0.0.1:11434', model = 'plaindesk-chat', project = '/') {
  const secret = randomUUID(), max = 4096, tools = ['read_file', 'search_files'];
  const server = createServer(async (req, res) => {
    const say = (code, message) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message } })); };
    try {
      if (req.method !== 'POST' || req.url !== `/${secret}/v1/chat/completions`) return say(404, 'Not here');
      let text = ''; req.setEncoding('utf8');
      for await (const part of req) if ((text += part).length > 8388608) return say(413, 'Too much');
      const { options, ...body } = JSON.parse(text);
      body.model = model; body.max_tokens = Math.min(body.max_tokens || max, max); body.reasoning_effort = 'none';
      if (body.tools) { body.tools = body.tools.filter(x => tools.includes(x.function?.name)); if (!body.tools.length) delete body.tools; }
      // On a Mac, Hermes finds nothing when it searches ".", its default. So the model has to give the whole path.
      const search = body.tools?.find(x => x.function.name === 'search_files')?.function.parameters;
      if (search?.properties?.path) { search.properties.path = { type: 'string', description: `Full path of the folder or file to search, for example ${project}` }; search.required = [...new Set([...(search.required || []), 'path'])]; }
      const where = `The user is working in the folder ${project}. Files they mention are in there, so use full paths that start with it. You can read and search files. You cannot change files or run commands.`;
      const [first, ...rest] = body.messages || [];
      body.messages = first?.role === 'system' && typeof first.content === 'string' ? [{ ...first, content: first.content + '\n\n' + where }, ...rest] : [{ role: 'system', content: where }, ...(body.messages || [])];
      const out = JSON.stringify(body);
      if (out.length / 3.5 > windows.hermes - max) return say(400, `This model's maximum context length is ${windows.hermes} tokens. The chat is too long.`);
      const stop = new AbortController(); res.on('close', () => stop.abort());
      const answer = await fetch(ollama + '/v1/chat/completions', { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: out, signal: stop.signal });
      res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') || 'application/json' });
      for await (const part of answer.body) res.write(part);
      res.end();
    } catch { if (res.headersSent) res.destroy(); else say(502, 'Ollama did not answer'); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  return { url: `http://127.0.0.1:${server.address().port}/${secret}/v1`, close: () => { server.close(); server.closeAllConnections(); } };
}
// OpenCode gets a small read-only role. With a model of this Mac it needs no account and nothing leaves the Mac.
export function openCodeSettings(model) {
  const local = model && 'ollama/' + model;
  return JSON.stringify({
    default_agent: 'desk',
    agent: { title: { disable: true }, desk: { mode: 'primary', description: 'Read-only chat', prompt: 'Answer the user in plain words. You can read files in the folder. You cannot change files or run commands.',
      tools: { '*': false, read: true, grep: true, glob: true, list: true } } },
    ...(local ? { model: local, small_model: local, provider: { ollama: { npm: '@ai-sdk/openai-compatible', name: 'Ollama', options: { baseURL: 'http://127.0.0.1:11434/v1' }, models: { [model]: { name: model, limit: { context: windows.opencode, output: 4096 } } } } } } : {})
  });
}

// Text only. No client filesystem, terminals, MCP, tool approvals or authentication.
export function acpSession(child, project, prompt, signal, { onText, onStep } = {}) {
  return new Promise((resolve, reject) => {
    let pending = 0, sessionId, answer = '', buffer = '', done = false, received = 0, errors = '';
    const seen = new Set();
    const fail = why => finish(false, why);
    const stop = () => fail(signal.reason?.name === 'TimeoutError' ? 'It took too long to answer.' : 'Agent run cancelled');
    const gone = () => fail('It could not start or stopped early. Open it once in Terminal to check that it works and is signed in.');
    function finish(ok, why) {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', stop);
      if (ok && answer.trim()) resolve({ answer });
      else reject(Error(why || 'It gave no answer. Open it once in Terminal to check that it works and is signed in.'));
    }
    function send(data) { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n'); }
    const call = (method, params) => send({ id: ++pending, method, params });
    function update(u) {
      if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
        answer += u.content.text;
        onText?.(u.content.text);
        if (answer.length > 64000) fail('The answer was too long.');
      } else if (u.sessionUpdate === 'agent_thought_chunk' && u.content?.type === 'text') onStep?.({ kind: 'thinking', text: u.content.text });
      else if (['tool_call', 'tool_call_update'].includes(u.sessionUpdate) && !seen.has(u.toolCallId)) {
        const path = u.locations?.[0]?.path;
        if (u.sessionUpdate === 'tool_call' && !path && u.status === 'pending') return; // the next update says what it is
        seen.add(u.toolCallId);
        onStep?.({ kind: 'step', text: [u.title || 'Use a tool', path].filter(Boolean).join(' ').slice(0, 200) });
      }
    }
    function handle(message) {
      const { id, result, error, method, params } = message;
      if (method === 'session/update') { if (sessionId && params.sessionId === sessionId) update(params.update); }
      else if (method && id !== undefined) {
        if (method === 'session/request_permission') {
          const no = params?.options?.find(o => o.kind === 'reject_once') || params?.options?.find(o => o.kind === 'reject_always');
          send({ id, result: { outcome: no ? { outcome: 'selected', optionId: no.optionId } : { outcome: 'cancelled' } } });
        } else send({ id, error: { code: -32601, message: 'Unavailable' } });
      } else if (!method && id === pending) {
        if (!result) return fail(error?.code === -32000 ? 'It is not signed in yet. Open it in Terminal and sign in first.' : 'It answered with an error' + (typeof error?.message === 'string' ? ': ' + error.message.slice(0, 200) : '.'));
        if (id === 1 && result.protocolVersion === 1) call('session/new', { cwd: project, mcpServers: [] });
        else if (id === 2 && typeof result.sessionId === 'string' && result.sessionId) {
          sessionId = result.sessionId;
          call('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] });
        } else finish(id === 3 && ['end_turn', 'max_tokens'].includes(result.stopReason));
      }
    }
    child.once('error', gone);
    child.once('close', gone);
    child.stdin.on('error', gone);
    signal.addEventListener('abort', stop, { once: true });
    // OpenCode tries again for a long time and only says why in its log.
    child.stderr?.on('data', data => {
      errors = (errors + data).slice(-8000);
      if (/usage limit reached/i.test(errors)) fail('The usage limit of this service is reached. Try again later, or pick another model.');
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data => {
      if ((received += data.length) > 8388608) return fail('It sent too much.');
      buffer += data;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (done || !line.trim().startsWith('{')) continue;
        try { handle(JSON.parse(line)); } catch { fail('It sent something Plaindesk does not understand.'); }
      }
    });
    if (signal.aborted) return stop();
    call('initialize', { protocolVersion: 1, clientCapabilities: {} });
  });
}

const dataFolder = () => join(process.env.PLAINDESK_DATA || join(homedir(), '.plaindesk'), 'agents');
export const TIME = 10 * 60000;
export async function runOther({ agent, project, prompt, signal, onText, onStep, localModel, find = installedACP, launch = spawn, data = dataFolder(), time = TIME }) {
  const tool = find().get(agent);
  if (!tool) throw Error('That agent is not installed on this Mac.');
  mkdirSync(join(data, agent, 'tmp'), { recursive: true, mode: 0o700 });
  const own = realpathSync(join(data, agent));
  const { HOME, PATH, LANG } = process.env;
  const env = { HOME, PATH, LANG, TMPDIR: join(own, 'tmp'),
    // A folder of its own also keeps it apart from an OpenCode you use yourself.
    ...(agent === 'opencode' ? { XDG_DATA_HOME: own, XDG_STATE_HOME: own, XDG_CACHE_HOME: own, OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_CONFIG_CONTENT: openCodeSettings(localModel) } : {}) };
  // Hermes on this Mac has a home of its own, so your own Hermes settings, keys and memories stay out of it.
  const apart = agent === 'hermes' && localModel;
  const line = apart && await relay(undefined, localModel, project);
  if (apart) { env.HERMES_HOME = own; writeFileSync(join(own, 'config.yaml'), hermesSettings(localModel, line.url), { mode: 0o600 }); }
  let child, args = tool.args, run;
  const once = agent === 'openclaw' && localModel;
  if (once) {
    // A fresh folder for each answer: OpenClaw locks its folder, and a stopped answer would leave the lock behind.
    run = join(own, 'run-' + randomUUID()); mkdirSync(run, { mode: 0o700 });
    writeFileSync(join(run, 'config.json'), openClawSettings(localModel, join(run, 'workspace')), { mode: 0o600 });
    Object.assign(env, { TMPDIR: run, OPENCLAW_STATE_DIR: run, OPENCLAW_CONFIG_PATH: join(run, 'config.json') });
    args = ['agent', 'exec', '--message-file', '-', '--config', join(run, 'config.json'), '--cwd', project, '--local-model-lean', '--code-mode', 'direct', '--thinking', 'off', '--json'];
  }
  try {
    child = launch('/usr/bin/sandbox-exec', ['-p', confine({ ...tool, home: apart || once ? [] : tool.home || [] }, own), tool.file, ...args],
      { cwd: project, detached: true, stdio: ['pipe', 'pipe', 'pipe'], shell: false, env });
    const limit = AbortSignal.timeout(time);
    if (once) {
      const answer = await oneAnswer(child, filesIn(project) + prompt, signal ? AbortSignal.any([signal, limit]) : limit);
      onText?.(answer);
      return answer;
    }
    return (await acpSession(child, project, prompt, signal ? AbortSignal.any([signal, limit]) : limit, { onText, onStep })).answer;
  } finally {
    if (line) line.close();
    if (child?.pid) try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    if (run) rmSync(run, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
