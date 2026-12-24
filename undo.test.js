import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, realpathSync, writeFileSync, readFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { undoProposal } from './edit.js';
import { createQueue } from './queue.js';

test('undo checks all files, restores originals and persists status', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'undo-')));
  try {
    const file = join(dir, 'queue.json');
    const task = {id:'task', project:dir, agent:'ollama', write:true, status:'completed', targets:['a.js','b.js'], check:'node-check', proposal:{id:'proposal', files:[{target:'a.js',before:'old',after:'new',mode:0o644},{target:'b.js',before:null,after:'created',mode:0o644}]}};
    writeFileSync(file, JSON.stringify({tasks:[task]}));
    writeFileSync(join(dir,'a.js'),'new'); writeFileSync(join(dir,'b.js'),'created');
    chmodSync(join(dir,'a.js'),0o644); chmodSync(join(dir,'b.js'),0o600);
    const queue = createQueue({file,projects:[dir],runAgent:async()=>''});
    assert.throws(() => queue.dispatch({type:'undo',id:'task',proposalId:'wrong'}));
    assert.throws(() => queue.dispatch({type:'undo',id:'task',proposalId:'proposal'}));
    assert.equal(readFileSync(join(dir,'a.js'),'utf8'),'new');
    chmodSync(join(dir,'b.js'),0o644);
    assert.throws(() => undoProposal(task, () => { throw Error('state unavailable'); }), /state unavailable/);
    assert.equal(readFileSync(join(dir,'a.js'),'utf8'),'new');
    assert.equal(readFileSync(join(dir,'b.js'),'utf8'),'created');
    writeFileSync(join(dir,'b.js'),'later work');
    assert.throws(() => queue.dispatch({type:'undo',id:'task',proposalId:'proposal'}));
    assert.equal(readFileSync(join(dir,'b.js'),'utf8'),'later work');
    writeFileSync(join(dir,'b.js'),'created');
    queue.dispatch({type:'undo',id:'task',proposalId:'proposal'});
    assert.equal(readFileSync(join(dir,'a.js'),'utf8'),'old');
    assert.equal(existsSync(join(dir,'b.js')),false);
    assert.equal(JSON.parse(readFileSync(file)).tasks[0].status,'undone');
    assert.throws(() => queue.dispatch({type:'undo',id:'task',proposalId:'proposal'}));
    queue.close();
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
