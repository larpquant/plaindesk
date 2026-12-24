import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import { acpService, installedACP } from './acp.js';

test('installed ACP tool requires consent, handles text, denies permissions and filesystem calls',async () => {
  assert.equal(installedACP('.').size,0);
  const calls = [];
  const service = acpService(()=>new Map([['example',{file:'/example',args:['acp']}]]),(file,args,options)=>{
    assert.equal(file,'/usr/bin/sandbox-exec');
    assert.ok(args.some(arg=>arg.includes('deny file-write')));
    assert.equal(options.shell,false);
    const child = Object.assign(new EventEmitter(), {stdin:new PassThrough(),stdout:new PassThrough()});
    const reply = data => child.stdout.write(JSON.stringify(data)+'\n');
    child.stdin.on('data',chunk=>{
      const data = JSON.parse(chunk.toString());
      calls.push(data);
      setImmediate(()=>{
        if(data.id===1) reply({id:1,result:{protocolVersion:1}});
        if(data.id===2) reply({id:2,result:{sessionId:'a'}});
        if(data.id===3) {
          reply({id:9,method:'session/request_permission',params:{}});
          reply({id:10,method:'fs/write_text_file',params:{}});
          reply({method:'session/update',params:{sessionId:'a',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'hello'}}}});
          reply({id:3,result:{stopReason:'end_turn'}});
        }
      });
    });
    return child;
  });
  const action = {op:'run',name:'example',prompt:'hi',project:'/work'};
  await assert.rejects(service(action,['/work']));
  await assert.rejects(service({...action,consent:true,name:'other'},['/work']));
  assert.deepEqual(await service({...action,consent:true},['/work']),{answer:'hello'});
  assert.equal(calls[3].result.outcome.outcome,'cancelled');
  assert.equal(calls[4].error.code,-32601);
});
