// The files panel: look around in a chat's folder and change a text file yourself. The same limits as for an assistant
// (inside the folder, nothing hidden or secret-looking), and nothing is ever replaced that changed behind your back.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { inspect, MAX_FILE, replace, textFile } from './edit.js';
import { moveFile, nameOk, place } from './builtin.js';
import { readOffice } from './office.js';

const PICTURES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const OFFICE = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp'];
const versionOf = text => createHash('sha256').update(text).digest('hex').slice(0, 24);
const stat = full => lstatSync(full, { throwIfNoEntry: false });

export function createFiles({ projects, busy }) {
  const undos = new Map(); // folder -> your last changes, for as long as Plaindesk runs
  const remember = (project, step) => { const list = undos.get(project) || undos.set(project, []).get(project); list.push(step); if (list.length > 30) list.shift(); };
  const about = project => { const last = undos.get(project)?.at(-1); return last ? { undo: last.what } : {}; };
  function list(project, folder) {
    const { rel, full } = place(project, folder || '', { folder: true });
    if (!stat(full)?.isDirectory()) throw Error('This folder is not there any more.');
    const all = readdirSync(full, { withFileTypes: true }).filter(e => nameOk(e.name) && (e.isFile() || e.isDirectory()))
      .sort((a, b) => b.isDirectory() - a.isDirectory() || a.name.localeCompare(b.name, undefined, { numeric: true }));
    return { folder: rel, more: Math.max(0, all.length - 1000), entries: all.slice(0, 1000).map(e => e.isDirectory() ? { name: e.name, folder: true } : { name: e.name, size: stat(join(full, e.name))?.size ?? 0 }) };
  }
  function read(project, path) {
    const { rel, full } = place(project, path), kind = extname(rel).slice(1).toLowerCase(), s = stat(full);
    if (!s) throw Error('This file is not there any more.');
    if (!s.isFile()) throw Error('This is not a file.');
    if (PICTURES[kind] && s.size <= 6291456) { const data = readFileSync(full); return { path: rel, kind: 'picture', type: PICTURES[kind], version: versionOf(data), data: data.toString('base64') }; }
    if (OFFICE.includes(kind) && s.size <= 8388608) { const data = readFileSync(full); return { path: rel, kind: 'document', version: versionOf(data), text: readOffice(data, kind).join('\n---\n') }; }
    if (!textFile(basename(rel))) return { path: rel, kind: 'other', note: 'Plaindesk cannot show this kind of file.' };
    if (s.size > MAX_FILE) return { path: rel, kind: 'other', note: 'This file is too large to change here (over ' + MAX_FILE / 1024 + ' KB).' };
    const { text } = inspect(full);
    return { path: rel, kind: 'text', text, version: versionOf(text) };
  }
  function save(project, { path, text, version }) {
    const { rel, full } = place(project, path);
    if (!textFile(basename(rel)) || typeof text !== 'string' || text.includes('\0')) throw Error('Only text files can be changed here.');
    if (Buffer.byteLength(text) > MAX_FILE) throw Error('A file can be up to ' + MAX_FILE / 1024 + ' KB.');
    const now = inspect(full);
    if (now.text === null || versionOf(now.text) !== version) throw Object.assign(Error('This file changed since you opened it, so nothing was saved.'), { conflict: true });
    if (now.text !== text) { replace(full, now, text); remember(project, { what: 'the change to ' + rel, back: () => { const at = inspect(full); if (at.text !== text) throw Error(rel + ' changed since then. It was left as it is.'); replace(full, at, now.text); } }); }
    return { path: rel, version: versionOf(text) };
  }
  function create(project, { path, folder }) {
    const { rel, full } = place(project, path);
    if (stat(full)) throw Error('"' + rel + '" already exists.');
    if (!stat(dirname(full))?.isDirectory()) throw Error('The folder for this is not there any more.');
    if (folder) { mkdirSync(full); remember(project, { what: 'the new folder ' + rel, back: () => { try { rmdirSync(full); } catch { throw Error(rel + ' is not empty any more. It was left as it is.'); } } }); return { path: rel }; }
    if (!textFile(basename(rel))) throw Error('Give a text file name with its ending, such as notes.md or list.csv.');
    replace(full, { text: null, mode: 0o644 }, '');
    remember(project, { what: 'the new file ' + rel, back: () => { const at = inspect(full); if (at.text !== '') throw Error(rel + ' is not empty any more. It was left as it is.'); replace(full, at, null); } });
    return { path: rel };
  }
  function move(project, { from, to }) {
    const a = place(project, from), b = place(project, to), was = stat(a.full);
    if (!was) throw Error('"' + a.rel + '" is not there any more.');
    if (!stat(dirname(b.full))?.isDirectory()) throw Error('There is no folder "' + dirname(b.rel) + '".');
    const go = (x, y) => {
      if (!was.isDirectory()) return moveFile(project, x.rel, y.rel);
      if (stat(y.full) && x.full.toLowerCase() !== y.full.toLowerCase()) throw Error('"' + y.rel + '" already exists.');
      if ((y.full + '/').startsWith(x.full + '/') && x.full !== y.full) throw Error('A folder cannot go into itself.');
      renameSync(x.full, y.full);
    };
    go(a, b);
    remember(project, { what: 'the new name of ' + a.rel, back: () => go(b, a) });
    return { path: b.rel };
  }
  function undo(project) {
    const steps = undos.get(project), last = steps?.pop();
    if (!last) throw Error('There is nothing to undo.');
    last.back(); // a step that cannot be taken back any more is dropped, so the one before it can be reached
    return { undone: last.what };
  }
  return action => {
    const { op, project } = action || {};
    if (!projects().includes(project)) throw Error('Choose a folder of Plaindesk.');
    if (op === 'list') return { ...list(project, action.folder), ...about(project) };
    if (op === 'read') return read(project, action.path);
    const change = { save, create, move, undo }[op];
    if (!change) throw Error('Unknown action.');
    if (busy(project)) throw Error('An assistant or task is working in this folder. Wait for it to finish, then try again.');
    return { ...change(project, action), ...about(project) };
  };
}
