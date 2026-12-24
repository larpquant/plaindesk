import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {createQueue} from './queue.js';
import {runAgent} from './runner.js';
const project=realpathSync(mkdtempSync(join(tmpdir(),'repository-smoke-')));
const queue=createQueue({projects:[project],file:join(project,'.state.json'),runAgent});
const original="import { rate } from './rules.mjs';\nexport const courierFee = weight => weight + rate;\n";
const rules='export const rate = 37;\n';
const run=opts=>queue.dispatch({type:'run',agent:'ollama',project,context:'',searchRepo:true,...opts});
async function wait(status){
  for(let i=0;i<600;i++){
    const task=queue.snapshot().tasks[0];
    if(task.status===status)return task;
    if(task.status==='failed')throw Error(task.output);
    await new Promise(r=>setTimeout(r,250));
  }
  throw Error('Timed out');
}
try {
  writeFileSync(join(project,'rules.mjs'),rules);
  writeFileSync(join(project,'delivery.mjs'),original);
  writeFileSync(join(project,'other.py'),'def unrelated(): return 8');
  run({prompt:'What numeric rate does courierFee import and which file defines it? Answer briefly.'});
  const answer=await wait('completed');
  console.log(answer.output);
  assert.match(answer.output,/\b37\b/);
  assert.match(answer.output,/rules\.mjs/);
  run({prompt:'Fix courierFee to multiply weight by the imported rate instead of adding. Keep the import and arrow function.',write:true,targets:['delivery.mjs'],check:'node-check'});
  const draft=await wait('review');
  assert.ok(draft.repository.matches.some(m=>m.path==='rules.mjs'&&m.text.includes('37')));
  assert.equal(draft.proposal.files.length,1);
  assert.equal(readFileSync(join(project,'delivery.mjs'),'utf8'),original);
  console.log(draft.proposal.files[0].after);
  assert.match(draft.proposal.files[0].after,/weight\s*\*\s*rate/);
  queue.dispatch({type:'approve',id:draft.id,proposalId:draft.proposal.id});
  await wait('completed');
  assert.equal(readFileSync(join(project,'rules.mjs'),'utf8'),rules);
  console.log('Dependency lookup, review and single-target syntax check passed.');
} finally {queue.close();rmSync(project,{recursive:true,force:true});}
