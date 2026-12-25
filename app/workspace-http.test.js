import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, workspaceBridge } from './server.js';

test('the startup bridge serves schedules and results only to the app', async () => {
  let ticks = 0, reads = 0;
  const queue = {
    schedule(action) { ticks++; assert.equal(action.op, 'tick'); return []; },
    snapshot() { reads++; return { projects: [], chats: [] }; }
  };
  const server = createServer(workspaceBridge(() => queue, null, '.'));
  const host = '127.0.0.1:4280';
  function request(url, override = {}) {
    const post = url === '/api/schedules';
    const req = Readable.from(post ? [Buffer.from(JSON.stringify({ type: 'schedule', op: 'tick' }))] : []);
    req.method = post ? 'POST' : 'GET';
    req.url = url;
    req.headers = { host, origin: 'http://' + host, 'x-plaindesk': '1', 'content-type': 'application/json', ...override };
    return new Promise(resolve => server.emit('request', req, {
      setHeader() {},
      writeHead(code) { this.code = code; return this; },
      end(body) { resolve({ code: this.code, body }); }
    }));
  }
  const tick = '/api/schedules', result = '/api/result?chat=one&file=out.md';
  for (const path of [tick, result]) {
    for (const invalid of [{ 'x-plaindesk': '' }, { origin: 'http://localhost:1234' }, { host: 'example.invalid' }])
      assert.equal((await request(path, invalid)).code, 403);
  }
  assert.equal((await request(tick, { origin: undefined })).code, 403);
  assert.equal(ticks + reads, 0);
  assert.deepEqual(await request(tick), { code: 200, body: '{"jobs":[]}' });
  assert.equal((await request(result)).code, 404);
  assert.equal(ticks, 1);
  assert.equal(reads, 1);
  for (const path of ['/assistants.js', '/schedules.js', '/preview.js']) assert.equal((await request(path)).code, 200);
});

test('the files panel reaches its folder through the bridge, and only from the app', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'files-http-'))); t.after(() => rmSync(dir, { recursive: true, force: true }));
  let busy = false;
  const server = createServer(workspaceBridge(() => ({ snapshot: () => ({ projects: [dir], chats: [] }), busyIn: () => busy }), null, '.')), host = '127.0.0.1:4280';
  const ask = (body, headers = {}) => { const req = Readable.from([Buffer.from(JSON.stringify(body))]); Object.assign(req, { method: 'POST', url: '/api/files', headers: { host, origin: 'http://' + host, 'x-plaindesk': '1', 'content-type': 'application/json', ...headers } });
    return new Promise(resolve => server.emit('request', req, { setHeader() {}, writeHead(code) { this.code = code; return this; }, end(text) { resolve({ code: this.code, ...JSON.parse(text || '{}') }); } })); };
  assert.equal((await ask({ op: 'create', project: dir, path: 'a.md' })).code, 200);
  const { version } = await ask({ op: 'read', project: dir, path: 'a.md' });
  assert.equal((await ask({ op: 'save', project: dir, path: 'a.md', text: 'hi', version })).code, 200);
  const late = await ask({ op: 'save', project: dir, path: 'a.md', text: 'x', version }); assert.equal(late.code, 400); assert.equal(late.conflict, true);
  busy = true; assert.match((await ask({ op: 'undo', project: dir })).error, /working in this folder/);
  for (const headers of [{ 'x-plaindesk': '' }, { origin: undefined }, { origin: 'http://localhost:1' }]) assert.equal((await ask({ op: 'list', project: dir }, headers)).code, 403);
  assert.equal((await ask({ op: 'list', project: '/etc' })).code, 400);
});
