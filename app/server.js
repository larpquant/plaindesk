import { organize } from './tidy.js';
import { providerService, keychain, serviceNote } from './connections.js';
import { modelId } from './service.js';
import { engines } from './engines.js';
import { installedACP, hermesReady, openClawReady } from './acp.js';
import { otherAgents, isOther } from './public/agents.js';
import { remoteService } from './sharing.js';
import { messenger } from './messengers.js';
const bots = new Map(['telegram','slack','discord'].map(name=>['/api/'+name,messenger(name)]));
const remote = remoteService();
// A copy with its own data folder has its own Keychain entry, so trying one never replaces your real key.
const dataFolder = () => process.env.PLAINDESK_DATA || join(homedir(), '.plaindesk');
const compatible = providerService(keychain(process.env.PLAINDESK_DATA ? 'compatible-copy' : 'compatible'), fetch, serviceNote(join(dataFolder(), 'service.json')));
import { documentAction } from './documents.js';
import { folderRegistry } from './folders.js';
import { repositoryContext } from './repository.js';
import { realpathSync, statSync } from 'node:fs';
import { createQueue, IMAGE_NAME } from './queue.js';
import { runAgent, localName, localModels, canUseTools, cloudModels, geminiSignedIn, geminiDefault } from './runner.js';
import http from 'node:http';
import { readFile, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { sessions } from './sessions.js';
import { listSources } from './picker.js';
import { localUsage } from './usage.js';
import { searchSessions } from './search.js';
import { runSession, trackChildren } from './agent.js';
import { gitStatus, fileDiff, commitFiles, keepHistories } from './work.js';
import { sessionFiles } from './sessions.js';
import { listSkills } from './skills.js';
import { saveChat } from './export-chat.js';
import { startFolders, toolFolders } from './starter.js';
import { createFiles } from './files.js';
import { createPreviews, readResult } from './preview.js';
import { mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const exec = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), 'public');
const files = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'], '/icons.svg': ['icons.svg', 'image/svg+xml'], '/chevron.svg': ['chevron.svg', 'image/svg+xml'] };
files['/chat.js'] = ['chat.js', 'text/javascript; charset=utf-8'];
files['/assistants.js'] = ['assistants.js', 'text/javascript; charset=utf-8'];
for (const file of ['documents.js', 'table.js', 'calendar.js', 'connections.js', 'agents.js']) files['/' + file] = [file, 'text/javascript; charset=utf-8'];
files['/schedules.js'] = ['schedules.js', 'text/javascript; charset=utf-8'];
files['/projects.js'] = ['projects.js', 'text/javascript; charset=utf-8'];
files['/theme.css'] = ['theme.css', 'text/css; charset=utf-8'];
for (const file of ['palette.js','hub.js','git.js','appearance.js','model-choice.js', 'job-choice.js','suggestions.js','window-drag.js']) files['/'+file] = [file, 'text/javascript; charset=utf-8'];
for (const file of ['format.js','highlight.js','math.js','diagram.js','drafts.js','setup.js','settings.js','preview.js','files.js']) files['/'+file] = [file, 'text/javascript; charset=utf-8'];
for (const file of ['simple.css','interface.css','chat.css','pages.css']) files['/'+file] = [file, 'text/css; charset=utf-8'];
files['/mac.css'] = ['mac.css', 'text/css; charset=utf-8'];
files['/diff.js'] = ['diff.js', 'text/javascript; charset=utf-8'];
files['/workspace.js'] = ['workspace.js', 'text/javascript; charset=utf-8'];
files['/usage.js'] = ['usage.js', 'text/javascript; charset=utf-8'];
files['/workspace.css'] = ['workspace.css', 'text/css; charset=utf-8'];
// Everything that sends a message, and so names an AI to answer it.
const CHAT_SENDS = ['chat','chatQueue','chatRetry','chatEdit'];
const ids = ['codex', 'claude', 'gemini', 'ollama'];

async function installed(id) {
  for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    try { await access(join(dir, id), constants.X_OK); return true; } catch { /* try next directory */ }
  }
  return false;
}
async function status() {
  let names = [];
  try { names = (await exec('ps', ['-A', '-o', 'comm='], { maxBuffer: 4 * 1024 * 1024 })).stdout.split('\n').map(s => s.trim().split('/').pop()); } catch { /* process list unavailable */ }
  return { agents: await Promise.all(ids.map(async id => ({ id, installed: await installed(id), running: names.includes(id) }))), sessions: await sessions(homedir()), updated: Date.now() };
}
// The page asks for the workspace often (every 0.8 s while something runs). Finished tasks carry long logs, step
// outputs and diffs that are only needed when you open one, so the list leaves them out; /api/task gives one in full.
const BUSY = ['running', 'queued', 'waiting', 'review'];
export function lightTasks(tasks) {
  return tasks.map(t => BUSY.includes(t.status) ? t : { ...t, lite: true, logs: undefined, ...(t.proposal ? { proposal: { id: t.proposal.id } } : {}),
    ...(Array.isArray(t.steps) ? { steps: t.steps.map(x => ({ role: x?.role, agent: x?.agent, status: x?.status, ...(x?.fallback ? { fallback: true } : {}) })) } : {}) });
}
async function workspaceSnapshot(queue) {
  const [codex, claude, models, cloud, gemini, ollama] = await Promise.all([installed('codex'), installed('claude'), localModels(), cloudModels(), installed('gemini'), installed('ollama')]);
  const geminiCli = gemini && await geminiSignedIn();
  const snap = queue.snapshot(), others = process.platform === 'darwin' ? installedACP() : new Map(); // they need the lock of macOS
  // OpenCode with a model of this Mac is free and private; its free online models have a daily limit.
  if (others.has('opencode')) cloud.opencode = [...(models.length ? [{ id: 'this-mac', name: 'OpenCode on this Mac', note: 'Free and private, with your Ollama model. Can be slow.', efforts: [] }] : []), { id: 'free-online', name: 'OpenCode free online', note: 'Free, with a daily limit. Messages go to OpenCode.', efforts: [] }];
  // The others: with a model of this Mac, or the way you set them up yourself.
  for (const [id, name, ready, note] of [['hermes', 'Hermes', hermesReady, 'Uses the model you chose in Hermes. That can cost money.'], ['openclaw', 'OpenClaw', openClawReady, 'Through its own background service, with the permissions and model you chose there. That can cost money.']])
    if (others.has(id)) cloud[id] = [...(models.length ? [{ id: 'this-mac', name: name + ' on this Mac', note: 'Free and private, with your Ollama model. Slow.', efforts: [] }] : []), ...(ready() ? [{ id: 'own-setup', name: name + ' with your setup', note, efforts: [] }] : [])];
  // The service you added with your own key, one entry for each model you listed.
  const own = compatible.info();
  if (own) cloud.service = own.models.map(name => ({ id: modelId(name), name, note: own.base.replace(/^https?:\/\//, '').split('/')[0] + (/^https?:\/\/(?:localhost|127\.|\[::1\])/.test(own.base) ? '. Runs on this Mac.' : '. Can cost money.'), efforts: [] }));
  return {
    agentModels: models.filter(canUseTools),
    ...snap, ...(Array.isArray(snap.tasks) ? { tasks: lightTasks(snap.tasks) } : {}),
    folderLabels:queue.registry?.labels, canPickFolder:!!queue.registry,
    projectAgents: ['ollama', 'claude', 'codex'],
    installed: { codex, claude, gemini, ollama },
    providers: {codex, claude, ollama: models.length > 0, gemini: Boolean(process.env.GEMINI_API_KEY) || geminiCli, freebuff:true, service: Boolean(own), ...Object.fromEntries(otherAgents.map(a => [a.id, others.has(a.id)]))},
    models,
    cloud,
    model: models.includes(localName()) ? localName() : (models[0] || localName()),
    geminiModel: geminiDefault(), geminiKey: Boolean(process.env.GEMINI_API_KEY)
  };
}
async function workspace(req, res, queue, host) {
  const send = (code, body) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (!queue) return send(503, {error:'Workspace unavailable'});
  if (req.headers['x-plaindesk'] !== '1') return send(403, {});
  if (req.method === 'GET') return send(200, await workspaceSnapshot(queue));
  if (req.method !== 'POST') return send(405, {});
  if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') return send(403, {});
  try {
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > (req.url === '/api/documents' ? 11200000 : req.url === '/api/compatible' ? 5700000 : 128000)) return send(413, {error:'Request too large'});
      chunks.push(chunk);
    }
    const action = JSON.parse(Buffer.concat(chunks).toString());
    if (bots.has(req.url)) return send(200, await bots.get(req.url)(action));
    if (req.url === '/api/remote') return send(200, await remote(action));
    if (req.url === '/api/compatible') return send(200, await compatible(action));
    if (req.url === '/api/documents' && action.type === 'organize') return send(200, organize(queue.snapshot().projects, action));
    if (req.url === '/api/documents') return send(200, documentAction(process.env.PLAINDESK_DOWNLOADS || join(homedir(), 'Downloads'), action));
    if (req.url === '/api/schedules') {
      if (action.type !== 'schedule' || !queue.schedule) return send(400, { error: 'Schedules unavailable.' });
      if (action.op === 'save' && (!action.provider || action.provider === 'ollama') && !(await localModels()).includes(action.model)) return send(400, { error: 'Choose an available local model.' });
      if (action.op === 'save' && action.provider === 'service' && !compatible.nameOf(action.model)) return send(400, { error: 'Choose a model of your service.' });
      if (action.op === 'save' && ['claude','codex'].includes(action.provider) && !await installed(action.provider))
        return send(400, { error: 'Install the selected AI first.' });
      const jobs = queue.schedule(action), settings = queue.scheduleSettings?.();
      return send(200, { jobs, ...(settings ? { settings } : {}) });
    }
    if (action.type === 'pickFolder' && queue.registry) {
      const picked = await queue.registry.pick();
      if (picked) queue.addProject(picked);
      return send(200, {...await workspaceSnapshot(queue), picked});
    }
    if (action.type === 'searchSessions') {
      if (typeof action.query !== 'string' || action.query.length > 200) return send(400, {error:'Invalid search.'});
      return send(200, {results: await searchSessions(homedir(), action.query)});
    }
    if (action.type === 'continueSession') {
      // Find the past session, the folder it ran in and the tool's own id for it.
      const found = (await sessionFiles(homedir())).find(f => f.id === action.id);
      if (!found || !['claude', 'codex'].includes(found.agent)) return send(400, {error:'Only Claude Code and Codex sessions can be continued here.'});
      let cwd = null, toolId = null;
      try {
        const head = readFileSync(found.path, 'utf8').slice(0, 2000000);
        for (const line of head.split('\n')) {
          let o; try { o = JSON.parse(line); } catch { continue; }
          const p = o.payload || o;
          if (!cwd && typeof p.cwd === 'string') cwd = p.cwd.replace(/\/$/, '');
          if (!toolId && found.agent === 'claude' && typeof o.sessionId === 'string') toolId = o.sessionId;
          if (!toolId && found.agent === 'codex' && o.type === 'session_meta' && typeof p.id === 'string') toolId = p.id;
          if (cwd && toolId) break;
        }
      } catch { /* unreadable */ }
      toolId ||= /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(found.path)?.[1];
      if (!cwd || !toolId) return send(400, {error:'Could not read this session.'});
      try { cwd = realpathSync(cwd); } catch { return send(400, {error:'The folder this session ran in (' + cwd + ') no longer exists.'}); }
      const result = queue.dispatch({ type: 'continueSession', agent: found.agent, sessionId: toolId, project: cwd, title: typeof action.title === 'string' ? action.title : '' });
      return send(200, {...await workspaceSnapshot(queue), chatId: result.chatId});
    }
    if (['gitStatus', 'gitDiff', 'gitCommit'].includes(action.type)) {
      // The Git panel. Only folders Plaindesk knows; never pushes.
      if (!queue.snapshot().projects.includes(action.project)) return send(400, {error:'Choose a project folder.'});
      if (action.type === 'gitStatus') return send(200, gitStatus(action.project));
      if (action.type === 'gitDiff') return send(200, {diff: fileDiff(action.project, action.path)});
      const near = p => (p + '/').startsWith(action.project + '/') || (action.project + '/').startsWith(p + '/'), now = queue.snapshot();
      if (now.chats.some(c => c.status === 'running' && c.mode === 'agent' && near(c.project)) || now.tasks.some(t => t.status === 'running' && t.write && near(t.project)))
        return send(400, {error:'An agent or task is working in this folder. Wait for it to finish.'});
      return send(200, {...commitFiles(action.project, action.paths, action.message), status: gitStatus(action.project)});
    }
    if (action.type === 'checkClaude') {
      const {providers, cloud} = await workspaceSnapshot(queue);
      if (!providers.claude) return send(400, {error:'Claude Code is not installed on this Mac.'});
      const small = cloud.claude?.find(m => /haiku/.test(m.id) && !m.off && m.efforts?.includes('low'));
      const error = await queue.checkClaude(small?.id);
      return send(error ? 502 : 200, error ? {error} : {usage: queue.usage()});
    }
    if (action.type === 'previewRepository') {
      const {project,prompt,targets=[]} = action;
      if (!queue.snapshot().projects.includes(project) || typeof prompt !== 'string' || prompt.length>8000 ||
          !Array.isArray(targets) || targets.length>4 || targets.some(t=>typeof t!=='string'||t.length>240)) return send(400,{error:'Invalid repository search.'});
      const controller = new AbortController();
      res.once('close',()=>controller.abort());
      return send(200,await repositoryContext(project,prompt,targets,controller.signal));
    }
    const requests = action.type === 'chatPair' ? action.sends : [action];
    if (action.type === 'chatPair' && (!Array.isArray(requests) || requests.length !== 2 || requests.some(x => x?.type !== 'chat'))) return send(400, {error:'Expected two chat requests.'});
    const hasChoice = request => [...CHAT_SENDS,'plan','run'].includes(request.type) && (request.cloudModel !== undefined || request.effort !== undefined);
    const catalog = [...CHAT_SENDS,'plan'].includes(requests[0].type) || hasChoice(action) ? await workspaceSnapshot(queue) : null;
    if (action.type === 'plan' && Array.isArray(action.workers ?? []) &&
        [action.agent ?? 'ollama', ...(action.workers ?? [])].some(id => catalog.providers[id] !== true))
      return send(400, {error:'A project agent is unavailable. Check your team and try again.'});
    for (const request of requests) {
      if ((CHAT_SENDS.includes(request.type) || hasChoice(request)) && (['claude', 'codex', 'gemini', 'service'].includes(request.agent) || isOther(request.agent)) && !catalog.providers[request.agent]) return send(400, {error: request.agent === 'service' ? 'Your service is not connected. Add it in Settings → More connections.' : (request.agent === 'gemini' ? 'Gemini is not connected. Open AI tools in Settings to add it, then try again.' : 'That assistant is not installed on this Mac.')});
      if (CHAT_SENDS.includes(request.type) && isOther(request.agent) && catalog.cloud[request.agent]?.length === 0) return send(400, {error:'This agent has no model to think with. Open Ollama, or set the agent up in Terminal first.'});
      if (request.model !== undefined && (typeof request.model !== 'string' || !(catalog?.models ?? await localModels()).includes(request.model))) return send(400, {error:'Local model unavailable or remote'});
      if (CHAT_SENDS.includes(request.type) && request.agent === 'service' && request.cloudModel === undefined) return send(400, {error:'Choose a model of your service.'});
      if (request.mode === 'agent' && (request.agent ?? 'ollama') === 'ollama' && request.model !== undefined && !canUseTools(request.model)) return send(400, {error:'This local model cannot use tools, so it cannot work in Agent mode. Pick another one, for example qwen3.5.'});
      if (hasChoice(request)) {
        const offered = catalog.cloud[request.agent]?.find(m => m.id === request.cloudModel);
        const ultracode = request.effort === 'ultracode' && offered?.ultracode && request.mode === 'agent' && CHAT_SENDS.includes(request.type);
        if (!offered || offered.off || (request.effort !== undefined && !ultracode && !offered.efforts.includes(request.effort))) return send(400, {error:'Choose a model and effort this assistant offers.'});
      }
      // The helper model must be one this Mac offers too.
      const h = CHAT_SENDS.includes(request.type) ? request.helper : undefined;
      if (h !== undefined && h !== null) {
        const offered = h?.agent !== 'ollama' && catalog.cloud[h?.agent]?.find(m => m.id === h.cloudModel);
        if (!h || typeof h !== 'object' || !catalog.providers[h.agent] || (h.agent === 'ollama' ? !catalog.models.includes(h.model)
            : (h.cloudModel !== undefined && (!offered || offered.off)) || (h.effort !== undefined && !offered?.efforts?.includes(h.effort))))
          return send(400, {error:'Choose a helper model this Mac offers.'});
      }
    }
    const result = queue.dispatch(action);
    const body = await workspaceSnapshot(queue);
    if (result?.chatId) body.chatId = result.chatId;
    send(200, body);
  } catch (err) {
    send(400, {error:err.code || err instanceof SyntaxError ? 'Could not apply change' : err.message});
  }
}
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const EXT = Object.fromEntries(Object.entries(IMAGE_TYPES).filter(([e]) => e !== 'jpeg').map(([e, t]) => [t, e]));
// Pictures for chat: up to 10 MB each, saved privately in the Plaindesk data folder (never in workspace.json).
async function upload(req, res, queue, host) {
  const send = (code, body) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (!queue?.uploads || req.method !== 'POST' || req.headers['x-plaindesk'] !== '1' || req.headers.origin !== 'http://' + host) return send(403, {});
  const ext = EXT[String(req.headers['content-type'] || '').split(';')[0]];
  if (!ext) return send(400, {error:'Add a PNG, JPEG, GIF or WebP picture.'});
  const chunks = []; let length = 0;
  for await (const chunk of req) { length += chunk.length; if (length > 10 * 1024 * 1024) return send(413, {error:'Pictures can be up to 10 MB.'}); chunks.push(chunk); }
  const bytes = Buffer.concat(chunks);
  const magic = { png: [0x89, 0x50], jpg: [0xff, 0xd8], gif: [0x47, 0x49], webp: [0x52, 0x49] }[ext];
  if (bytes.length < 12 || bytes[0] !== magic[0] || bytes[1] !== magic[1]) return send(400, {error:'That file is not a picture.'});
  mkdirSync(queue.uploads, { recursive: true, mode: 0o700 });
  const name = randomUUID() + '.' + ext;
  writeFileSync(join(queue.uploads, name), bytes, { mode: 0o600 });
  return send(200, {name});
}
export function createServer(queue) {
  const previews = createPreviews();
  const folderFiles = queue && createFiles({ projects: () => queue.snapshot().projects, busy: project => queue.busyIn(project) });
  return http.createServer((req, res) => handle(req, res).catch(err => {
    // One broken request (an upload that was cut off, a full disk) must never stop the server and the agents it runs.
    if (err?.code !== 'ECONNRESET') console.error('Request failed:', req.method, String(req.url).split('?')[0], err?.code || err?.message);
    if (res.headersSent || res.destroyed) res.destroy();
    else res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Something went wrong' + (err?.code ? ' (' + err.code + ')' : '') + '. Try again.' }));
  })).on('close', () => { previews.close(); for (const bot of bots.values()) bot({op:'shutdown'}); remote({op:'disable'}); });
  async function handle(req, res) {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-src http://127.0.0.1:*; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const host = req.headers.host || '';
    const validHost = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host);
    const origin = req.headers.origin;
    if (!validHost || (origin && origin !== `http://${host}`) || (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))) { res.writeHead(403).end(); return; }
    if (req.url === '/api/workspace' || ((bots.has(req.url) || ['/api/documents', '/api/schedules', '/api/compatible', '/api/remote'].includes(req.url)) && req.method === 'POST')) return workspace(req, res, queue, host);
    if (req.url === '/api/upload') return upload(req, res, queue, host);
    if ((req.url || '').startsWith('/api/upload?')) {
      // A picture added to a chat, shown back in the chat.
      const name = new URL(req.url, 'http://localhost').searchParams.get('name') || '';
      if (!queue?.uploads || !IMAGE_NAME.test(name)) { res.writeHead(404).end(); return; }
      try { const body = await readFile(join(queue.uploads, name)); res.writeHead(200, { 'Content-Type': IMAGE_TYPES[name.split('.').pop()] }).end(body); } catch { res.writeHead(404).end(); }
      return;
    }
    if (req.url === '/api/files' && req.method === 'POST') {
      const send = (code, body) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
      if (req.headers['x-plaindesk'] !== '1' || !folderFiles || origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') return send(403, {});
      const chunks = []; let length = 0;
      for await (const chunk of req) { length += chunk.length; if (length > 1000000) return send(413, { error: 'This text is too large.' }); chunks.push(chunk); }
      try { return send(200, folderFiles(JSON.parse(Buffer.concat(chunks).toString()))); }
      catch (err) { return send(400, { error: err.code || err instanceof SyntaxError ? 'That did not work' + (err.code ? ' (' + err.code + ')' : '') + '.' : err.message, ...(err.conflict ? { conflict: true } : {}) }); }
    }
    if (req.url === '/api/export-chat' && req.method === 'POST') {
      // Save a chat as a Markdown file in Downloads and show it in Finder.
      if (req.headers['x-plaindesk'] !== '1' || !queue) { res.writeHead(403).end(); return; }
      const send = (code, body) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
      let id;
      try { let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 4096) throw Error(); } id = JSON.parse(raw).id; } catch { return send(400, { error: 'Bad request.' }); }
      const chats = queue.snapshot().chats, c = chats.find(x => x.id === id);
      if (!c) return send(404, { error: 'This conversation no longer exists.' });
      const sides = c.pair ? chats.filter(x => x.pair === c.pair).sort((a, b) => a.created - b.created) : [c];
      try {
        const path = saveChat(process.env.PLAINDESK_DOWNLOADS || join(homedir(), 'Downloads'), sides);
        if (process.env.PLAINDESK_DOWNLOADS === undefined) execFile('open', ['-R', path], () => {});
        return send(200, { path });
      } catch (err) { return send(500, { error: 'Could not save the file: ' + (err?.code || err?.message) }); }
    }
    if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }).end(); return; }
    const path = (req.url || '').split('?')[0];
    if (path === '/api/alerts') {
      // What the menu bar app needs for its notifications, without the whole workspace.
      if (req.headers['x-plaindesk'] !== '1' || !queue?.alerts) { res.writeHead(403).end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(queue.alerts()));
      return;
    }
    if (path === '/api/sources') {
      if (req.headers['x-plaindesk'] !== '1') { res.writeHead(403).end(); return; }
      if (!queue) { res.writeHead(503).end(); return; }
      const project = new URL(req.url, 'http://localhost').searchParams.get('project');
      if (!queue.snapshot().projects.includes(project)) { res.writeHead(403).end(); return; }
      try {
        const result = await listSources(project);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(result));
      } catch { res.writeHead(500).end(); }
      return;
    }
    if (path === '/api/result') {
      if (req.headers['x-plaindesk'] !== '1' || !queue) { res.writeHead(403).end(); return; }
      const params = new URL(req.url, 'http://localhost').searchParams;
      const info = params.get('info') === '1';
      const result = await readResult(queue.snapshot(), params.get('chat'), params.get('file'), info);
      if (!result) { res.writeHead(404).end(); return; }
      res.setHeader('X-File-Version', result.version);
      if (info) return res.writeHead(204).end();
      res.writeHead(200, { 'Content-Type': result.type }).end(result.bytes);
      return;
    }
    if (path === '/api/preview') {
      // Where the pages of a folder can be seen, and a mark that changes when they do.
      if (req.headers['x-plaindesk'] !== '1' || !queue) { res.writeHead(403).end(); return; }
      const project = new URL(req.url, 'http://localhost').searchParams.get('project');
      if (!queue.snapshot().projects.includes(project)) { res.writeHead(403).end(); return; }
      const body = JSON.stringify(await previews.open(project));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(body);
      return;
    }
    if (path === '/api/task') {
      // One task in full (logs, steps and changes), for its details window.
      if (req.headers['x-plaindesk'] !== '1' || !queue) { res.writeHead(403).end(); return; }
      const id = new URL(req.url, 'http://localhost').searchParams.get('id');
      const task = queue.snapshot().tasks.find(t => t.id === id);
      if (!task) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(task));
      return;
    }
    if (path === '/api/skills') {
      // Skills for the "/" menu in chat: shared ones plus the chosen folder's own.
      if (req.headers['x-plaindesk'] !== '1' || !queue) { res.writeHead(403).end(); return; }
      const project = new URL(req.url, 'http://localhost').searchParams.get('project');
      const list = listSkills(homedir(), queue.snapshot().projects?.includes(project) ? project : null).map(({ name, description, from }) => ({ name, description, from }));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(list));
      return;
    }
    if (path === '/api/usage') {
      if (req.headers['x-plaindesk'] !== '1') { res.writeHead(403).end(); return; }
      try {
        const body = JSON.stringify({ now: Date.now(), local: await localUsage(homedir(), Date.now(), new Set(queue?.sessionIds?.() ?? [])), own: queue?.usage?.() ?? null });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(body);
      } catch { res.writeHead(500).end(); }
      return;
    }
    if (path === '/api/status') {
      if (req.headers['x-plaindesk'] !== '1') { res.writeHead(403).end(); return; }
      try { const body = JSON.stringify(await status()); res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(body); } catch { res.writeHead(500).end(); }
      return;
    }
    const file = files[path];
    if (!file || !Object.hasOwn(files, path)) { res.writeHead(404).end(); return; }
    try { const body = await readFile(join(root, file[0])); res.writeHead(200, { 'Content-Type': file[1] }).end(body); } catch { res.writeHead(404).end(); }
  }
}
export function workspaceBridge(current, registry, data) {
  return {
    registry, addProject: path => current().addProject(path),
    snapshot: () => current().snapshot(),
    dispatch: action => current().dispatch(action),
    schedule: action => current().schedule(action), scheduleSettings: () => current().scheduleSettings?.(), busyIn: project => current().busyIn(project),
    usage: () => current().usage(), alerts: () => current().alerts(), checkClaude: model => current().checkClaude(model),
    sessionIds: () => current().sessionIds(), uploads: join(data, 'uploads')
  };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // A Gemini key saved in the macOS Keychain (service "plaindesk-gemini") is used when none is set in the environment.
  if (!process.env.GEMINI_API_KEY && process.platform === 'darwin') {
    try {
      const key = execFileSync('security', ['find-generic-password', '-s', 'plaindesk-gemini', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
      if (key) process.env.GEMINI_API_KEY = key;
    } catch { /* no saved key */ }
  }
  process.env.PATH = toolFolders(process.env.PATH, homedir(), process.execPath);
  const port = process.env.PORT === undefined ? 4280 : Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PORT');
  // PLAINDESK_DATA moves the saved state (chats, tasks, rules) elsewhere, for example to try a test copy.
  const data = dataFolder();
  const paths = process.env.PLAINDESK_PROJECTS ? process.env.PLAINDESK_PROJECTS.split(delimiter) : [...startFolders({ home: homedir(), data, app: realpathSync(join(dirname(root), '..')) }), ...process.argv.slice(2)];
  const projects = [...new Set(paths.filter(Boolean).map(p => {
    const dir = realpathSync(p);
    if (!statSync(dir).isDirectory()) throw new Error('Expected a project directory');
    return dir;
  }))];
  if (!projects.length) throw new Error('Provide at least one project');
  const registry = !process.env.PLAINDESK_PROJECTS && process.platform === 'darwin'
    ? folderRegistry(join(data, 'projects.json')) : null;
  if (registry) projects.push(...Object.keys(registry.labels));
  let queue;
  const server = createServer(workspaceBridge(() => queue, registry, data));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    queue?.close();
    server.close();
  });
  server.listen(port, '127.0.0.1', () => {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    trackChildren(join(data, 'running.json'));
    // Undo also works in folders that do not use git.
    keepHistories(join(data, 'history'));
    // A service saved before Plaindesk kept this note: read it once.
    if (process.platform === 'darwin' && !process.env.PLAINDESK_DATA && !compatible.info()) compatible({ op: 'status' }).catch(() => {});
    queue = createQueue({ projects, file: join(data, 'workspace.json'), ...engines({ runAgent, runSession, service: compatible }), nameOf: compatible.nameOf });
    queue.beginSchedules();
    console.log(`Plaindesk listening on http://127.0.0.1:${server.address().port}`);
  });
}
