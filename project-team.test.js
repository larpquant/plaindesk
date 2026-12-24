import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue } from './queue.js';

const wait = async (check, ms = 4000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw Error('timed out'); await new Promise(r => setTimeout(r, 5)); } };
function setup(t, runAgent) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'project-team-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = join(dir, 'app'); mkdirSync(project);
  writeFileSync(join(project, 'a.js'), 'export const a = 1\n');
  const q = createQueue({ file: join(dir, 'state.json'), projects: [project], runAgent });
  t.after(() => q.close());
  return { project, q, path: join(project, 'a.js') };
}

test('mixed project team plans once, delegates in parallel and reviews a lead proposal', async t => {
  const calls = []; let active = 0, maxActive = 0;
  const { project, q, path } = setup(t, async args => {
    calls.push(args);
    if (args.planSize) return JSON.stringify(['a.js :: Change a']);
    if (args.agent !== 'claude') {
      active++; maxActive = Math.max(maxActive, active);
      await new Promise(r => setTimeout(r, 30)); active--;
      return `finding from ${args.agent}`;
    }
    assert.match(args.prompt, /finding from codex/);
    assert.match(args.prompt, /finding from ollama/);
    return '```js\nexport const a = 2\n```';
  });
  q.dispatch({ type: 'plan', project, goal: 'Change a', size: 1, agent: 'claude', claudeLogin:true, workers: ['codex', 'ollama'] });
  await wait(() => q.snapshot().plans[0].status !== 'planning');
  const plan = q.snapshot().plans[0];
  assert.equal(plan.status, 'ready', plan.error);
  assert.equal(calls[0].agent, 'claude'); assert.equal(calls[0].planSize, 1);
  q.dispatch({ type: 'planStart', id: plan.id });
  await wait(() => ['review', 'failed'].includes(q.snapshot().tasks[0]?.status));
  const task = q.snapshot().tasks[0];
  assert.equal(task.status, 'review', task.output);
  assert.equal(calls.filter(c => c.planSize).length, 1);
  assert.equal(maxActive, 2);
  for (const call of calls) assert.equal(call.claudeLogin, call.agent === 'claude' ? true : undefined);
  assert.ok(calls.every(c => c.write === false || c.write === undefined));
  assert.equal(readFileSync(path, 'utf8'), 'export const a = 1\n');
  q.dispatch({ type: 'approve', id: task.id, proposalId: task.proposal.id });
  await wait(() => q.snapshot().tasks[0].status === 'completed');
  assert.equal(readFileSync(path, 'utf8'), 'export const a = 2\n');
  q.dispatch({ type: 'undo', id: task.id, proposalId: task.proposal.id });
  assert.equal(readFileSync(path, 'utf8'), 'export const a = 1\n');
});

test('project teams reject invalid agents, oversized teams and forged plan runs', t => {
  const { project, q } = setup(t, async () => '[]');
  const base = { type: 'plan', project, goal: 'Change a', size: 1 };
  assert.throws(() => q.dispatch({ ...base, agent: 'unknown', workers: [] }));
  assert.throws(() => q.dispatch({ ...base, agent: 'claude', workers: ['codex', 'ollama', 'claude', 'codex'] }));
  assert.throws(() => q.dispatch({ ...base, agent: 'claude', workers: ['unknown'] }));
  assert.throws(() => q.dispatch({ type: 'run', project, agent: 'claude', workers: [], prompt: 'Change a', context: '', write: true, planId: 'forged' }));
});

test('Codex lead receives Claude suggestions and requires fresh approval after a failed check', async t => {
  let drafts = 0;
  const {project, q, path} = setup(t, async args => {
    assert.equal(args.write, false);
    assert.equal(args.model, undefined);
    if (args.planSize) return '["a.js :: Update value"]';
    if (args.agent === 'claude') return 'Use a numeric constant';
    assert.match(args.prompt, /Use a numeric constant/);
    return ++drafts === 1 ? '```js\nconst a = ;\n```' : '```js\nexport const a = 3\n```';
  });
  q.dispatch({type:'plan', project, agent:'codex', workers:['claude'], goal:'Update value', size:1});
  await wait(() => q.snapshot().plans[0].status === 'ready');
  q.dispatch({type:'planStart', id:q.snapshot().plans[0].id});
  const task = () => q.snapshot().tasks[0];
  await wait(() => task()?.status === 'review');
  const approval = {type:'approve', id:task().id, proposalId:task().proposal.id};
  q.dispatch(approval);
  await wait(() => task().status === 'review' && task().attempt === 2);
  assert.throws(() => q.dispatch(approval), /no longer current/);
  q.dispatch({...approval, type:'reject', proposalId:task().proposal.id});
  assert.equal(readFileSync(path,'utf8'), 'export const a = 1\n');
  assert.equal(drafts,2);
});
