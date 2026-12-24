import { readdir, lstat, open } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { createHash } from 'node:crypto';

const cache = new Map();
const LIMIT = 64 * 1024;
async function walk(dir, depth, accept, found) {
  if (depth < 0 || found.length >= 20000) return;
  let entries;
  try { if ((await lstat(dir)).isSymbolicLink()) return; entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) await walk(path, depth - 1, accept, found);
    else if (e.isFile() && accept(path)) {
      try { const stat = await lstat(path); if (stat.isFile()) found.push({ path, stat }); } catch {}
    }
    if (found.length >= 20000) break;
  }
}
async function readEnds(path, size) {
  const f = await open(path, 'r');
  try {
    const n = Math.min(size, LIMIT), first = Buffer.alloc(n);
    await f.read(first, 0, n, 0);
    if (size <= LIMIT) return [first.toString()];
    const last = Buffer.alloc(n); await f.read(last, 0, n, size - n);
    return [first.toString(), last.toString()];
  } finally { await f.close(); }
}
const date = x => { const n = typeof x === 'number' ? x : Date.parse(x); return Number.isFinite(n) ? n : null; };
function metadata(agent, chunks) {
  let project = null, started = null, model = null, tokens = null;
  const apply = o => {
    if (!o || typeof o !== 'object') return;
    const p = o.payload || o;
    if (agent === "claude" && o.type === "assistant") apply(o.message);
    if (typeof p.cwd === 'string') project ||= basename(p.cwd.replace(/\/$/, ''));
    started ||= date(p.timestamp || o.timestamp || o.startTime);
    if (typeof p.model === 'string' && p.model.length < 100) model = p.model;
    const usage = p.info?.total_token_usage || p.usage || o.usage;
    if (usage && typeof usage === 'object') {
      const total = usage.total_tokens ?? (Number.isFinite(usage.input_tokens) && Number.isFinite(usage.output_tokens) ? usage.input_tokens + usage.output_tokens : null);
      if (Number.isFinite(total) && total >= 0) tokens = total;
    }
  };
  for (const chunk of chunks) {
    let whole = null;
    if (agent === 'gemini') { try { whole = JSON.parse(chunk); } catch { /* a .jsonl chat: read it line by line */ } }
    if (whole) { apply(whole); for (const m of whole.messages || []) apply(m); }
    else for (const line of chunk.split('\n')) { try { apply(JSON.parse(line)); } catch {} }
  }
  return { project: project || 'Unknown', started, model, tokens };
}
export const sessionId = (agent, path) => createHash('sha256').update(agent + '\0' + path).digest('hex').slice(0, 24);
// The 200 most recently changed session files of Codex, Claude Code and Gemini on this Mac.
export async function sessionFiles(home) {
  const roots = [
    ['codex', join(home, '.codex', 'sessions'), 5, p => p.endsWith('.jsonl')],
    ['claude', join(home, '.claude', 'projects'), 2, p => p.endsWith('.jsonl') && !p.includes('/subagents/')],
    ['gemini', join(home, '.gemini', 'tmp'), 3, p => /\/chats\/[^/]+\.jsonl?$/.test(p)]
  ];
  const candidates = [];
  for (const [agent, root, depth, accept] of roots) { const files = []; await walk(root, depth, accept, files); candidates.push(...files.map(f => ({ ...f, agent }))); }
  candidates.sort ( (a,b) => b.stat.mtimeMs - a.stat.mtimeMs );
  return candidates.slice(0, 200).map(c => ({ ...c, id: sessionId(c.agent, c.path) }));
}
export async function sessions(home) {
  const result = [];
  for (const { path, stat, agent, id } of await sessionFiles(home)) {
    const key = `${path}:${stat.size}:${stat.mtimeMs}`;
    let info = cache.get(key);
    if (!info) { try { info = metadata(agent, await readEnds(path, stat.size)); } catch { continue; } cache.set(key, info); }
    result.push({ id, agent, project: info.project, updated: stat.mtimeMs, tokens: info.tokens, model: info.model, started: info.started });
  }
  if (cache.size > 1000) cache.clear();
  return result;
}
