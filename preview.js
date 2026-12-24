// Shows the web pages in a folder, for Preview in Chat. Each folder gets a small server of its own on another port, so a
// page an AI wrote runs at a different address than Plaindesk: its scripts can never give Plaindesk commands.
// Only web files inside the folder are sent: nothing hidden, nothing secret-looking, no links that lead outside.
import { readOffice } from './office.js';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { extname, join, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { secretName } from './edit.js';
import { pagesOf } from './public/preview.js';
import { constants } from 'node:fs';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.wasm': 'application/wasm'
};
// A data file with a key or password in it is not sent: a page can pass on what it reads.
const secretContent = /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|secret|password|passphrase|token|private[_-]?key)[\w-]*["']?\s*[:=]\s*["'][^"'\n]{8,}["']/i;
const KEEP = 4, MAX_JSON = 5 * 1024 * 1024, MAX_HTML = 20 * 1024 * 1024;
const SKIP = /^(?:node_modules|vendor|__pycache__|venv|env)$/i;
const allowed = part => part && !part.startsWith('.') && !/[\\\x00-\x1f]/.test(part) && !secretName(part);

export async function readResult(snapshot, id, path, info = false) {
  const chat = snapshot.chats?.find(item => item.id === id);
  if (!chat || !snapshot.projects.includes(chat.project) || !path || !path.split('/').every(allowed) ||
      !pagesOf(chat).includes(path) || /\.html?$/i.test(path)) return null;
  const file = join(chat.project, path);
  let handle;
  try {
    if (await fs.realpath(file) !== file) return null;
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    const extension = extname(file).toLowerCase();
    const type = extension === '.svg' ? 'text/plain; charset=utf-8' : extension === '.bmp' ? 'image/bmp' : extension === '.pdf' ? 'application/pdf' : TYPES[extension]?.startsWith('image/') ? TYPES[extension] : 'text/plain; charset=utf-8';
    const office = ['.docx', '.xlsx', '.pptx', '.ods', '.odt', '.odp'].includes(extension);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > (office ? 8388608 : type.startsWith('text/') ? 512 * 1024 : MAX_HTML)) return null;
    const version = [stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs].join('-');
    if (info) return { version };
    let bytes = Buffer.alloc(stat.size);
    if ((await handle.read(bytes)).bytesRead !== stat.size) return null;
    if (office) bytes = Buffer.from(readOffice(bytes, extension.slice(1)).join(['.xlsx','.ods'].includes(extension) ? '\n\n' : '\n---\n'));
    if (type === 'application/pdf' && !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) return null;
    if (type.startsWith('text/') && (bytes.includes(0) || secretContent.test(bytes.toString()))) return null;
    const result = { type, bytes, version };
    return result;
  } catch { return null; }
  finally { await handle?.close(); }
}

// The file for an address, or null. A folder gives its index.html.
async function find(project, url) {
  let path;
  try { path = decodeURIComponent(url.split(/[?#]/)[0]); } catch { return null; }
  const parts = path.split('/').slice(1);
  if (parts.at(-1) === '') parts[parts.length - 1] = 'index.html';
  if (!parts.every(allowed)) return null;
  let file = join(project, ...parts);
  try {
    let stat = await fs.stat(file);
    if (stat.isDirectory()) return { folder: true };
    // The real place of the file counts, so a link cannot lead outside the folder or to a hidden file.
    file = await fs.realpath(file);
    if (!file.startsWith(project + sep) || !file.slice(project.length + 1).split(sep).every(allowed)) return null;
    const type = TYPES[extname(file).toLowerCase()];
    if (!stat.isFile() || !type) return null;
    if (type.startsWith('application/json') && (stat.size > MAX_JSON || secretContent.test(await fs.readFile(file, 'utf8')))) return null;
    return { file, type, size: stat.size };
  } catch { return null; }
}

const MISSING = '<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>No page here</title><body style="font:15px/1.6 system-ui;display:grid;place-content:center;min-height:90vh;margin:0;text-align:center"><p><b>There is no page here.</b><br>It may have been removed, renamed or undone.</p>';

// Browsers show no alert() from a page inside another one, so games and quizzes would seem broken. Next to the chat such
// a message is shown in the page itself. confirm() and prompt() must wait for an answer, which only a real window can.
const MESSAGES = `<script>(() => {
  document.currentScript.remove()
  const waiting = []
  const show = () => {
    const box = document.createElement('dialog'), text = document.createElement('p'), ok = document.createElement('button')
    box.style.cssText = 'all:revert;border:0;border-radius:12px;padding:20px;max-width:min(340px,80vw);font:15px/1.5 system-ui;color:#1d1d1f;background:#fff;box-shadow:0 12px 40px #0005'
    text.style.cssText = 'all:revert;margin:0 0 16px;white-space:pre-wrap;overflow-wrap:anywhere'
    ok.style.cssText = 'all:revert;display:block;margin-left:auto;padding:6px 18px;font:inherit'
    text.textContent = waiting[0]; ok.textContent = 'OK'; ok.onclick = () => box.close()
    box.onclose = () => { box.remove(); waiting.shift(); if (waiting.length) show() }
    box.append(text, ok); document.documentElement.append(box); box.showModal()
  }
  const say = text => { if (waiting.length < 20 && waiting.push(text) === 1) show() }
  window.alert = text => say(String(text ?? ''))
  window.confirm = text => { say(String(text ?? '') + '\\n\\nTo answer this, use Open in browser.'); return false }
  window.prompt = text => { say(String(text ?? '') + '\\n\\nTo answer this, use Open in browser.'); return null }
})()</script>`;

async function answer(project, req, res) {
  const port = req.socket.localPort, host = req.headers.host || '';
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', 'frame-ancestors http://127.0.0.1:* http://localhost:*');
  // Another website may not use files from here, also not through a name that points to this Mac.
  const site = req.headers['sec-fetch-site'];
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(host) || (site === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate')) { res.writeHead(403).end(); return; }
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
  const found = await find(project, req.url || '/');
  if (found?.folder) { res.writeHead(302, { Location: '/' + req.url.split(/[?#]/)[0].replace(/^\/+/, '') + '/' }).end(); return; }
  if (!found) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }).end(req.method === 'HEAD' ? undefined : MISSING); return; }
  const { file, type, size } = found;
  if (type.startsWith('text/html') && req.headers['sec-fetch-dest'] === 'iframe' && size < MAX_HTML) {
    const page = await fs.readFile(file, 'utf8'), start = /^\uFEFF?(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i.exec(page)?.[0] ?? '';
    const body = start + MESSAGES + page.slice(start.length);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) }).end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  // Safari only plays sound and video when it can ask for a part of the file.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = size - 1, code = 200;
  if (range && (range[1] || range[2]) && size) {
    if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); } else start = Math.max(0, size - Number(range[2]));
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
    code = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': size ? end - start + 1 : 0, 'Accept-Ranges': 'bytes' });
  if (req.method === 'HEAD' || !size) { res.end(); return; }
  pipeline(createReadStream(file, { start, end }), res, () => {});
}

// Changes whenever a web file in the folder is added, changed or removed.
export async function folderVersion(project) {
  const hash = createHash('sha1'), pending = [''];
  let visited = 0;
  while (pending.length && visited < 5000) {
    const dir = pending.shift();
    let entries;
    try { entries = await fs.readdir(join(project, dir), { withFileTypes: true }); } catch { continue; }
    for (const e of entries.sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (++visited > 5000) break;
      if (!allowed(e.name) || SKIP.test(e.name)) continue;
      const path = dir ? dir + '/' + e.name : e.name;
      if (e.isDirectory()) { if (path.split('/').length < 8) pending.push(path); continue; }
      if (!e.isFile() || !TYPES[extname(e.name).toLowerCase()]) continue;
      try { const s = await fs.lstat(join(project, path)); hash.update(`${path}\0${s.size}\0${s.mtimeMs}\n`); } catch { /* just removed */ }
    }
  }
  return hash.digest('hex').slice(0, 16);
}

export function createPreviews() {
  const running = new Map();
  const listen = (server, port) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(server.address().port); });
  });
  async function start(project) {
    const root = await fs.realpath(project);
    const server = http.createServer((req, res) => answer(root, req, res).catch(() => { if (res.headersSent) res.destroy(); else res.writeHead(500).end(); }));
    // Preview never keeps Plaindesk from closing.
    server.unref(); server.on('connection', s => s.unref());
    // The same port for the same folder when it is free, so what a page saved in the browser is still there next time.
    const wish = 43000 + createHash('sha1').update(root).digest().readUInt16BE(0) % 4000;
    let port;
    try { port = await listen(server, wish); } catch { port = await listen(server, 0); }
    return { server, port };
  }
  const stop = entry => entry.then(({ server }) => { server.close(); server.closeAllConnections(); }, () => {});
  return {
    async open(project) {
      let entry = running.get(project);
      running.delete(project);
      entry ??= start(project);
      running.set(project, entry);
      // Only the folders used last stay open.
      for (const [key, old] of running) { if (running.size <= KEEP) break; running.delete(key); stop(old); }
      try { return { url: `http://127.0.0.1:${(await entry).port}/`, version: await folderVersion(project) }; }
      catch (err) { running.delete(project); throw err; }
    },
    close() { for (const entry of running.values()) stop(entry); running.clear(); }
  };
}
