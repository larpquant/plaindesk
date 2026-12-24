import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, basename, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

async function choose() {
  try {
    const {stdout} = await promisify(execFile)('/usr/bin/osascript', ['-e',
      'POSIX path of (choose folder with prompt "Add a trusted project to Plaindesk. Assistants can read files in this folder when selected.")'], {timeout:120000});
    return stdout.replace(/\n$/, '');
  } catch (e) {
    if (e.stderr?.includes('(-128)')) return null;
    throw Error('Could not open the Mac folder picker.');
  }
}
export function folderRegistry(file, picker = choose) {
  let saved = {};
  try { saved = JSON.parse(readFileSync(file,'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const labels = {};
  for (const [path,label] of Object.entries(saved)) {
    try {
      if (isAbsolute(path) && realpathSync(path) === path && statSync(path).isDirectory() && typeof label === 'string') labels[path] = label;
    } catch { /* Unmounted or removed. Keep it saved for next launch. */ }
  }
  let pending = false;
  return { labels, async pick() {
    if (pending) throw Error('A folder picker is already open.');
    pending = true;
    try {
      const chosen = await picker();
      if (!chosen) return null;
      const path = realpathSync(chosen);
      if (!statSync(path).isDirectory() || path === homedir() || dirname(path) === path) throw Error('Choose a project folder.');
      const label = saved[path] || basename(path);
      mkdirSync(dirname(file), {recursive:true,mode:0o700});
      const tmp = file + '.' + randomUUID();
      writeFileSync(tmp, JSON.stringify({...saved,[path]:label}), {mode:0o600,flag:'wx'});
      renameSync(tmp,file);
      labels[path] = saved[path] = label;
      return path;
    } finally { pending = false; }
  }};
}
