import { promises as fs, constants } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const ext = /\.(?:js|mjs|cjs|ts|tsx|jsx|py)$/i;
const excluded = /^(?:node_modules|vendor|dist|build|coverage|__pycache__|venv|env|target|out|\.next)$/i;
const sensitive = /(?:^|[._-])(?:secrets?|credentials?|passwords?|private|tokens?|apikey|api[_-]?key)(?:[._-]|$)/i;
const secretContent = /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|(?:api[_-]?key|secret|password|access[_-]?token)\s*[:=]\s*['"][^'"\n]{8,}['"]/i;

export async function scanSources(project, signal) {
  const root = await fs.realpath(project);
  if (root !== project) throw Error('Project path changed. Reopen the project.');
  const sources = new Map();
  let truncated = false, total = 0, visited = 0;
  const check = () => { if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError'); };
  const eligible = rel => rel.split('/').every(part => part && !part.startsWith('.') && !excluded.test(part) && !sensitive.test(part));
  async function read(rel) {
    check();
    if (rel.length > 240 || /[\x00-\x1f]/.test(rel) || !eligible(rel) || !ext.test(rel) || /\.min\./i.test(rel)) return;
    if (sources.size >= 1000) { truncated = true; return; }
    const file = path.join(root, rel);
    let handle;
    try {
      // Check every component to reject symlinked directories as well as files.
      let current = root;
      for (const part of rel.split('/')) { current = path.join(current, part); if ((await fs.lstat(current)).isSymbolicLink()) return; }
      const canonical = await fs.realpath(file);
      if (!canonical.startsWith(root + path.sep)) return;
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW || 0));
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128 * 1024) { if (stat.size > 128 * 1024) truncated = true; return; }
      if (total + stat.size > 6 * 1024 * 1024) { truncated = true; return; }
      const buffer = Buffer.alloc(stat.size);
      if ((await handle.read(buffer)).bytesRead !== stat.size) return;
      if (buffer.length > 128 * 1024 || total + buffer.length > 6 * 1024 * 1024) { truncated = true; return; }
      const content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      if (/[\x00-\x08\x0e-\x1f]/.test(content) || secretContent.test(content) || content.split('\n').some(line => line.length > 2000)) return;
      sources.set(rel, content); total += buffer.length;
    } catch (err) { if (signal?.aborted) check(); } finally { await handle?.close(); }
  }
  let files, gitRepo=false;
  try {
    await exec('git', ['-C', root, 'rev-parse', '--show-toplevel'], { signal, timeout:5000, maxBuffer: 1024 * 1024 });
    gitRepo=true;
    const result = await exec('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.'], { signal, timeout:5000, maxBuffer: 8 * 1024 * 1024 });
    files = result.stdout.split('\0').filter(Boolean);
  } catch (err) { check(); if (gitRepo || !String(err.stderr).includes('not a git repository') && err.code !== 'ENOENT') { truncated = true; return { sources, truncated }; } }
  if (files) {
    for (const rel of files) { if (++visited > 20000) { truncated = true; break; } await read(rel); if (sources.size >= 1000) { truncated = true; break; } }
  } else {
    async function walk(dir, depth) {
      check(); if (depth > 32) { truncated = true; return; }
      let entries; try { entries = await fs.readdir(path.join(root, dir), { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (++visited > 20000 || sources.size >= 1000) { truncated = true; return; }
        const rel = dir ? `${dir}/${entry.name}` : entry.name;
        if (rel.length > 240 || /[\x00-\x1f]/.test(rel) || !eligible(rel) || entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) await walk(rel, depth + 1); else if (entry.isFile()) await read(rel);
      }
    }
    await walk('', 0);
  }
  return { sources, truncated };
}
