// Usage from the tools' own logs on this Mac: Claude Code (~/.claude/projects) and Codex (~/.codex/sessions).
// Only files changed in the last 8 days are read, and each file only from where the last read stopped,
// so opening the Usage page again costs little. Nothing is estimated: what a log does not say is left out.
import { StringDecoder } from 'node:string_decoder';
import { readdir, lstat, open } from 'node:fs/promises';
import { join } from 'node:path';

const WINDOW = 8 * 86400000;
const CHUNK = 4 * 1024 * 1024;
const MAX_FILES = 3000;
const files = new Map();

export const dayKey = ms => new Date(ms).toLocaleDateString('en-CA');

async function walk(dir, depth, accept, since, found) {
  if (depth < 0 || found.length >= MAX_FILES) return;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (found.length >= MAX_FILES) return;
    if (e.isSymbolicLink()) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) await walk(path, depth - 1, accept, since, found);
    else if (e.isFile() && accept(path)) {
      try { const stat = await lstat(path); if (stat.isFile() && stat.mtimeMs >= since) found.push({ path, stat }); } catch { /* file went away */ }
    }
  }
}

const add = (days, at, tokens) => {
  if (!Number.isFinite(at)) return;
  const d = days[dayKey(at)] ??= { replies: 0, tokens: 0 };
  d.replies += 1; d.tokens += Math.max(0, tokens);
};
const num = n => Number.isFinite(n) ? n : 0;

// One Claude Code log line. A reply is written as several lines with the same message id, and resumed or forked
// sessions copy old replies into a new file, so replies are kept by id here and each id is counted once overall.
// Tokens are new input (including text written to the cache) plus output; re-reading cached text is not counted.
export function claudeLine(line, state) {
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return;
  let o; try { o = JSON.parse(line); } catch { return; }
  const m = o?.type === 'assistant' && o.message;
  const u = m?.usage;
  if (!u || typeof u !== 'object' || m.model === '<synthetic>') return;
  const id = m.id || o.uuid, at = Date.parse(o.timestamp);
  const tokens = num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.output_tokens);
  if (!id) return add(state.days, at, tokens);
  if (!state.items.has(id) && Number.isFinite(at)) state.items.set(id, { day: dayKey(at), tokens: Math.max(0, tokens) });
}

// One Codex log line. Codex writes running totals, so a reply's tokens are the growth since the last total.
// Its token lines also carry the plan's limit readings (percent used of the 5-hour and weekly windows).
export function codexLine(line, state) {
  if (!line.includes('"token_count"')) return;
  let o; try { o = JSON.parse(line); } catch { return; }
  const p = o?.payload;
  if (p?.type !== 'token_count') return;
  const at = Date.parse(o.timestamp);
  const t = p.info?.total_token_usage;
  if (t) {
    const total = num(t.input_tokens) - num(t.cached_input_tokens) + num(t.output_tokens);
    const grew = total - (state.total ?? 0);
    if (grew > 0) add(state.days, at, grew);
    else if (grew < 0) add(state.days, at, total);
    state.total = total;
  }
  const r = p.rate_limits;
  const window = w => w && Number.isFinite(w.used_percent) ? { used: w.used_percent / 100, minutes: w.window_minutes ?? null, resetsAt: Number.isFinite(w.resets_at) ? w.resets_at * 1000 : null } : null;
  if (r && (r.primary || r.secondary) && Number.isFinite(at) && !(state.limits?.at > at))
    state.limits = { at, plan: typeof r.plan_type === 'string' ? r.plan_type : null, short: window(r.primary), week: window(r.secondary), reached: r.rate_limit_reached_type ?? null };
}

async function readNew(path, stat, parse) {
  let state = files.get(path);
  if (!state || stat.size < state.offset || stat.ino !== state.ino) state = { ino: stat.ino, offset: 0, rest: '', decoder: new StringDecoder('utf8'), items: new Map(), days: {}, total: undefined, limits: null };
  files.set(path, state);
  if (stat.size === state.offset) return state;
  const f = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(CHUNK);
    while (state.offset < stat.size) {
      const { bytesRead } = await f.read(buffer, 0, Math.min(CHUNK, stat.size - state.offset), state.offset);
      if (!bytesRead) break;
      state.offset += bytesRead;
      const lines = (state.rest + state.decoder.write(buffer.subarray(0, bytesRead))).split('\n');
      state.rest = lines.pop();
      if (state.rest.length > 8 * 1024 * 1024) state.rest = ''; // a broken, endless line: skip it
      for (const line of lines) parse(line, state);
    }
  } finally { await f.close(); }
  return state;
}

// Day totals for the last 8 days, per tool, plus the newest Codex limit reading.
// One read at a time: two at once would count the same new lines twice.
let reading = null;
// `skip` holds the ids of sessions Plaindesk started itself: those are counted as Plaindesk runs, not again here.
export function localUsage(home, now = Date.now(), skip = new Set()) {
  reading ??= scan(home, now, skip).finally(() => { reading = null; });
  return reading;
}
async function scan(home, now, skip) {
  const since = now - WINDOW;
  const sources = [
    ['claude', join(home, '.claude', 'projects'), 4, p => p.endsWith('.jsonl'), claudeLine],
    ['codex', join(home, '.codex', 'sessions'), 4, p => p.endsWith('.jsonl'), codexLine]
  ];
  const out = { claude: { days: {}, files: 0 }, codex: { days: {}, files: 0, limits: null } };
  const live = new Set();
  for (const [tool, root, depth, accept, parse] of sources) {
    const found = [];
    await walk(root, depth, accept, since, found);
    // Oldest files first, so a reply copied into a newer session counts where it first appeared.
    found.sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs || (a.path < b.path ? -1 : 1));
    const counted = new Set();
    for (const { path, stat } of found) {
      live.add(path);
      let state;
      try { state = await readNew(path, stat, parse); } catch { continue; }
      if (state.limits && !(out.codex.limits?.at > state.limits.at)) out.codex.limits = state.limits;
      const id = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(path)?.[1];
      if (id && skip.has(id)) continue;
      out[tool].files++;
      for (const [day, v] of Object.entries(state.days)) {
        const d = out[tool].days[day] ??= { replies: 0, tokens: 0 };
        d.replies += v.replies; d.tokens += v.tokens;
      }
      for (const [id, v] of state.items) {
        if (counted.has(id)) continue;
        counted.add(id);
        const d = out[tool].days[v.day] ??= { replies: 0, tokens: 0 };
        d.replies += 1; d.tokens += v.tokens;
      }
    }
  }
  for (const path of files.keys()) if (!live.has(path)) files.delete(path);
  return out;
}
