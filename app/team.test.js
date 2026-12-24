import { test } from 'node:test';
import assert from 'node:assert/strict';
import { delegate } from './team.js';

test('plans, runs workers in parallel, and gives write only to final lead', async () => {
  const calls = [], progress = []; let release;
  const gate = new Promise(resolve => { release = resolve; });
  const runAgent = async args => { calls.push(args); if (calls.length === 1) return '["one","two"]'; if (args.agent !== 'lead') { if (calls.length === 3) release(); await gate; return args.agent; } return 'final'; };
  const result = await delegate({ agent: 'lead', workers: ['a', 'b'], project: '/p', prompt: 'task', write: true, runAgent, onProgress: s => progress.push(s) });
  assert.equal(result, 'final'); assert.deepEqual(calls.map(c => c.write), [false, false, false, true]);
  const board = progress.find(steps => steps[1].assignment && steps[1].status === 'queued');
  assert.deepEqual(board.slice(1, 3).map(step => step.assignment), ['one', 'two']);
  assert.deepEqual(progress.at(-1).slice(1, 3).map(step => step.assignment), ['one', 'two']);
  assert.match(calls[3].prompt, /Worker 1: a/); assert.ok(progress.at(-1).every(s => s.status === 'completed'));
});

test('falls back on malformed plan and reports worker failure', async () => {
  const calls = [];
  const result = await delegate({ agent: 'lead', workers: ['a', 'b'], project: '/p', prompt: 'task', runAgent: async args => { calls.push(args); if (calls.length === 1) return 'bad json'; if (args.agent === 'a') throw Error('unavailable'); return args.agent === 'lead' ? 'done' : 'ok'; } });
  assert.equal(result, 'done'); assert.match(calls[1].prompt, /Investigate/); assert.match(calls.at(-1).prompt, /Failed: unavailable/); assert.equal(calls.at(-1).write, false);
});

test('abort prevents later phases', async () => {
  const controller = new AbortController(); let calls = 0, last;
  await assert.rejects(delegate({ agent: 'lead', workers: ['a'], project: '/p', prompt: 'task', signal: controller.signal, onProgress: s => { last = s; }, runAgent: async () => { calls++; controller.abort(); return '[]'; } }), { name: 'AbortError' });
  assert.equal(calls, 1); assert.ok(last.every(s => s.status === 'cancelled'));
});

test('all workers failing prevents a writable synthesis',async()=>{
  let writes=0;
  await assert.rejects(delegate({project:'/a',agent:'codex',workers:['ollama'],prompt:'goal',write:true,
    runAgent:async ({agent,write})=>{
      if(write)writes++;
      if(agent==='ollama')throw Error('offline');
      return '["review"]';
    }}),/All workers failed/);
  assert.equal(writes,0);
});

test('blank helpers cannot authorize a lead run and partial failures stay visible', async () => {
  for (const reviewed of [false, true]) {
    let last, leads = 0;
    const opts = { project:'/p', agent:'codex', reviewed, prompt:'goal', workers:['claude'],
      onProgress: s => { last=s; },
      runAgent: async ({lane,agent}) => {
        if (lane === 'Planner') return '[]';
        if (agent === 'claude') return ' \n ';
        if (agent === 'ollama') return 'good idea';
        leads++;
        return 'result';
      }};
    await assert.rejects(delegate(opts), /failed/i);
    assert.equal(leads,0);
    assert.equal(last.at(-1).status,'cancelled');
    assert.equal(last.at(-2).status,'failed');
    assert.equal(await delegate({...opts,workers:['claude','ollama']}),'result');
    assert.equal(last.at(-3).status,'failed');
    assert.equal(last.at(-2).status,'completed');
  }
});

test('large task handoff keeps the lead instructions and all contributors', async () => {
  let final;
  await delegate({project:'/p',agent:'codex',workers:['one','two','three'],prompt:'x'.repeat(31990)+'ENDGOAL',write:true,
    runAgent: async ({lane,agent,prompt}) => {
      if (lane==='Planner') return '[]';
      if (lane==='Lead') {final=prompt;return 'done';}
      return agent+'-finding'+'.'.repeat(14000);
    }});
  for(const part of ['ENDGOAL','one-finding','two-finding','three-finding','Implement','verify']) assert.ok(final.includes(part),part);
  assert.ok(final.length<=100000);
});

test('a stalled helper restarts alone and hands off only after individual review', async () => {
  const controls = new Map(), calls = [];
  let board, release;
  const runAgent = async args => {
    calls.push(args);
    if (calls.length === 1) return new Promise((_, reject) => args.signal.addEventListener('abort', () => reject(Error('stopped'))));
    if (args.agent === 'a') return new Promise(resolve => { release = resolve; });
    return args.agent === 'b' ? 'second' : 'done';
  };
  const result = delegate({agent:'lead',workers:['a','b'],reviewed:true,controls,files:['note.md'],project:'/p',prompt:'review note.md',runAgent,onProgress:s=>{board=s;}});
  assert.equal(controls.get(0)('retry'),true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controls.get(0)('review'),true);
  release('approved');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(board[0].status,'review');
  assert.deepEqual(board[0].files,['note.md']);
  assert.equal(board[0].attempt,2);
  assert.equal(calls.length,3);
  assert.equal(controls.get(0)('accept'),true);
  assert.equal(await result,'done');
  assert.match(calls.at(-1).prompt,/approved/);
  assert.equal(controls.size,0);
  assert.equal(calls.filter(a=>a.agent==='b').length,1);
});
