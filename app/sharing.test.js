import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { createSecureContext } from 'node:tls';
import { pairing, remoteService } from './sharing.js';

test('codes expire, lock after five attempts and revocation cancels work', async () => {
  let now = 0;
  const gate = pairing('model', ({signal})=>new Promise(resolve=>signal.addEventListener('abort',()=>resolve('late'))),()=>now);
  const old = gate.issue();
  now += 300001;
  assert.throws(()=>gate.pair(old,'first'));
  const code = gate.issue();
  for (let i=0;i<5;i++) assert.throws(()=>gate.pair('wrong','unknown'));
  assert.throws(()=>gate.issue());
  assert.throws(()=>gate.pair(code,'unknown'));
  now += 300001;
  const device = gate.pair(gate.issue(),'tablet');
  const work = gate.ask(device,'message');
  gate.remove(gate.list()[0].id);
  await assert.rejects(work);
  await assert.rejects(gate.ask(device,'message'));
});

test('private HTTPS listener is opt-in, isolated, paired and removable',async()=>{
  let handler, closed, calls = 0;
  const address = '192.168.1.2', host = address+':4000', origin = 'https://'+host;
  const remote = remoteService({ips:()=>[address],models:async()=>['local'],
    run:async opts=>{ calls++; assert.equal(opts.agent,'ollama'); assert.equal(opts.write,undefined); return opts.prompt; },
    listen(tls,handle) {
      createSecureContext(tls);
      handler = handle;
      return Object.assign(new EventEmitter(),{listen(port,ip,done){assert.equal(ip,address);done();},address:()=>({port:4000}),close(){closed=true;},closeAllConnections(){}});
    }});
  const enable = {op:'enable',model:'local',address};
  await assert.rejects(remote(enable));
  await assert.rejects(remote({...enable,address:'0.0.0.0',consent:true}));
  assert.equal(handler,undefined);
  const {code,url} = await remote({...enable,consent:true});
  assert.equal(url,origin);
  const request = (path,body,headers={})=>new Promise(resolve=>{
    const req = Object.assign(Readable.from([JSON.stringify(body)]),{url:path,method:'POST',headers:{host,origin,'content-type':'application/json',...headers}});
    handler(req,{writeHead(status){this.status=status;return this;},end(body){resolve({status:this.status,...JSON.parse(body)});}});
  });
  const pair = {code,name:'tablet'};
  assert.equal((await request('/pair',pair,{origin:'null'})).status,403);
  const {token} = await request('/pair',pair);
  assert.ok(token);
  assert.equal((await request('/pair',pair)).status,403);
  const headers = {authorization:'Bearer '+token}, body = {prompt:'test'};
  assert.equal((await request('/api/workspace',body,headers)).status,403);
  assert.equal((await request('/ask',body)).status,403);
  assert.equal((await request('/ask',body,headers)).answer,'test');
  const state = await remote({op:'status'});
  assert.ok(!JSON.stringify(state).includes(token));
  await remote({op:'remove',id:state.devices[0].id});
  assert.equal((await request('/ask',body,headers)).status,403);
  await remote({op:'disable'});
  assert.equal(calls,1);
  assert.ok(closed);
});
