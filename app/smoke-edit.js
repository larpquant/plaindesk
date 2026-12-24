// Run explicitly with node app/smoke-edit.js. Generated code executes only after a strict whitelist.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createQueue } from './queue.js';
import { runAgent } from './runner.js';

const project = realpathSync(mkdtempSync(join(tmpdir(), 'local-edit-')));
const originals = { 'a.cjs': 'module.exports = x => x - 1;\n', 'b.cjs': 'module.exports = x => x - 1;\n' };
const queue = createQueue({ file: join(project, '.state.json'), projects: [project], runAgent(args) {
  assert.equal(args.agent, 'ollama');
  return runAgent(args);
}});
const read = name => readFileSync(join(project, name), 'utf8');
const deadline = Date.now() + 180_000;
async function waitFor(predicate) {
  while (Date.now() < deadline) {
    const task = queue.snapshot().tasks[0];
    if (task && predicate(task)) return task;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Timed out waiting for queue: ' + JSON.stringify(queue.snapshot().tasks[0]));
}
function inspect(task) {
  if (task.status !== 'review') console.error(task.steps?.map(s=>s.output.slice(-220)), task.failure);
  assert.equal(task.status, 'review',task.output);
  console.log('Review',task.attempt, task.proposal.files.map(f=>f.after));
  assert.deepEqual(task.proposal.files.map(f => f.target).sort(), Object.keys(originals));
  for (const file of task.proposal.files) {
    assert.equal(file.before, originals[file.target]);
    assert.equal(read(file.target), originals[file.target], 'review must leave originals unchanged');
    // Only allow a single arithmetic CommonJS export before approving executable code.
    assert.match(file.after.trim(), /^module\.exports\s*=\s*(?:\(\s*x\s*\)|x)\s*=>\s*x\s*[+-]\s*\d+\s*;?$/);
  }
}
try {
  for (const [name, source] of Object.entries(originals)) writeFileSync(join(project, name), source);
  writeFileSync(join(project, 'edit.test.cjs'), "const assert = require('node:assert/strict');\nfor (const file of ['./a.cjs', './b.cjs']) assert.equal(require(file)(2), 14, 'Both a.cjs and b.cjs must add 12 to x instead of adding 1');\n");
  queue.dispatch({ type: 'run', project, agent: 'ollama', workers: process.argv.includes('--team') ? ['ollama', 'ollama'] : [], context: '',
    prompt: 'Change both functions to add 1 instead of subtracting 1. Keep each file a single CommonJS arrow-function export with parameter x and a numeric literal. If test feedback is provided, follow it to correct the functions.',
    write: true, targets: ['a.cjs', 'b.cjs'], retries: 1, check: 'node-test', trusted: true });
  const first = await waitFor(t => t.status === 'review' || t.status === 'failed');
  inspect(first);
  assert.equal(first.attempt, 1);
  // Simulate review time so Ollama can release its allocation between team runs.
  if (process.argv.includes('--team')) await new Promise(resolve => setTimeout(resolve, 20000));
  queue.dispatch({ type: 'approve', id: first.id, proposalId: first.proposal.id });
  const repair = await waitFor(t => t.status === 'failed' || (t.status === 'review' && t.proposal.id !== first.proposal.id));
  inspect(repair);
  assert.equal(repair.attempt, 2);
  assert.ok(repair.failure, 'repair must include test failure feedback');
  queue.dispatch({ type: 'approve', id: repair.id, proposalId: repair.proposal.id });
  const done = await waitFor(t => ['completed', 'failed'].includes(t.status));
  assert.equal(done.status, 'completed', done.output);
  for (const name of Object.keys(originals)) assert.notEqual(read(name), originals[name]);
  console.log('Two-file review, failed check, rollback, repair review and passing approval succeeded.');
} finally {
  queue.close();
  rmSync(project, { recursive: true, force: true });
}
