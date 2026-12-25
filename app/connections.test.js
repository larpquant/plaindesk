import test from 'node:test';
import assert from 'node:assert/strict';
import { providerService, keychain } from './connections.js';

const key = 'test-only-placeholder';
const save = { op:'save', key, consent:true, model:'example/test', base:'https://service.invalid/v1', kind:'openai' };
function storage() {
  let state;
  return { get:async()=>state, set:async v=>{state=v;}, remove:async()=>{state=null;} };
}
test('Keychain command keeps secrets out of argv and verifies save and removal', async () => {
  let saved = '';
  const vault = keychain('example',async (args,stdin) => {
    assert.ok(!args.join(' ').includes(key));
    if (stdin) saved = stdin.trim().split(' ').at(-1);
    if (args[0] === 'delete-generic-password') saved = '';
    return saved;
  });
  await vault.set({key});
  assert.deepEqual(await vault.get(),{key});
  await vault.remove();
  assert.equal(await vault.get(),null);
});
for (const kind of ['openai','anthropic']) test(kind + ' only sends explicit text to the selected service, no redirects or key disclosure', async () => {
  const calls = [];
  const service = providerService(storage(), async (url,options) => {
    calls.push({url,options});
    return Response.json(kind === 'openai' ? {choices:[{message:{content:'answer'}}]} : {content:[{type:'text',text:'answer'}]});
  });
  const chat = {op:'chat',messages:[{role:'user',content:'Hello',tools:['shell']}]};
  await assert.rejects(service(chat));
  for (const invalid of [{consent:false},{base:'http://example.invalid'},{base:'https://service.invalid/?token=test'},{key:''}])
    await assert.rejects(service({...save,...invalid}));
  const config = await service({...save,kind});
  assert.ok(!JSON.stringify(config).includes(key));
  assert.deepEqual(await service({op:'status'}),config);
  assert.equal(calls.length,0);
  assert.equal((await service({...chat,id:config.id})).answer,'answer');
  const {url,options} = calls[0];
  assert.equal(url,save.base + (kind === 'openai' ? '/chat/completions':'/messages'));
  assert.equal(options.redirect,'error');
  assert.equal(options.headers[kind === 'openai'?'Authorization':'x-api-key'],kind === 'openai'?'Bearer '+key:key);
  assert.deepEqual(JSON.parse(options.body).messages,[{role:'user',content:'Hello'}]);
  await service({op:'remove'});
  await assert.rejects(service({...chat,id:config.id}));
  assert.equal(calls.length,1);
});
test('never forwards provider errors or reflected credentials',async () => {
  const service = providerService(storage(), async () => { throw Error(key); });
  const {id} = await service(save);
  await assert.rejects(service({id,op:'chat',messages:[{role:'user',content:'hi'}]}),err=>!err.message.includes(key));
});

import { crc32, deflateSync } from 'node:zlib';
import { png } from './pictures.js';
test('paid pictures require consent and validate every PNG before preview or editing', async()=>{
  const chunk = (type,bytes)=>{
    const data = Buffer.concat([Buffer.alloc(4),Buffer.from(type),bytes,Buffer.alloc(4)]);
    data.writeUInt32BE(bytes.length);
    data.writeUInt32BE(crc32(data.subarray(4,-4)),data.length-4);
    return data;
  };
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.from('00000001000000010806000000','hex')),
    chunk('IDAT',deflateSync(Buffer.alloc(5))),chunk('IEND',Buffer.alloc(0))]);
  const source = bytes.toString('base64');
  assert.deepEqual(png(source),bytes);
  assert.throws(()=>png(source.slice(0,-4)));
  const calls = [];
  const service = providerService(storage(),async (url,options)=>{
    calls.push({url,options});
    return Response.json({data:[{b64_json:source},{b64_json:source}]});
  });
  const {id} = await service(save);
  const action = {op:'image',id,prompt:'a shape',model:'sample',count:2};
  await assert.rejects(service(action));
  await assert.rejects(service({...action,consent:true,source:'bad'}));
  assert.equal(calls.length,0);
  assert.deepEqual((await service({...action,consent:true})).images,[source,source]);
  await service({...action,consent:true,source});
  assert.equal(calls[0].url,save.base+'/images/generations');
  assert.equal(calls[1].url,save.base+'/images/edits');
  assert.equal(calls[1].options.body.get('image').size,bytes.length);
});

test('a model name may start with @, as Cloudflare names them', async () => {
  let kept;
  const service = providerService({ set: async v => { kept = v; }, get: async () => kept, remove: async () => {} }, async () => { throw Error(); });
  await service({ op: 'save', key: 'made-up', kind: 'openai', model: '@cf/meta/llama-3', base: 'https://example.com/v1', consent: true });
  assert.equal(kept.model, '@cf/meta/llama-3');
});
