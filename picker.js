import { readdir, lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { editablePath, NAME, MAX_FILE } from './edit.js';

// Bound both directory work and returned data, including trees with no eligible files.
export async function listSources(project) {
  const files = [], pending = [''];
  let visited = 0, truncated = false;
  while (pending.length && !truncated) {
    const dir = pending.pop();
    let entries;
    try {
      const path = join(project, dir);
      if (await realpath(path) !== path) continue;
      entries = await readdir(path, { withFileTypes: true });
    }
    catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (++visited > 10000 || files.length >= 1000) { truncated = true; break; }
      const name = entry.name;
      if (name.startsWith('.') || /^(node_modules|vendor|__pycache__|dist|build|coverage|venv|env)$/i.test(name) || /(?:secret|credential|password|token|private|\.env|\.pem|\.key)/i.test(name)) continue;
      const relative = dir ? `${dir}/${name}` : name;
      if (relative.length > 240 || !NAME.test(name)) continue;
      if (entry.isDirectory()) { pending.push(relative); continue; }
      if (!entry.isFile()) continue;
      try {
        if (!editablePath(relative)) continue;
        const stat = await lstat(join(project, relative));
        if (stat.isFile() && stat.nlink === 1 && stat.size <= MAX_FILE) files.push(relative);
      } catch { /* inaccessible or ineligible */ }
    }
  }
  return { files: files.sort(), truncated };
}
