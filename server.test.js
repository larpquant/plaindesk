import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer } from './server.js';

test('local server protects status and serves only allowed GET paths', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = server.address().port;
  const host = `127.0.0.1:${port}`;
  const request = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { Host: host, ...headers } }, res => {
      let body = ''; res.on('data', chunk => { body += chunk; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }); req.on('error', reject); req.end();
  });
  assert.equal((await request('/api/status')).status, 403);
  assert.equal((await request('/api/status', { 'X-Plaindesk': '1', Host: 'evil.test' })).status, 403);
  assert.equal((await request('/api/status', { 'X-Plaindesk': '1', Origin: 'http://evil.test' })).status, 403);
  assert.equal((await request('/api/status', { 'X-Plaindesk': '1', 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await request('/server.js')).status, 404);
  assert.equal((await request('/api/status', {}, 'POST')).status, 405);
  const result = await request('/api/status', { 'X-Plaindesk': '1', Origin: `http://${host}` });
  assert.equal(result.status, 200);
  const body = JSON.parse(result.body);
  assert.deepEqual(body.agents.map(a => a.id), ['codex', 'claude', 'gemini', 'ollama']);
  assert.ok(body.agents.every(a => typeof a.installed === 'boolean' && typeof a.running === 'boolean'));
  assert.ok(Array.isArray(body.sessions));
  assert.equal(typeof body.updated, 'number');
  assert.match(result.headers['content-security-policy'], /default-src 'self'/);
});

test('workspace requires same-origin JSON writes and a custom header', async t => {
  let calls=0;
  const server=createServer({dispatch:()=>calls++,snapshot:()=>({calls})});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const url=origin+'/api/workspace';
  const post=headers=>fetch(url,{method:'POST',body:'{}',headers});
  const headers={'X-Plaindesk':'1','Content-Type':'application/json'};
  assert.equal((await fetch(url)).status,403);
  assert.equal((await post(headers)).status,403);
  assert.equal((await post({...headers,origin:'http://evil.test'})).status,403);
  assert.equal((await post({...headers,origin,'Content-Type':'text/plain'})).status,403);
  assert.equal((await post({...headers,origin})).status,200);
  assert.equal(calls,1);
});

test('pair request rejects unavailable second model before queue dispatch', async t => {
  let calls=0;
  const server=createServer({dispatch:()=>calls++,snapshot:()=>({})});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const headers={'X-Plaindesk':'1','Content-Type':'application/json',origin};
  const body=JSON.stringify({type:'chatPair',sends:[{type:'chat'},{type:'chat',model:'not-installed-qa-fixture'}]});
  const result=await fetch(origin+'/api/workspace',{method:'POST',headers,body});
  assert.equal(result.status,400);
  assert.match(await result.text(),/unavailable/);
  assert.equal(calls,0);
});
