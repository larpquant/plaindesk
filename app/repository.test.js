import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync, rmSync, linkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rankSources, repositoryContext, withRepository } from './repository.js';
import { createQueue } from './queue.js';

function setup(t){
  const project=realpathSync(mkdtempSync(join(tmpdir(),'repo-context-')));
  t.after(()=>rmSync(project,{recursive:true,force:true}));
  const put=(path,source)=>writeFileSync(join(project,path),source);
  put('api.js',"import { units } from './value.js';\nexport function invoiceTotal(x){return x*units}");
  put('value.js','export const units=783;');
  put('view.tsx',"import { invoiceTotal } from './api'");
  return {project,put};
}

test('finds definitions, callers and dependencies without adding unrelated files',async t=>{
  const {project,put}=setup(t);
  put('unrelated.py','another = True');
  const r=await repositoryContext(project,'How does invoiceTotal work?');
  assert.equal(r.matches[0].path,'api.js');
  assert.deepEqual(new Set(r.matches.map(m=>m.path)),new Set(['api.js','value.js','view.tsx']));
  assert.match(withRepository('question',r),/783/);
  assert.equal((await repositoryContext(project,'zznonexistent')).matches.length,0);
  put('value.js','export const units=829;');
  const next=await repositoryContext(project,'fix',['api.js']);
  assert.match(withRepository('fix',next),/829/);
  assert.ok(next.matches.some(m=>m.reason==='Imports api.js'));
});

test('ignores ignored and hard-linked files, supports abort',async t=>{
  const {project,put}=setup(t);
  execFileSync('git',['init','-q'],{cwd:project});
  put('.gitignore','ignored.js\n');
  put('ignored.js','const invoiceTotal=102;');
  put('linked.py','invoiceTotal=103');
  linkSync(join(project,'linked.py'),join(project,'duplicate.py'));
  const r=await repositoryContext(project,'invoiceTotal');
  assert.equal(r.count,3);
  await assert.rejects(repositoryContext(project,'invoiceTotal',[],AbortSignal.abort()),{name:'AbortError'});
});

test('limits context and shows exact location deep in a file',()=>{
  const sources=new Map(Array.from({length:20},(_,i)=>['m'+i+'.js','// before\n'.repeat(500)+'function makeInvoice(){}\n'+'// after\n'.repeat(200)]));
  const matches=rankSources(sources,'makeInvoice');
  assert.equal(matches.length,6);
  assert.ok(matches.every(m=>m.line===498&&m.text.includes('makeInvoice')));
  assert.ok(withRepository('task',{matches}).length<6300);
});

test('search is opt-in and cannot be routed to external workers',async t=>{
  const {project}=setup(t);
  const calls=[];
  const queue=createQueue({projects:[project],file:join(project,'.queue.json'),runAgent:async args=>{calls.push(args.prompt);return 'ok'}});
  const run=opts=>queue.dispatch({type:'run',agent:'ollama',project,prompt:'invoiceTotal',context:'',...opts});
  assert.throws(()=>run({searchRepo:true,workers:['gemini']}));
  assert.throws(()=>run({searchRepo:true,agent:'codex'}));
  assert.throws(()=>run({searchRepo:'yes'}));
  run({});
  run({searchRepo:true});
  for(let i=0;i<200&&calls.length<2;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(calls[0],'invoiceTotal');
  assert.match(calls[1],/units=783/);
  assert.ok(queue.snapshot().tasks[0].repository);
  queue.close();
});
