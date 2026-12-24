import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue } from './queue.js';
const wait = async (check, ms = 2000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw Error('timed out'); await new Promise(r => setTimeout(r, 5)); } };

function setup(t, runAgent) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-plan-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = join(dir, 'app');
  return { dir, project, file: join(dir, 'state.json'), runAgent };
}

test('chat keeps history, streams a reply, uses the chosen model and can be deleted', async t => {
  const calls = [];
  const s = setup(t);
  const q = createQueue({ file: s.file, projects: ['/project'], runAgent: async args => { calls.push(args); args.onText('Hel'); args.onText('lo'); return 'Hello'; } });
  q.dispatch({ type: 'chat', project: '/project', model: 'qwen3.5:4b', prompt: 'hi' });
  await wait(() => q.snapshot().chats[0].status === 'ready');
  const id = q.snapshot().chats[0].id;
  q.dispatch({ type: 'chat', id, model: 'qwen2.5-coder:1.5b', prompt: 'again' });
  await wait(() => q.snapshot().chats[0].status === 'ready');
  const c = q.snapshot().chats[0];
  assert.deepEqual(c.messages.map(m => m.role + ':' + m.content), ['user:hi', 'assistant:Hello', 'user:again', 'assistant:Hello']);
  assert.equal(c.messages[3].model, 'qwen2.5-coder:1.5b');
  assert.equal(calls[1].model, 'qwen2.5-coder:1.5b');
  assert.deepEqual(calls[1].messages.map(m => m.content), ['hi', 'Hello', 'again']);
  assert.equal(JSON.parse(readFileSync(s.file, 'utf8')).chats.length, 1);
  q.dispatch({ type: 'deleteChat', id });
  assert.equal(q.snapshot().chats.length, 0);
});

test('stopping a chat keeps the partial reply; a failed reply is reported', async t => {
  const s = setup(t);
  let fail = false;
  const q = createQueue({ file: s.file, projects: ['/project'], runAgent: args => new Promise((resolve, reject) => {
    if (fail) return reject(Error('Ollama is not running'));
    args.onText('partial'); args.signal.addEventListener('abort', () => reject(Error('cancelled')));
  }) });
  q.dispatch({ type: 'chat', project: '/project', prompt: 'long one' });
  const id = q.snapshot().chats[0].id;
  assert.throws(() => q.dispatch({ type: 'chat', id, prompt: 'too soon' }), /Wait/);
  assert.throws(() => q.dispatch({ type: 'deleteChat', id }), /Stop/);
  q.dispatch({ type: 'stopChat', id });
  await wait(() => q.snapshot().chats[0].status === 'ready');
  assert.match(q.snapshot().chats[0].messages[1].content, /partial[\s\S]*Stopped/);
  fail = true;
  q.dispatch({ type: 'chat', id, prompt: 'next' });
  await wait(() => q.snapshot().chats[0].status === 'failed');
  assert.equal(q.snapshot().chats[0].error, 'Ollama is not running');
  assert.equal(q.snapshot().chats[0].messages.at(-1).content, 'next');
});

test('project mode plans, waits for approval, runs steps in order and pauses on rejection', async t => {
  const fs = await import('node:fs');
  const s = setup(t);
  fs.mkdirSync(s.project);
  writeFileSync(join(s.project, 'a.js'), 'export const a = 1\n');
  writeFileSync(join(s.project, 'b.js'), 'export const b = 2\n');
  const prompts = [];
  const q = createQueue({ file: s.file, projects: [s.project], runAgent: async args => {
    prompts.push(args);
    if (args.planSize) return JSON.stringify(['a.js :: Rename a to alpha', './b.js, missing.js :: Use alpha in b']);
    const target = args.prompt.match(/Only edit (\S+?)\. /)[1];
    return '```js\nexport const ' + (target === 'a.js' ? 'alpha = 1' : 'b = 3') + '\n```';
  } });
  assert.throws(() => q.dispatch({ type: 'plan', project: s.project, goal: 'x', check: 'node-test' }), /goal/);
  q.dispatch({ type: 'plan', project: s.project, goal: 'Rename a to alpha everywhere', size: 2, model: 'qwen3.5:4b' });
  await wait(() => q.snapshot().plans[0].status !== 'planning');
  let plan = q.snapshot().plans[0];
  assert.equal(plan.status, 'ready', plan.error);
  assert.equal(prompts[0].planSize, 2);
  assert.equal(prompts[0].model, 'qwen3.5:4b');
  // New files are allowed in a plan step (missing.js is created when that step is approved).
  assert.deepEqual(plan.steps.map(x => x.files), [['a.js'], ['b.js', 'missing.js']]);
  assert.equal(plan.steps[1].text, 'Use alpha in b');
  q.dispatch({ type: 'planUpdate', id: plan.id, steps: [plan.steps[0], { text: 'Use alpha in b', files: ['b.js'] }] });
  q.dispatch({ type: 'planStart', id: plan.id });
  await wait(() => q.snapshot().tasks[0]?.status === 'review');
  let task = q.snapshot().tasks[0];
  assert.equal(task.planId, plan.id);
  assert.equal(task.title, 'Step 1 of 2: Rename a to alpha');
  assert.equal(task.model, 'qwen3.5:4b');
  assert.equal(q.snapshot().plans[0].steps[0].status, 'review');
  q.dispatch({ type: 'approve', id: task.id, proposalId: task.proposal.id });
  await wait(() => q.snapshot().plans[0].steps[0].status === 'done' && q.snapshot().tasks[0].status === 'review');
  assert.equal(readFileSync(join(s.project, 'a.js'), 'utf8'), 'export const alpha = 1\n');
  assert.match(q.snapshot().tasks[0].prompt, /Earlier steps:\n1\. Rename a to alpha \(done\)/);
  task = q.snapshot().tasks[0];
  q.dispatch({ type: 'reject', id: task.id, proposalId: task.proposal.id });
  plan = q.snapshot().plans[0];
  assert.equal(plan.status, 'paused');
  assert.match(plan.error, /rejected/);
  q.dispatch({ type: 'planSkip', id: plan.id });
  assert.equal(q.snapshot().plans[0].status, 'done');
  assert.equal(readFileSync(join(s.project, 'b.js'), 'utf8'), 'export const b = 2\n');
  q.dispatch({ type: 'planDelete', id: plan.id });
  assert.equal(q.snapshot().plans.length, 0);
});

test('a plan step that names no valid file cannot start, and stop cancels planning', async t => {
  const fs = await import('node:fs');
  const s = setup(t);
  fs.mkdirSync(s.project);
  writeFileSync(join(s.project, 'a.js'), 'export const a = 1\n');
  let hold;
  const q = createQueue({ file: s.file, projects: [s.project], runAgent: args => hold ? new Promise((_, reject) => args.signal.addEventListener('abort', () => reject(Error('x')))) : Promise.resolve(JSON.stringify(['Do something vague'])) });
  q.dispatch({ type: 'plan', project: s.project, goal: 'Improve it', size: 1 });
  await wait(() => q.snapshot().plans[0].status === 'ready');
  const id = q.snapshot().plans[0].id;
  assert.deepEqual(q.snapshot().plans[0].steps[0].files, []);
  assert.throws(() => q.dispatch({ type: 'planStart', id }), /Step 1/);
  hold = true;
  q.dispatch({ type: 'plan', project: s.project, goal: 'Another', size: 1 });
  const second = q.snapshot().plans[0].id;
  q.dispatch({ type: 'planStop', id: second });
  await new Promise(r => setTimeout(r, 30));
  assert.equal(q.snapshot().plans[0].status, 'stopped');
});

test('chat can switch to a command-line assistant, which gets the conversation as text', async t => {
  const calls = [];
  const s = setup(t);
  const q = createQueue({ file: s.file, projects: ['/project'], runAgent: async args => { calls.push(args); return args.agent === 'claude' ? 'From Claude' : 'From Qwen'; } });
  q.dispatch({ type: 'chat', project: '/project', model: 'qwen3.5:4b', prompt: 'hi' });
  await wait(() => q.snapshot().chats[0].status === 'ready');
  const id = q.snapshot().chats[0].id;
  assert.throws(() => q.dispatch({ type: 'chat', id, agent: 'claude', model: 'qwen3.5:4b', prompt: 'x' }), /Choose/);
  assert.throws(() => q.dispatch({ type: 'chat', id, agent: 'gpt', prompt: 'x' }), /Choose/);
  q.dispatch({ type: 'chat', id, agent: 'claude', prompt: 'and you?' });
  await wait(() => q.snapshot().chats[0].status === 'ready');
  assert.equal(calls[1].agent, 'claude');
  assert.equal(calls[1].messages, undefined);
  assert.match(calls[1].prompt, /User: hi\n\nYou: From Qwen\n\nUser: and you\?/);
  const last = q.snapshot().chats[0].messages.at(-1);
  assert.deepEqual([last.content, last.model], ['From Claude', 'Claude Code']);
});

test('chat passes the chosen online model and effort, and a side-by-side pair stops and deletes together', async t => {
  const calls = [];
  const s = setup(t);
  const q = createQueue({ file: s.file, projects: ['/project'], runAgent: async args => { calls.push(args); return args.agent === 'claude' ? 'From Claude' : 'From Codex'; } });
  assert.throws(() => q.dispatch({ type: 'chat', project: '/project', agent: 'ollama', model: 'qwen3.5:4b', effort: 'high', prompt: 'x' }), /model and effort/);
  assert.throws(() => q.dispatch({ type: 'chat', project: '/project', agent: 'claude', cloudModel: 'opus; rm', prompt: 'x' }), /model and effort/);
  assert.throws(() => q.dispatch({ type: 'chat', project: '/project', agent: 'claude', pair: 'x', prompt: 'x' }), /side-by-side/);
  assert.throws(() => q.dispatch({ type: 'chat', project: '/project', agent: 'gemini', cloudModel: 'auto', effort: 'high', prompt: 'x' }), /model and effort/);
  const pair = 'pair-12345678';
  q.dispatch({ type: 'chat', project: '/project', agent: 'claude', cloudModel: 'opus', effort: 'high', pair, prompt: 'hi' });
  q.dispatch({ type: 'chat', project: '/project', agent: 'codex', cloudModel: 'gpt-6.3-astra', effort: 'low', pair, prompt: 'hi' });
  await wait(() => q.snapshot().chats.every(c => c.status === 'ready'));
  const byAgent = Object.fromEntries(calls.map(c => [c.agent, c]));
  assert.deepEqual([byAgent.claude.cloudModel, byAgent.claude.effort], ['opus', 'high']);
  assert.deepEqual([byAgent.codex.cloudModel, byAgent.codex.effort], ['gpt-6.3-astra', 'low']);
  const chats = q.snapshot().chats;
  assert.deepEqual(chats.map(c => c.messages.at(-1).model).sort(), ['Claude Code · opus · high', 'Codex · gpt-6.3-astra · low']);
  q.dispatch({ type: 'deleteChat', id: chats[0].id });
  assert.equal(q.snapshot().chats.length, 0);
  q.close();
});

test('paired chat validates both requests before launching and keeps both histories in sync', async t => {
  const calls = [];
  const q = createQueue({ file: setup(t).file, projects: ['/project'], runAgent: async a => { calls.push(a.agent); return 'ok'; } });
  const sends = ['claude','codex'].map(agent => ({ type:'chat', project:'/project', pair:'dual-test', agent, prompt:'first' }));
  const send = sends => q.dispatch({type:'chatPair', sends});
  assert.throws(() => send([sends[0], {...sends[1],agent:'missing'}]));
  assert.equal(q.snapshot().chats.length,0);
  assert.deepEqual(calls,[]);
  send(sends);
  await wait(() => q.snapshot().chats.every(c => c.status==='ready'));
  const next = q.snapshot().chats.map(({agent,id}) => ({type:'chat',agent,id,prompt:'again'}));
  assert.throws(() => send([next[0], {...next[1],id:'missing'}]));
  assert.deepEqual(q.snapshot().chats.map(c => c.messages.length),[2,2]);
  assert.deepEqual(calls,['claude','codex']);
  send(next);
  await wait(() => q.snapshot().chats.every(c => c.status==='ready'));
  assert.deepEqual(q.snapshot().chats.map(c => c.messages.length),[4,4]);
  q.close();
});

test('a late plan response cannot revive a stopped project', async t => {
  const s = setup(t);
  writeFileSync(join(s.dir,'a.js'),'const a = 1;');
  let finish;
  const q = createQueue({file:s.file,projects:[s.dir],runAgent:()=>new Promise(resolve=>{finish=resolve})});
  q.dispatch({type:'plan',project:s.dir,goal:'test',size:1});
  await wait(()=>finish);
  q.dispatch({type:'planStop',id:q.snapshot().plans[0].id});
  finish('["a.js :: late"]');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(q.snapshot().plans[0].status,'stopped');
  q.close();
});
