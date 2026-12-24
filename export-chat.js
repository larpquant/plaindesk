// "Save as text file": a chat written out as Markdown, saved in the Downloads folder.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const who = { ollama: 'Local model', claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini' };
// The date where you are: in Jakarta it is already tomorrow while the world's clock (UTC) says 17:00.
const day = t => { const d = new Date(t || Date.now()); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };

export const chatName = c => String(c?.title || c?.messages?.find(m => m.role === 'user')?.content || 'Chat').replace(/\s+/g, ' ').trim();

// One chat, or both sides of a side-by-side chat, as Markdown.
export function chatMarkdown(sides) {
  const first = sides[0];
  const out = ['# ' + chatName(first).slice(0, 120), '', `Folder: ${first.project} · Started ${day(first.created)} · Saved ${day()}`, ''];
  for (const c of sides) {
    if (sides.length > 1) out.push('## ' + (who[c.agent] || 'Local model') + (c.cloudModel ? ' · ' + c.cloudModel : c.model ? ' · ' + c.model : ''), '');
    for (const m of c.messages || []) {
      if (m.note) { out.push('_' + m.content + '_', ''); continue; }
      if (!m.content && !m.work) continue;
      out.push(m.role === 'user' ? '**You:**' : '**' + (m.model || 'Assistant') + ':**', '', String(m.content || '').trim(), '');
      const files = m.work?.status === 'done' || m.work?.status === 'undone' ? m.work.files.map(f => f.path)
        : m.changes && m.changes.status !== 'rejected' ? m.changes.files.map(f => f.target) : [];
      if (files.length) out.push('_Files ' + ((m.work || m.changes).status === 'undone' ? 'changed, then undone' : m.changes?.status === 'pending' ? 'suggested' : 'changed') + ': ' + files.join(', ') + '_', '');
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// A safe, unused file name in `dir`: "Plaindesk chat - <name> - <date>.md", then " 2", " 3"...
export function saveChat(dir, sides) {
  const base = 'Plaindesk chat - ' + (chatName(sides[0]).replace(/[^\p{L}\p{N} _.,()-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim() || 'Chat') + ' - ' + day();
  const text = chatMarkdown(sides);
  mkdirSync(dir, { recursive: true });
  for (let n = 1; n < 100; n++) {
    const path = join(dir, base + (n > 1 ? ' ' + n : '') + '.md');
    try { writeFileSync(path, text, { flag: 'wx', mode: 0o600 }); return path; }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  throw Error('Could not find a free file name in ' + dir);
}
