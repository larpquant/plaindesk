import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue } from './queue.js';

function fixture(t, model = async () => '```js\nmodule.exports = 2;\n```') {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'edit-test-')));
  const path = join(project, 'a.js');
  writeFileSync(path, 'module.exports = 1;\n');
  const queue = createQueue({ file: join(project, '.state.json'), projects: [project], runAgent: model });
  t.after(() => { queue.close(); rmSync(project, { recursive: true, force: true }); });
  const run = overrides => queue.dispatch({ type: 'run', agent: 'ollama', project, context: '', prompt: 'change', write: true, target: 'a.js', check: 'node-check', retries: 0, ...overrides });
  const wait = async (statuses = ['review', 'failed', 'completed', 'cancelled']) => {
    for (let i = 0; i < 500; i++) {
      const task = queue.snapshot().tasks[0];
      if (statuses.includes(task.status)) return task;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw Error('timeout');
  };
  const decide = (task, type = 'approve') => queue.dispatch({ type, id: task.id, proposalId: task.proposal.id });
  return { queue, project, path, run, wait, decide };
}

test('validates target confinement and test permissions', async t => {
  const { queue, project, path, run, wait } = fixture(t);
  for (const target of ['../a.js', '--x.js', '/tmp/x.js', '.git/x.js', 'node_modules/a.js', 'x.png', '.env', 'id_rsa', 'secrets.json']) assert.throws(() => run({ target }));
  assert.throws(() => run({ workers: ['gemini'] }));
  assert.throws(() => run({ check: 'node-test' }));
  for (const command of ['sh', 'node-test', 'python-test', 'node-check']) assert.throws(() => queue.dispatch({ type: 'terminal', project, command }));
  symlinkSync(path, join(project, 'link.js'));
  run({ target: 'link.js' });
  assert.equal((await wait()).status, 'failed');
  assert.equal(readFileSync(path, 'utf8'), 'module.exports = 1;\n');
});

test('review precedes writes, approval saves indexed backup', async t => {
  const { project, path, run, wait, decide } = fixture(t);
  run({});
  const review = await wait();
  assert.equal(review.status, 'review');
  assert.equal(review.attempt, 1);
  assert.equal(review.proposal.files[0].target, 'a.js');
  assert.equal(review.proposal.files[0].before, 'module.exports = 1;\n');
  assert.equal(readFileSync(path, 'utf8'), 'module.exports = 1;\n');
  decide(review);
  assert.equal((await wait(['completed', 'failed'])).status, 'completed');
  assert.equal(readFileSync(path, 'utf8'), 'module.exports = 2;\n');
  assert.equal(readFileSync(join(project, 'backups', review.id + '-0.bak'), 'utf8'), 'module.exports = 1;\n');
});

test('rejection cancels and stale approvals fail', async t => {
  const { queue, path, run, wait, decide } = fixture(t);
  run({}); const review = await wait();
  assert.throws(() => queue.dispatch({ type: 'approve', id: review.id, proposalId: 'stale' }));
  decide(review, 'reject');
  assert.equal((await wait()).status, 'cancelled');
  assert.throws(() => decide(review));
  assert.equal(readFileSync(path, 'utf8'), 'module.exports = 1;\n');
});

test('multiple files roll back when tests fail', async t => {
  const prompts = [];
  const { project, path, run, wait, decide } = fixture(t, async ({ prompt }) => { prompts.push(prompt); return '```js\nmodule.exports = 2;\n```'; });
  writeFileSync(join(project, 'b.js'), 'module.exports = 1;\n');
  writeFileSync(join(project, 'a.test.js'), "require('node:assert').equal(require('./a.js'),1)");
  run({ target: undefined, targets: ['a.js', 'b.js'], check: 'node-test', trusted: true });
  const review = await wait(); assert.equal(review.status, 'review');
  assert.equal(review.proposal.files.length, 2);
  assert.ok(prompts.some(p => p.includes('Only edit a.js.')));
  assert.ok(prompts.some(p => p.includes('Only edit b.js.')));
  decide(review);
  assert.equal((await wait(['failed'])).status, 'failed');
  assert.equal(readFileSync(path, 'utf8'), 'module.exports = 1;\n');
  assert.equal(readFileSync(join(project, 'b.js'), 'utf8'), 'module.exports = 1;\n');
});

test('conflicting changes after review are preserved', async t => {
  const { path, run, wait, decide } = fixture(t);
  run({}); const review = await wait();
  writeFileSync(path, 'user edit\n'); decide(review);
  assert.equal((await wait(['failed'])).status, 'failed');
  assert.equal(readFileSync(path, 'utf8'), 'user edit\n');
});

test('retry presents a fresh proposal and includes test feedback', async t => {
  const prompts = [];
  const { project, run, wait, decide, queue } = fixture(t, async ({ prompt }) => { prompts.push(prompt); return '```js\nmodule.exports = 2;\n```'; });
  writeFileSync(join(project, 'a.test.js'), "require('node:assert').equal(require('./a.js'),1)");
  run({ check: 'node-test', trusted: true, retries: 1 });
  const first = await wait(); decide(first);
  let second;
  for (let i = 0; i < 500; i++) {
    second = queue.snapshot().tasks[0];
    if (second.status === 'review' && second.proposal.id !== first.proposal.id) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(second.attempt, 2); assert.ok(second.failure); assert.ok(prompts.length >= 2);
  assert.throws(() => decide(first));
  decide(second, 'reject');
});

test('Python unittest rejects an empty suite and accepts passing tests', async t => {
  const { project, run, wait, decide } = fixture(t, async () => '```python\ndef add(a,b):\n    return a+b\n```');
  const action = { target: 'calc.py', check: 'python-test', trusted: true };
  run(action); const first = await wait(); decide(first);
  const failed = await wait(['failed']); assert.match(failed.output, /No passing tests/);
  assert.equal(existsSync(join(project, 'calc.py')), false);
  writeFileSync(join(project, 'test_calc.py'), 'import unittest, calc\nclass TestAddition(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(calc.add(2,3),5)\n');
  run(action); const second = await wait(); decide(second);
  assert.equal((await wait(['completed', 'failed'])).status, 'completed');
});

test('review survives restart and cancellation leaves files alone', async t => {
  const {queue, project, path, run, wait} = fixture(t);
  run({});
  const first = await wait();
  queue.close();
  const restored = createQueue({file:join(project,'.state.json'), projects:[project], runAgent:async()=>assert.fail()});
  assert.deepEqual(restored.snapshot().tasks[0].proposal,first.proposal);
  restored.dispatch({type:'cancel',id:first.id});
  assert.equal(restored.snapshot().tasks[0].status,'cancelled');
  assert.equal(readFileSync(path,'utf8'),'module.exports = 1;\n');
  restored.close();
});

test('retry budget stops after two repairs and removes new files', async t => {
  const {run,wait,decide,path,project} = fixture(t, async ()=>'\x60\x60\x60js\nconst = ;\n\x60\x60\x60');
  for (const targets of [['a.js','A.js'],['a.js','b.png'],[],Array(5).fill('a.js')]) assert.throws(()=>run({targets}));
  for (const retries of [-1,3,0.5]) assert.throws(()=>run({retries}));
  run({targets:['a.js','new.js'],retries:2});
  for (let attempt=1;attempt<=3;attempt++) {
    const review=await wait();
    assert.equal(review.status,'review');
    assert.equal(review.attempt,attempt);
    decide(review);
  }
  assert.equal((await wait()).status,'failed');
  assert.equal(readFileSync(path,'utf8'),'module.exports = 1;\n');
  assert.equal(existsSync(join(project,'new.js')),false);
});

import {diffLines} from './public/diff.js';
test('diff preserves unchanged lines, final newline changes and new files',()=>{
  assert.deepEqual(diffLines('a\nb\nc','A\nb\nc\n').map(r=>r[0]),['-','+',' ','-','+']);
  assert.deepEqual(diffLines(null,'one\n'),[['+','',1,'one\n']]);
});

test('cancelling during a test restores both files without a repair', async t => {
  const {queue,project,run,decide,wait,path} = fixture(t);
  const marker=join(project,'started');
  writeFileSync(join(project,'slow.test.js'),"require('node:fs').writeFileSync('started','yes'); setTimeout(()=>{},15000)");
  run({targets:['a.js','new.js'],check:'node-test',trusted:true,retries:1});
  const task=await wait();
  decide(task);
  const until=async predicate=>{
    for(let i=0;i<300 && !predicate();i++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.ok(predicate());
  };
  await until(()=>existsSync(marker));
  queue.dispatch({type:'cancel',id:task.id});
  await until(()=>readFileSync(path,'utf8')==='module.exports = 1;\n' && !existsSync(join(project,'new.js')));
  assert.equal(queue.snapshot().tasks[0].status,'cancelled');
});

test('accepts inline Markdown fences in code but rejects multiple source blocks', async t => {
  const code = "const fence = '```js';\n";
  let reply = '```js\n' + code + '```';
  const { run, wait, decide, path } = fixture(t, async () => reply);
  run({});
  const review = await wait();
  assert.equal(review.status, 'review');
  assert.equal(review.proposal.files[0].after, code);
  decide(review, 'reject');
  reply += '\n```js\nconst second = true;\n```';
  run({});
  assert.equal((await wait()).status, 'failed');
  assert.equal(readFileSync(path, 'utf8'), 'module.exports = 1;\n');
});
