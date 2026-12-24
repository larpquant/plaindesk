import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue } from './queue.js';
const tick = () => new Promise(resolve => setImmediate(resolve));

test('serializes work, checks memory, cancels and persists privately', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-queue-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json'); let finish; const calls = [];
  const q = createQueue({ file, projects: ['/project'], runAgent: args => { calls.push(args); return new Promise(resolve => { finish = resolve; }); } });
  q.dispatch({ type: 'save', project: '/project', text: 'remember', previous: '' });
  assert.throws(() => q.dispatch({ type: 'save', project: '/project', text: 'bad', previous: '' }));
  q.dispatch({ type: 'run', project: '/project', agent: 'codex', prompt: 'first', context: 'remember' });
  q.dispatch({ type: 'run', project: '/project', agent: 'claude', prompt: 'second', context: '' });
  await tick(); assert.equal(calls.length, 1); assert.match(calls[0].prompt, /Reference memory/);
  finish('done'); await tick(); await tick(); assert.equal(calls.length, 2);
  const running = q.snapshot().tasks[0]; q.dispatch({ type: 'cancel', id: running.id }); assert.equal(calls[1].signal.aborted, true);
  finish('late'); await tick(); await tick(); assert.equal(q.snapshot().tasks[0].status, 'cancelled');
  assert.equal(statSync(file).mode & 0o777, 0o600); assert.equal(JSON.parse(readFileSync(file)).tasks.length, 2);
  q.close();
});

test('restart marks interrupted tasks failed and excludes other projects', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-queue-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json'); writeFileSync(file, JSON.stringify({ memory: { '/other': 'secret' }, tasks: [{ project: '/project', status: 'running' }, { project: '/other', status: 'queued' }] }));
  const q = createQueue({ file, projects: ['/project'], runAgent: () => { throw Error('must not run'); } });
  assert.equal(q.snapshot().tasks.length, 1); assert.equal(q.snapshot().tasks[0].status, 'failed'); assert.deepEqual(q.snapshot().memory, {}); q.close();
});

test('retains hidden projects across allowlist changes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-queue-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');
  const original = JSON.stringify({ memory: { '/hidden': 'private' }, tasks: [{ id: 'old', project: '/hidden', status: 'completed', created: 1 }] });
  writeFileSync(file, original);
  const q = createQueue({ file, projects: ['/visible'], runAgent: async () => '' });
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.deepEqual(q.snapshot().tasks, []);
  q.dispatch({ type: 'save', project: '/visible', text: 'new', previous: '' }); q.close();
  const reopened = createQueue({ file, projects: ['/hidden'], runAgent: async () => '' });
  assert.equal(reopened.snapshot().memory['/hidden'], 'private');
  assert.equal(reopened.snapshot().tasks[0].id, 'old'); reopened.close();
});

function example(t,runAgent){
  const dir=mkdtempSync(join(tmpdir(),'agent-work-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const q=createQueue({file:join(dir,'state.json'),projects:['/a','/b','/a/child'],runAgent});
  const run=opts=>q.dispatch({type:'run',project:'/a',agent:'ollama',prompt:'question',context:'',...opts});
  return {q,run};
}

test('two independent projects overlap but nested roots wait',async t=>{
  const starts=[],finish=[];
  const {q,run}=example(t,({project})=>new Promise(resolve=>{starts.push(project);finish.push(resolve)}));
  run();run({project:'/a/child'});run({project:'/b'});
  assert.deepEqual(starts,['/a','/b']);
  finish[0]('done');await tick();
  assert.deepEqual(starts,['/a','/b','/a/child']);
  finish[1]('ok');finish[2]('ok');await tick();q.close();
});

test('manual replies require a waiting Freebuff task and launch nothing',t=>{
  let calls=0;
  const {q,run}=example(t,()=>calls++);
  const {id,status}=run({agent:'freebuff'}).tasks[0];
  assert.equal(status,'waiting');
  assert.throws(()=>run({agent:'freebuff',workers:['codex']}));
  assert.throws(()=>run({agent:'ollama',write:true}));
  assert.throws(()=>run({agent:'codex',workers:['freebuff']}));
  assert.throws(()=>run({workers:Array(4).fill('ollama')}));
  const action={type:'reply',id,output:'reviewed'};
  assert.equal(q.dispatch(action).tasks[0].status,'completed');
  assert.throws(()=>q.dispatch(action));assert.equal(calls,0);q.close();
});

test('teams preserve long briefs and only the final Codex call writes',async t=>{
  const calls=[];
  const {q,run}=example(t,async args=>{calls.push(args);return calls.length===1?'["review"]':'evidence'});
  const context='x'.repeat(12000);
  q.dispatch({type:'save',project:'/a',text:context,previous:''});
  run({agent:'codex',context,workers:['ollama'],write:true});
  await tick();
  assert.equal(q.snapshot().tasks[0].status,'completed');
  assert.deepEqual(calls.map(c=>c.write),[false,false,true]);
  for(const c of calls)assert.ok(c.prompt.includes(context)&&c.prompt.includes('question'));
  assert.ok(calls[2].prompt.includes('evidence'));q.close();
});

test('concurrent tasks expose independent live output before either finishes',async t=>{
  const pending=[];
  const {q,run}=example(t,({project,onText})=>new Promise(resolve=>{
    onText(project+' one'); onText(' two'); pending.push(resolve);
  }));
  run();run({project:'/b'});
  for(const task of q.snapshot().tasks){
    assert.equal(task.status,'running');
    assert.match(task.logs.map(c=>c.text).join(''),new RegExp(task.project+' one two'));
  }
  pending.forEach(f=>f('finished'));
  await tick();q.close();
});
