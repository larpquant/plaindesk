import { linkSync, unlinkSync, realpathSync, lstatSync, readdirSync, mkdirSync, rmdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { secretName } from './edit.js';

const groups = { Documents: 'txt md docx pdf rtf', Tables: 'csv xlsx', Slides: 'pptx', Pictures: 'png jpg jpeg gif webp avif' };
const plans = new Map();
function check(ok) {
  if (!ok) throw Error('A file changed, a name is taken or a path is unsafe. Review the folder again.');
}
function identity(file) {
  const stat = lstatSync(file);
  check(stat.isFile() && stat.nlink === 1 && realpathSync(file) === file);
  return [stat.dev,stat.ino,stat.size,stat.ctimeMs].join('/');
}
function move(from, to) {
  linkSync(from,to);
  try { unlinkSync(from); }
  catch (error) { unlinkSync(to); throw error; }
}

export function organize(projects, { project, op, prefix = '', id }) {
  check(projects.includes(project) && realpathSync(project) === project);
  if (op === 'prefix' || op === 'sort') {
    if (op === 'prefix' && (typeof prefix !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,29}$/u.test(prefix)))
      throw Error('Start with a letter or number. Use up to 30 characters.');
    const files = [];
    for (const entry of readdirSync(project, { withFileTypes: true })) {
      const from = entry.name;
      if (!entry.isFile() || !/^[\p{L}\p{N}][\p{L}\p{N} _().-]*$/u.test(from) || secretName(from)) continue;
      const group = Object.keys(groups).find(key => groups[key].split(' ').includes(extname(from).slice(1).toLowerCase()));
      if (!group) continue;
      const to = op === 'sort' ? join(group,from) : prefix + from;
      check(!secretName(to) && Buffer.byteLength(to) <= 255);
      files.push({ from, to, key: identity(join(project,from)) });
      if (files.length > 100) throw Error('Choose a smaller folder with up to 100 matching files.');
    }
    if (!files.length) throw Error('No matching documents or pictures in this folder.');
    const token = randomUUID();
    if (plans.size >= 30) throw Error('Too many open plans. Close a review first.');
    plans.set(token, { project, files, undo: false, created: [] });
    return { id: token, files: files.map(({ from,to }) => ({ from,to })) };
  }
  const plan = plans.get(id);
  check(plan && plan.project === project);
  if (op === 'discard') { plans.delete(id); return {}; }
  check(op === (plan.undo ? 'undo' : 'apply'));
  const done = [], created = [];
  function directory(dir) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat) check(stat.isDirectory() && realpathSync(dir) === dir);
    else { mkdirSync(dir, { mode: 0o700 }); created.push(dir); }
  }
  const cleanup = dirs => { for (const dir of dirs) try { rmdirSync(dir); } catch {} };
  try {
    for (const {from,to,key} of plan.files) {
      check(identity(join(project,from)) === key);
      directory(dirname(join(project,to)));
      check(!lstatSync(join(project,to), { throwIfNoEntry:false }));
    }
    for (const {from,to,key} of plan.files) {
      const src = join(project,from), dest = join(project,to);
      check(identity(src) === key && realpathSync(dirname(dest)) === dirname(dest));
      move(src,dest);
      done.push({ from:to, to:from });
      done.at(-1).key = identity(dest);
    }
  } catch (error) {
    let failed = false;
    for (const item of done.reverse()) {
      try {
        const src = join(project,item.from);
        check(identity(src) === item.key);
        move(src,join(project,item.to));
      } catch { failed = true; }
    }
    cleanup(created);
    if (failed) throw Error('Only some moves could be reversed. Check the folder before continuing.');
    throw error;
  }
  if (plan.undo) { cleanup(plan.created); plans.delete(id); }
  else Object.assign(plan, { files:done, undo:true, created });
  return {};
}
