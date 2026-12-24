import test from 'node:test';
import assert from 'node:assert/strict';
import { messenger, transport } from './messengers.js';

for (const service of ['telegram','slack','discord']) test(service+' only answers a paired private sender, never calls a tool',async()=>{
  const token = (service==='telegram'?'123456:':'')+'x'.repeat(32);
  const channel = service==='slack'?'D12345678':'123456789123456789';
  const calls = [], runs = [], replies = [];
  const pending = Promise.withResolvers();
  let saved;
  const bot = messenger(service,{
    now:()=>1000,models:async()=>['local'],
    vault:{async set(value){saved=value;},async remove(){saved=null;}},
    run:async opts=>{runs.push(opts);return 'answer';},
    send:async (url,options)=>{
      calls.push({url,options});
      if (url.endsWith('/'+channel)) return Response.json({id:channel,type:1});
      if (url.includes('getUpdates') || url.includes('history?') || url.includes('/messages?')) return pending.promise;
      replies.push(JSON.parse(options.body));
      return Response.json({ok:true});
    }
  });
  const action = {op:'enable',token,channel,model:'local'};
  await assert.rejects(bot(action));
  assert.equal(calls.length,0);
  const state = await bot({...action,consent:true});
  assert.equal(saved.token,token);
  const texts = ['unpaired',state.code,'hello'];
  const result = texts.map((text,i)=>({update_id:i,message:{from:{id:123},chat:{type:'private',id:123},date:2,text}}));
  result.unshift({update_id:0,message:{from:{id:321},chat:{type:'group',id:321},date:2,text:state.code}});
  const messages = texts.map((text,i)=>({text,ts:'2.'+i,user:'U123',content:text,id:String(i),type:0,channel_id:channel,author:{id:'123'},timestamp:new Date(2000).toISOString()})).reverse();
  pending.resolve(Response.json(service==='discord'?messages:{ok:true,result,messages}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(runs.length,1);
  assert.equal(runs[0].prompt,'hello');
  assert.equal(runs[0].agent,'ollama');
  assert.equal(replies.length,2);
  for (const {url,options} of calls) {
    assert.equal(options.redirect,'error');
    assert.equal(url.includes(token),service==='telegram');
    if (service==='telegram') assert.equal(new URL(url).origin,'https://api.telegram.org');
  }
  const status = await bot({op:'status'});
  assert.equal(status.devices.length,1);
  assert.ok(!JSON.stringify(status).includes(token));
  assert.equal((await bot({op:'remove',id:status.devices[0].id})).devices.length,0);
  await bot({op:'disable'});
  assert.equal(saved,null);
});

test('Telegram transport discards errors including the request address',async()=>{
  const bot = transport('telegram','sample',null,async url=>{throw Error(url);},new AbortController().signal);
  await assert.rejects(bot.poll(),error=>!error.message.includes('sample'));
});
