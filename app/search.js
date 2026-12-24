// Search what was said in past Claude Code, Codex and Gemini sessions on this Mac (the same 200 sessions the
// Sessions page lists). Only the words of the user and the assistant are kept, not tool output, up to 150 KB per
// session (the newest part), and each file is read only from where the last read stopped.
import { StringDecoder } from 'node:string_decoder';
import { open, readFile } from 'node:fs/promises';
import { sessionFiles } from './sessions.js';

const KEEP = 150 * 1024;
const CHUNK = 4 * 1024 * 1024;
const index = new Map();

const texts = content => typeof content === 'string' ? [content]
  : Array.isArray(content) ? content.filter(p => p && (p.type === undefined || ['text', 'input_text', 'output_text'].includes(p.type)) && typeof p.text === 'string').map(p => p.text) : [];
// Instructions and system notes the tools put into the user's turn are not things the user said.
const said = t => t.trim() && !/^\s*(<|# AGENTS\.md instructions|Caveat:)/.test(t);

export function messageParts(agent, o) {
  if (!o || typeof o !== 'object') return [];
  if (agent === 'claude') {
    if ((o.type !== 'user' && o.type !== 'assistant') || o.isMeta || o.isSidechain) return [];
    return texts(o.message?.content).filter(said).map(text => ({ role: o.type, text }));
  }
  if (agent === 'codex') {
    const p = o.type === 'response_item' && o.payload;
    if (p?.type !== 'message' || !['user', 'assistant'].includes(p.role)) return [];
    return texts(p.content).filter(said).map(text => ({ role: p.role, text }));
  }
  if (agent === 'gemini') {
    // Newer Gemini CLI chats are .jsonl files with one record per line; a record may wrap the message.
    if (o.message && typeof o.message === 'object' && !o.type) o = o.message;
    if (Array.isArray(o.messages)) return o.messages.flatMap(m => messageParts('gemini', m));
    const role = o.type === 'user' ? 'user' : o.type === 'gemini' ? 'assistant' : null;
    return role ? texts(o.content).filter(said).map(text => ({ role, text })) : [];
  }
  return [];
}

function keep(state, parts) {
  for (const p of parts) { state.parts.push(p); state.size += p.text.length; }
  while (state.size > KEEP && state.parts.length > 1) state.size -= state.parts.shift().text.length;
}

async function load({ path, stat, agent }) {
  let state = index.get(path);
  if (agent === 'gemini' && path.endsWith('.json')) {
    // An older Gemini chat is one JSON file that is rewritten as a whole.
    if (state?.mtime === stat.mtimeMs && state.size0 === stat.size) return state;
    state = { mtime: stat.mtimeMs, size0: stat.size, parts: [], size: 0 };
    if (stat.size <= 32 * 1024 * 1024) { try { keep(state, (JSON.parse(await readFile(path, 'utf8')).messages || []).flatMap(m => messageParts('gemini', m))); } catch { /* unreadable chat */ } }
    index.set(path, state);
    return state;
  }
  if (!state || stat.size < state.offset || stat.ino !== state.ino) state = { ino: stat.ino, offset: 0, rest: '', decoder: new StringDecoder('utf8'), parts: [], size: 0 };
  index.set(path, state);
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
      if (state.rest.length > 8 * 1024 * 1024) state.rest = '';
      for (const line of lines) {
        if (!line.includes('"text"') && !line.includes('"content":"')) continue;
        let o; try { o = JSON.parse(line); } catch { continue; }
        keep(state, messageParts(agent, o));
      }
    }
  } finally { await f.close(); }
  return state;
}

export function snippet(text, at, length) {
  const start = Math.max(0, at - 60), end = Math.min(text.length, at + length + 80);
  return (start ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
}

let reading = null;
async function refresh(home) {
  const files = await sessionFiles(home);
  const live = new Set(files.map(f => f.path));
  for (const file of files) { try { await load(file); } catch { /* skip unreadable file */ } }
  for (const path of index.keys()) if (!live.has(path)) index.delete(path);
  return files;
}

// Up to `limit` sessions whose words contain the query (case ignored), newest first, with one snippet each.
export async function searchSessions(home, query, limit = 20) {
  const q = String(query ?? '').trim().toLowerCase();
  if (q.length < 2 || q.length > 200) return [];
  reading ??= refresh(home).finally(() => { reading = null; });
  const files = await reading;
  const found = [];
  for (const file of files) {
    const state = index.get(file.path);
    if (!state) continue;
    for (let i = state.parts.length - 1; i >= 0; i--) {
      const part = state.parts[i], at = part.text.toLowerCase().indexOf(q);
      if (at < 0) continue;
      found.push({ id: file.id, agent: file.agent, updated: file.stat.mtimeMs, role: part.role, snippet: snippet(part.text, at, q.length) });
      break;
    }
    if (found.length >= limit) break;
  }
  return found;
}
