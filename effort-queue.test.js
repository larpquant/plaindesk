import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue } from './queue.js';

const wait = async check => { for (let i = 0; i < 500; i++) { if (check()) return; await new Promise(r => setTimeout(r, 5)); } throw Error('timed out'); };
function setup(t, runAgent) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'effort-queue-'))), project = join(dir, 'project');
  mkdirSync(project); writeFileSync(join(project, 'a.js'), 'export const a = 1\n');
  const q = createQueue({ file: join(dir, 'state.json'), projects: [project], runAgent });
  t.after(() => { q.close(); rmSync(dir, { recursive: true, force: true }); });
  return { q, project };
}

test('quick job applies lead settings to planner and lead, never same-provider worker', async t => {
  const calls = [];
  const {q, project} = setup(t, async args => { calls.push(args); return calls.length === 1 ? '["Investigate"]' : 'done'; });
  q.dispatch({type:'run', project, prompt:'Review', context:'', agent:'claude', workers:['claude'], cloudModel:'claude-sonnet-4-6', effort:'high'});
  await wait(() => q.snapshot().tasks[0].status === 'completed');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(c => [c.cloudModel, c.effort]), [['claude-sonnet-4-6','high'], [undefined,undefined], ['claude-sonnet-4-6','high']]);
  assert.equal(q.snapshot().tasks[0].cloudModel, 'claude-sonnet-4-6');
});

test('project settings survive plan editing and retry, and stay off helpers', async t => {
  const calls = [];
  const {q, project} = setup(t, async args => { calls.push(args); return args.planSize ? '["a.js :: Change a"]' : args.agent === 'codex' ? 'helper finding' : '```js\nexport const a = 2\n```'; });
  q.dispatch({type:'plan', project, goal:'Change a', size:1, agent:'claude', workers:['codex'], cloudModel:'claude-sonnet-4-6', effort:'high'});
  await wait(() => q.snapshot().plans[0].status === 'ready');
  const id = q.snapshot().plans[0].id;
  q.dispatch({type:'planUpdate', id, steps:[{text:'Change the value', files:['a.js']}]});
  q.dispatch({type:'planStart', id});
  await wait(() => q.snapshot().tasks[0]?.status === 'review');
  let task = q.snapshot().tasks[0];
  q.dispatch({type:'reject', id:task.id, proposalId:task.proposal.id});
  await wait(() => q.snapshot().plans[0].status === 'paused');
  q.dispatch({type:'planRetry', id});
  await wait(() => q.snapshot().tasks[0]?.id !== task.id && q.snapshot().tasks[0]?.status === 'review');
  assert.equal(q.snapshot().plans[0].cloudModel, 'claude-sonnet-4-6');
  for (const c of calls) assert.deepEqual([c.cloudModel,c.effort], c.agent === 'claude' ? ['claude-sonnet-4-6','high'] : [undefined,undefined]);
  assert.equal(calls.filter(c => c.agent === 'claude').length, 3);
});

test('cloud selections reject incompatible providers and malformed values', t => {
  const {q, project} = setup(t, async () => 'ok');
  const run = {type:'run', project, prompt:'x', context:'', agent:'ollama'};
  const plan = {type:'plan', project, goal:'x', size:1, agent:'codex'};
  assert.throws(() => q.dispatch({...run, cloudModel:'gpt-6'}), /model and effort/);
  assert.throws(() => q.dispatch({...run, agent:'gemini', effort:'high'}), /model and effort/);
  assert.throws(() => q.dispatch({...plan, effort:'high"bad'}), /model and effort/);
  assert.throws(() => q.dispatch({...plan, cloudModel:42}), /model and effort/);
});
