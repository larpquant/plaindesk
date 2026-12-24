// Skills you can call from a chat with "/name". A skill is a SKILL.md in a folder (Claude Code and Codex style) or a
// single .md command file. The chat sends the skill's text with the message, so it works with every tool.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';

const MAX = 40000;
export const SKILL_NAME = /^[a-zA-Z0-9][\w.:-]{0,63}$/;

// The places skills live, nearest first: the folder's own skills win over shared ones with the same name.
export function skillRoots(home, project) {
  const roots = [];
  if (project) roots.push([join(project, '.claude', 'skills'), 'This folder'], [join(project, '.claude', 'commands'), 'This folder'], [join(project, '.agents', 'skills'), 'This folder']);
  roots.push([join(home, '.claude', 'skills'), 'Claude Code'], [join(home, '.claude', 'commands'), 'Claude Code'],
    [join(home, '.agents', 'skills'), 'Codex'], [join(home, '.codex', 'skills'), 'Codex']);
  return roots;
}

function front(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  const meta = {};
  if (m) for (const line of m[1].split(/\r?\n/)) {
    const kv = /^(name|description):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return { meta, body: m ? text.slice(m[0].length) : text };
}

function readSkill(path, fallback, from) {
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > MAX * 4) return null;
    const { meta } = front(readFileSync(path, 'utf8').slice(0, 4000));
    const name = (meta.name || fallback).trim();
    if (!SKILL_NAME.test(name)) return null;
    return { name, description: (meta.description || '').slice(0, 300), from, path };
  } catch { return null; }
}

// Folders with a SKILL.md up to three levels down (the Claude app keeps its synced skills two levels deeper).
function scan(root, from, out, depth = 3) {
  let entries;
  try { entries = readdirSync(root, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const p = join(root, e.name);
    if (e.isDirectory() || e.isSymbolicLink()) {
      if (existsSync(join(p, 'SKILL.md'))) { const s = readSkill(join(p, 'SKILL.md'), e.name, from); if (s) out.push(s); }
      else if (depth > 1) scan(p, from, out, depth - 1);
    } else if (e.isFile() && e.name.endsWith('.md') && basename(root) === 'commands') {
      const s = readSkill(p, e.name.slice(0, -3), from); if (s) out.push(s);
    }
  }
}

export function listSkills(home, project) {
  const found = [], seen = new Set();
  for (const [root, from] of skillRoots(home, project)) {
    const here = [];
    scan(root, from, here);
    for (const s of here.sort((a, b) => a.name.localeCompare(b.name))) if (!seen.has(s.name)) { seen.add(s.name); found.push(s); }
  }
  return found;
}

// "/name rest" -> the skill and the rest of the message, or null when the name is not a skill.
export function findSkill(home, project, prompt) {
  const m = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(String(prompt).trim());
  if (!m || !SKILL_NAME.test(m[1])) return null;
  const skill = listSkills(home, project).find(s => s.name === m[1]);
  return skill ? { name: skill.name, path: skill.path, rest: (m[2] || '').trim() } : null;
}

// What the tool is sent: the skill's instructions, then the request.
export function skillMessage(skill) {
  let body;
  try { body = front(readFileSync(skill.path, 'utf8')).body.slice(0, MAX); } catch { return null; }
  return `Use the "${skill.name}" skill for this request. Its instructions are below. Files it mentions are in ${dirname(skill.path)}.\n\n<skill name="${skill.name}">\n${body.trim()}\n</skill>\n\n` +
    (skill.rest ? 'Request: ' + skill.rest : 'Request: run this skill.');
}
