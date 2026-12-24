import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from './server.js';

// A raw request: fetch() would tidy up "..", and does not let a test choose Host.
const get = (port, path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  const r = http.request({ port, host: '127.0.0.1', path, method, headers: { host: '127.0.0.1:' + port, ...headers } }, res => {
    let body = ''; res.setEncoding('utf8'); res.on('data', d => body += d); res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, body }));
  });
  r.on('error', reject); r.end();
});
async function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'preview-'))), dir = join(base, 'site');
  mkdirSync(join(dir, 'sub'), { recursive: true }); mkdirSync(join(dir, '.git'));
  const put = (p, text) => writeFileSync(join(dir, p), text);
  put('index.html', '<h1>Hi</h1>'); put('style.css', 'h1{}'); put('my page é.html', 'named'); put('sub/index.html', 'sub'); put('clip.mp4', '0123456789');
  put('.env', 'KEY=1'); put('.git/config.html', 'x'); put('api-key.js', 'x'); put('notes.txt', 'x'); put('server.py', 'x');
  put('data.json', '{"a":1}'); put('config.json', '{"api_key": "aaaaaaaaaaaa"}'); put('c3.json', '{"OPENAI_TOKEN_1":"aaaaaaaaaaaa"}'); put('c2.json', "x = {apiKey: 'aaaaaaaaaaaa'}");
  writeFileSync(join(base, 'outside.html'), 'outside');
  symlinkSync(join(base, 'outside.html'), join(dir, 'link.html')); symlinkSync(base, join(dir, 'up')); symlinkSync(join(dir, '.env'), join(dir, 'env.html'));
  const server = createServer({ snapshot: () => ({ projects: [dir], tasks: [], chats: [] }) });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); rmSync(base, { recursive: true }); });
  const main = server.address().port;
  const ask = async (project = dir, headers = { 'x-plaindesk': '1' }) => get(main, '/api/preview?project=' + encodeURIComponent(project), headers);
  const r = await ask();
  assert.equal(r.code, 200);
  const info = JSON.parse(r.body);
  return { base, dir, put, main, ask, info, port: Number(new URL(info.url).port), server };
}

test('Preview shows the pages of a folder on an address of its own', async t => {
  const { port, main, ask, info } = await setup(t);
  assert.notEqual(port, main);
  const page = await get(port, '/');
  assert.equal(page.code, 200); assert.match(page.headers['content-type'], /text\/html/); assert.equal(page.body, '<h1>Hi</h1>');
  assert.match((await get(port, '/style.css?v=2')).headers['content-type'], /text\/css/);
  assert.equal((await get(port, '/' + encodeURIComponent('my page é.html'))).body, 'named');
  assert.equal((await get(port, '/data.json')).body, '{"a":1}');
  assert.equal((await get(port, '/sub')).headers.location, '/sub/');
  assert.equal((await get(port, '//sub')).code, 404, 'never sends you to another site');
  assert.equal((await get(port, '/sub/')).body, 'sub');
  assert.match((await get(port, '/gone.html')).body, /There is no page here/);
  assert.deepEqual(JSON.parse((await ask()).body), info, 'asking again gives the same address');
});

test('Preview sends nothing hidden, secret-looking or outside the folder', async t => {
  const { port } = await setup(t);
  for (const p of ['/.env', '/.git/config.html', '/%2egit/config.html', '/../outside.html', '/%2e%2e/outside.html', '/..%2foutside.html', '/sub/..%2f..%2foutside.html', '/up/outside.html', '/link.html', '/env.html', '/api-key.js', '/notes.txt', '/server.py', '/config.json', '/c2.json', '/c3.json', '/index.html%00.css', '/%', '/a\\..\\b.html'])
    assert.equal((await get(port, p)).code, 404, p);
});

test('Preview answers only this Mac, and Plaindesk does not listen to a previewed page', async t => {
  const { port, main, ask, base } = await setup(t);
  assert.equal((await get(port, '/', { host: 'evil.example:' + port })).code, 403);
  assert.equal((await get(port, '/data.json', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })).code, 403);
  assert.equal((await get(port, '/', {}, 'POST')).code, 405);
  assert.equal((await ask(undefined, {})).code, 403);
  assert.equal((await ask(base)).code, 403, 'only folders added to Plaindesk');
  assert.equal((await get(main, '/api/workspace', { 'x-plaindesk': '1', 'sec-fetch-site': 'same-site' })).code, 403);
  assert.equal((await get(main, '/api/workspace', { 'x-plaindesk': '1', origin: 'http://127.0.0.1:' + port }, 'POST')).code, 403);
});

test('sound and video can be asked for in parts', async t => {
  const { port } = await setup(t);
  const r = await get(port, '/clip.mp4', { range: 'bytes=2-4' });
  assert.equal(r.code, 206); assert.equal(r.body, '234'); assert.equal(r.headers['content-range'], 'bytes 2-4/10');
  assert.equal((await get(port, '/clip.mp4', { range: 'bytes=-3' })).body, '789');
  assert.equal((await get(port, '/clip.mp4', { range: 'bytes=7-' })).body, '789');
  assert.equal((await get(port, '/clip.mp4', { range: 'bytes=99-' })).code, 416);
});

test('the version changes with the web files only, and Preview stops with Plaindesk', async t => {
  const { ask, put, info, dir, port, server } = await setup(t);
  const version = async () => JSON.parse((await ask()).body).version;
  put('notes.txt', 'longer text'); assert.equal(await version(), info.version);
  put('style.css', 'h1{color:red}'); const next = await version(); assert.notEqual(next, info.version);
  rmSync(join(dir, 'sub'), { recursive: true }); assert.notEqual(await version(), next);
  server.closeAllConnections(); await new Promise(r => { server.close(r); server.closeAllConnections(); });
  await new Promise(r => setTimeout(r, 50));
  await assert.rejects(get(port, '/'));
});
