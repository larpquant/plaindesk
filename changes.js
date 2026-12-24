// File changes suggested in Chat. Any assistant may suggest them, but only as text in its reply:
// Plaindesk shows them as a diff and writes nothing until the user approves.
// Undo puts the old files back from copies stored in the project's own git object store
// (`git hash-object -w`), which never touches the index, branches or other uncommitted work.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, rmdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { editablePath, inspect, replace, MAX_FILE } from './edit.js';

const MAX_FILES = 12;
const MAX_TOTAL = 1024 * 1024;

export function editInstructions(folder) {
  return `You may change files in the project folder "${folder}". Nothing is saved until the user approves your change, so never write files with your own tools: put every change in your reply as blocks in exactly this form.

To change part of an existing file, copy the old lines exactly (same spaces and indentation, enough lines to be unique in the file):
<<<<<<< EDIT path/from/project/root.js
old lines
=======
new lines
>>>>>>> END

To create a file or replace a whole file:
<<<<<<< FILE path/from/project/root.js
the complete file
>>>>>>> END

To delete a file:
<<<<<<< DELETE path/from/project/root.js
>>>>>>> END

Rules: paths are relative to the project folder and stay inside it; no hidden files (.git, .env) and no secrets; text files up to ${MAX_FILE / 1024} KB; at most ${MAX_FILES} files. Do not wrap the blocks in code fences. Outside the blocks, say in a few plain sentences what you changed and why.`;
}

// Split a reply into its readable text and its change blocks.
export function parseChanges(reply) {
  const blocks = [];
  const pattern = /^<{7} (EDIT|FILE|DELETE) ([^\n]+?)[ \t]*\r?\n([\s\S]*?)^>{7} END[ \t]*$/gm;
  const text = String(reply).replace(pattern, (_, kind, path, body) => {
    path = path.trim().replace(/^\.\//, '');
    if (kind === 'EDIT') {
      const parts = body.split(/^={7}[ \t]*\r?\n/m);
      blocks.push(parts.length === 2 ? { kind, path, search: parts[0], replace: parts[1] } : { kind, path, error: 'An EDIT block needs one ======= line between the old and new text.' });
    } else blocks.push({ kind, path, content: kind === 'FILE' ? body : null });
    return '';
  }).replace(/```[\w.+-]*[ \t]*\n\s*```[ \t]*\n?/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return { text, blocks };
}

// Turn the blocks into a reviewed change: the old and new text of each file. Throws a plain message on any problem.
export function buildChanges(project, blocks) {
  const files = new Map();
  for (const block of blocks) {
    if (block.error) throw Error(block.path + ': ' + block.error);
    if (!editablePath(block.path)) throw Error(block.path + ' cannot be changed: it must be a text or source file inside the project folder, not hidden and not a secret.');
    let file = files.get(block.path);
    if (!file) {
      if (files.size >= MAX_FILES) throw Error('Too many files in one change (the limit is ' + MAX_FILES + ').');
      const { text, mode } = inspect(join(project, block.path));
      file = { target: block.path, before: text, after: text, mode };
      files.set(block.path, file);
    }
    if (block.kind === 'FILE') file.after = block.content.endsWith('\n') || !block.content ? block.content : block.content + '\n';
    else if (block.kind === 'DELETE') {
      if (file.after === null) throw Error(block.path + ' does not exist, so it cannot be deleted.');
      file.after = null;
    } else {
      if (file.after === null) throw Error(block.path + ' does not exist yet. Use a FILE block to create it.');
      // The block format ends both parts with a line break; if that break is not in the file (part of a line,
      // or the last line), match without it.
      let { search, replace: next } = block;
      if (search && !file.after.includes(search) && search.endsWith('\n')) { search = search.slice(0, -1); next = next.replace(/\n$/, ''); }
      const at = file.after.indexOf(search), again = file.after.indexOf(search, at + 1);
      if (!search || at < 0) throw Error('The old text to replace in ' + block.path + ' was not found. Ask again, maybe with the whole file.');
      if (again >= 0) throw Error('The old text to replace in ' + block.path + ' appears more than once. Ask again with more lines around it.');
      file.after = file.after.slice(0, at) + next + file.after.slice(at + search.length);
    }
    if (file.after !== null && Buffer.byteLength(file.after) > MAX_FILE) throw Error(block.path + ' would be larger than ' + MAX_FILE / 1024 + ' KB.');
  }
  const list = [...files.values()].filter(f => f.before !== f.after);
  if (!list.length) throw Error('The suggested change would not change any file.');
  if (list.reduce((n, f) => n + (f.before?.length || 0) + (f.after?.length || 0), 0) > MAX_TOTAL) throw Error('The change is too large to review here (over 1 MB).');
  return { id: randomUUID(), status: 'pending', files: list };
}

// Run git in the project without user hooks, pagers or prompts.
function git(project, args, input) {
  return execFileSync('git', ['-C', project, '-c', 'core.fsmonitor=false', ...args], {
    input, encoding: 'utf8', timeout: 10000, maxBuffer: 4 * MAX_FILE, stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH: '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', LANG: 'C.UTF-8' }
  });
}
function inGit(project) {
  try { return git(project, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'; } catch { return false; }
}

// Every file must still look exactly as it did when the change was shown; otherwise nothing is written.
function unchanged(project, files, side) {
  for (const f of files) {
    const now = inspect(join(project, f.target));
    const expected = side === 'before' ? f.before : f.after;
    if (now.text !== expected) throw Error(f.target + ' changed since this was ' + (side === 'before' ? 'suggested' : 'saved') + '. Nothing was written.');
  }
}

// Write the old text over the saved one, keeping the file's original permissions.
function putBack(project, f, old) {
  const path = join(project, f.target);
  replace(path, { text: f.after, mode: inspect(path).mode }, old);
  if (old !== null && Number.isInteger(f.mode)) chmodSync(path, f.mode);
}

export function applyChanges(project, changes) {
  if (changes?.status !== 'pending' || !Array.isArray(changes.files)) throw Error('This change is no longer waiting for approval.');
  for (const f of changes.files) if (!editablePath(f.target)) throw Error('Invalid change.');
  unchanged(project, changes.files, 'before');
  // Keep a copy of every old file in git before writing anything.
  const git_ = inGit(project);
  const blobs = changes.files.map(f => f.before === null || !git_ ? null : git(project, ['hash-object', '-w', '--stdin'], f.before).trim());
  // Remember folders this change creates, so Undo can remove them again if they are left empty.
  const made = new Set();
  for (const f of changes.files) {
    if (f.before !== null) continue;
    for (let dir = dirname(f.target); dir !== '.' && !existsSync(join(project, dir)); dir = dirname(dir)) made.add(dir);
  }
  const written = [];
  try {
    for (const f of changes.files) {
      replace(join(project, f.target), { text: f.before, mode: f.mode }, f.after);
      written.push(f);
    }
  } catch (error) {
    for (const f of written.reverse()) { try { putBack(project, f, f.before); } catch {} }
    throw Error('Could not save the change: ' + error.message + (written.length ? ' Files written so far were put back.' : ''));
  }
  return { ...changes, status: 'applied', applied: Date.now(), git: git_, blobs, folders: [...made].sort((a, b) => b.length - a.length) };
}

export function undoChanges(project, changes) {
  if (changes?.status !== 'applied') throw Error('Only a saved change can be undone.');
  unchanged(project, changes.files, 'after');
  const restored = [];
  try {
    for (const [i, f] of changes.files.entries()) {
      let old = f.before;
      // Read the old file back from git; the copy saved with the chat is the fallback.
      if (changes.git && changes.blobs?.[i]) { try { old = git(project, ['cat-file', 'blob', changes.blobs[i]]); } catch { old = f.before; } }
      putBack(project, f, old);
      restored.push(f);
    }
  } catch (error) {
    // Put the files already restored back to the saved version, so the change stays whole and Undo can be tried again.
    const stuck = [];
    for (const f of restored.reverse()) {
      try {
        const path = join(project, f.target);
        replace(path, inspect(path), f.after);
        if (f.after !== null && Number.isInteger(f.mode)) chmodSync(path, f.mode);
      } catch { stuck.push(f.target); }
    }
    throw Error('Undo stopped: ' + error.message + (stuck.length ? ' Check these files by hand: ' + stuck.join(', ') + '.' : ' Nothing was changed; you can try again.'));
  }
  for (const dir of changes.folders || []) { try { rmdirSync(join(project, dir)); } catch { /* not empty: keep it */ } }
  return { ...changes, status: 'undone', undone: Date.now() };
}
