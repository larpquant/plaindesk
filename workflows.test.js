// Additional cross-feature regression tests for Plaindesk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, copyFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createQueue } from './queue.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const wait = async (check, ms = 3000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw Error('timed out'); await sleep(5); } };
const code = '```js\nexport const alpha = 1\n```';

function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-flow-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, project: join(dir, 'app'), file: join(dir, 'state.json') };
}
function withSource(s) {
  mkdirSync(s.project);
  writeFileSync(join(s.project, 'a.js'), 'export const a = 1\n');
}

test('a chat reply feeds a task and saved memory carries into a reopened queue', async t => {
  const s = setup(t), calls = [];
  const runAgent = async args => { calls.push(args); return args.messages ? 'Add a health check endpoint' : 'Done: /health added'; };
  const q = createQueue({ file: s.file, projects: [s.project], runAgent });
  q.dispatch({ type: 'chat', project: s.project, prompt: 'What should I build next?' });
  await wait(() => q.snapshot().chats[0].status === 'ready');
  const idea = q.snapshot().chats[0].messages.at(-1).content;
  assert.equal(idea, 'Add a health check endpoint');
  q.dispatch({ type: 'run', agent: 'ollama', project: s.project, prompt: idea, context: '' });
  await wait(() => q.snapshot().tasks[0].status === 'completed');
  assert.equal(calls.at(-1).prompt, idea, 'empty context must not add a memory wrapper');
  const result = q.snapshot().tasks[0].output;
  q.dispatch({ type: 'save', project: s.project, previous: '', text: result });
  q.close();

  const r = createQueue({ file: s.file, projects: [s.project], runAgent });
  assert.equal(r.snapshot().memory[s.project], result);
  assert.equal(r.snapshot().chats[0].messages.length, 2);
  assert.throws(() => r.dispatch({ type: 'run', agent: 'ollama', project: s.project, prompt: 'x', context: 'stale notes' }), /Invalid run/);
  assert.throws(() => r.dispatch({ type: 'save', project: s.project, previous: '', text: 'x' }), /stale/);
  r.dispatch({ type: 'run', agent: 'ollama', project: s.project, prompt: 'Write tests for it', context: result });
  await wait(() => r.snapshot().tasks[0].status === 'completed');
  assert.match(calls.at(-1).prompt, /Reference memory[\s\S]*Done: \/health added[\s\S]*Task:\nWrite tests for it/);
  r.close();
});

test('plan draft is edited, reviewed without touching disk, approved and finished', async t => {
  const s = setup(t), prompts = [];
  withSource(s);
  const q = createQueue({ file: s.file, projects: [s.project], runAgent: async args => {
    if (args.planSize) return JSON.stringify(['a.js :: Original']);
    prompts.push(args.prompt);
    return code;
  } });
  q.dispatch({ type: 'plan', project: s.project, goal: 'Rename a to alpha', size: 1 });
  await wait(() => q.snapshot().plans[0].status !== 'planning');
  const plan = q.snapshot().plans[0];
  assert.equal(plan.status, 'ready', plan.error);
  assert.equal(plan.steps[0].text, 'Original');
  q.dispatch({ type: 'planUpdate', id: plan.id, steps: [{ text: 'Rename a to alpha', files: ['a.js'] }] });
  q.dispatch({ type: 'planStart', id: plan.id });
  await wait(() => q.snapshot().tasks[0]?.status === 'review');
  assert.match(prompts.at(-1), /Now do step 1 of 1: Rename a to alpha/);
  assert.ok(prompts.every(p => !/: Original\n/.test(p)));
  assert.equal(readFileSync(join(s.project, 'a.js'), 'utf8'), 'export const a = 1\n');
  assert.equal(q.snapshot().plans[0].steps[0].status, 'review');
  const task = q.snapshot().tasks[0];
  q.dispatch({ type: 'approve', id: task.id, proposalId: task.proposal.id });
  await wait(() => q.snapshot().plans[0].status === 'done');
  assert.equal(q.snapshot().tasks[0].status, 'completed');
  assert.equal(q.snapshot().plans[0].steps[0].status, 'done');
  assert.equal(readFileSync(join(s.project, 'a.js'), 'utf8'), 'export const alpha = 1\n');
  q.close();
});

test('cancelling mid-run aborts the provider, ignores its late result and frees the project', async t => {
  const s = setup(t), signals = [];
  let release;
  const q = createQueue({ file: s.file, projects: [s.project], runAgent: args => {
    signals.push(args.signal);
    return signals.length === 1 ? new Promise(r => { release = r; }) : Promise.resolve('second done');
  } });
  q.dispatch({ type: 'run', agent: 'ollama', project: s.project, prompt: 'first', context: '' });
  await wait(() => signals.length === 1);
  q.dispatch({ type: 'run', agent: 'ollama', project: s.project, prompt: 'second', context: '' });
  const find = p => q.snapshot().tasks.find(x => x.prompt === p);
  assert.equal(find('second').status, 'queued');
  q.dispatch({ type: 'cancel', id: find('first').id });
  assert.equal(signals[0].aborted, true);
  assert.equal(find('first').status, 'cancelled');
  release('late result');
  await wait(() => find('second').status === 'completed');
  assert.equal(find('second').output, 'second done');
  assert.equal(find('first').status, 'cancelled');
  assert.notEqual(find('first').output, 'late result');
  const saved = JSON.parse(readFileSync(s.file, 'utf8')).tasks.find(x => x.prompt === 'first');
  assert.equal(saved.status, 'cancelled');
  q.close();
});

test('a restart during a plan step pauses the plan and retry starts a fresh task', async t => {
  const s = setup(t);
  withSource(s);
  let held = 0;
  const q = createQueue({ file: s.file, projects: [s.project], runAgent: args => args.planSize
    ? Promise.resolve(JSON.stringify(['a.js :: Rename a to alpha']))
    : (held++, new Promise((_, no) => args.signal.addEventListener('abort', () => no(Error('aborted'))))) });
  q.dispatch({ type: 'plan', project: s.project, goal: 'Rename a', size: 1 });
  await wait(() => q.snapshot().plans[0].status === 'ready');
  const id = q.snapshot().plans[0].id;
  q.dispatch({ type: 'planStart', id });
  await wait(() => held === 1);
  const old = q.snapshot().tasks[0].id;
  // Simulate a crash: copy the on-disk state while the step is still running.
  const copy = join(s.dir, 'crash', 'state.json');
  mkdirSync(dirname(copy));
  copyFileSync(s.file, copy);
  assert.equal(JSON.parse(readFileSync(copy, 'utf8')).tasks[0].status, 'running');
  q.close();
  await sleep(30);

  const calls = [];
  const r = createQueue({ file: copy, projects: [s.project], runAgent: async args => { calls.push(args); return code; } });
  try {
    const task = r.snapshot().tasks[0];
    assert.equal(task.status, 'failed');
    assert.match(task.output, /Interrupted/);
    const plan = r.snapshot().plans[0];
    assert.equal(plan.status, 'paused', 'plan should pause right after restart, not stay working');
    assert.equal(plan.steps[0].status, 'failed');
    await sleep(30);
    assert.equal(calls.length, 0, 'restart must not call providers by itself');
    r.dispatch({ type: 'planRetry', id });
    await wait(() => r.snapshot().tasks[0].status === 'review');
    const fresh = r.snapshot().tasks[0];
    assert.notEqual(fresh.id, old);
    assert.equal(r.snapshot().plans[0].steps[0].taskId, fresh.id);
    assert.equal(readFileSync(join(s.project, 'a.js'), 'utf8'), 'export const a = 1\n');
  } finally {
    r.close();
    await sleep(20);
  }
});

import { folderRegistry } from './folders.js';

test('only a native folder choice adds a project and it survives restart', async t => {
  const s = setup(t);
  withSource(s);
  const file = join(s.dir,'config','projects.json');
  const registry = folderRegistry(file, async () => s.project);
  const q = createQueue({file:s.file,projects:[],runAgent:async()=>''});
  t.after(()=>q.close());
  assert.throws(()=>q.dispatch({type:'pickFolder',project:s.project}));
  assert.throws(()=>q.dispatch({type:'save',project:s.project,text:'x',previous:''}));
  q.addProject(await registry.pick());
  q.addProject(await registry.pick());
  q.dispatch({type:'save',project:s.project,text:'x',previous:''});
  assert.deepEqual(q.snapshot().projects,[s.project]);
  assert.deepEqual(folderRegistry(file).labels,{[s.project]:'app'});
  assert.equal(await folderRegistry(file,async()=>null).pick(),null);
  await assert.rejects(folderRegistry(file,async()=>'/').pick(),/project folder/);
});

test('web consent covers one message, and one project including its review steps',async t=>{
  const s=setup(t), calls=[];
  withSource(s);
  const q=createQueue({file:s.file,projects:[s.project],runAgent:async a=>{
    calls.push([a.agent,!!a.web]);
    if(a.planSize)return '["a.js :: Add alpha"]';
    return code;
  }});
  t.after(()=>q.close());
  const chat={type:'chat',project:s.project,agent:'codex',prompt:'look up'};
  q.dispatch({...chat,web:true});
  await wait(()=>q.snapshot().chats[0].status==='ready');
  q.dispatch({...chat,id:q.snapshot().chats[0].id});
  await wait(()=>q.snapshot().chats[0].status==='ready');
  assert.deepEqual(calls,[['codex',true],['codex',false]]);
  calls.length=0;
  q.dispatch({type:'plan',agent:'claude',workers:['codex'],project:s.project,goal:'Add alpha',size:1,web:true});
  await wait(()=>q.snapshot().plans[0].status==='ready');
  q.dispatch({type:'planStart',id:q.snapshot().plans[0].id});
  await wait(()=>q.snapshot().tasks[0]?.status==='review');
  assert.ok(calls.some(([agent])=>agent==='codex'));
  assert.ok(calls.every(([,web])=>web));
});
