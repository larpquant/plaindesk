// Explicitly run with: node app/smoke-local.js (requires the configured local Ollama model).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue } from './queue.js';
import { localName, runAgent } from './runner.js';

const dir = mkdtempSync(join(tmpdir(), 'plaindesk-smoke-'));
const started = Date.now();
const prompt = `Fix this JavaScript function so it returns the numeric value for finite numbers and numeric strings, including zero, and returns null for empty or whitespace-only strings, null, undefined, booleans, arrays, objects, NaN and Infinity. Do not execute code.
function numberOrNull(x) { return Number(x) || null; }
First include the complete corrected function numberOrNull(x) in a JavaScript code block. Explain the fix briefly. Trace these calls using the corrected rules. Give each result on its own line using CASE_A: followed by the value, CASE_B: followed by the value, and CASE_C: followed by the value.
The calls are numberOrNull('0'), numberOrNull('  '), and numberOrNull(' -2.5 '), respectively.`;
let queue;
try {
  queue = createQueue({ file: join(dir, 'state.json'), projects: [dir], runAgent });
  queue.dispatch({ type: 'run', project: dir, agent: 'ollama', workers: ['ollama', 'ollama'], write: false, prompt, context: '' });
  const deadline = Date.now() + 10 * 60 * 1000;
  let task;
  do {
    task = queue.snapshot().tasks[0];
    if (!['queued', 'running'].includes(task.status)) break;
    await new Promise(resolve => setTimeout(resolve, 1000));
  } while (Date.now() < deadline);
  const output = task.output || '';
  const cases = ['CASE_A: 0', 'CASE_B: null', 'CASE_C: -2.5'];
  const steps = (task.steps || []).map(({ role, agent, status, fallback }) => ({ role, agent, status, fallback }));
  const casesMatched = cases.map(line => output.split(/\r?\n/).some(actual => actual.trim() === line));
  const includesFunction = /function\s+numberOrNull\s*\(\s*x\s*\)\s*\{[^}]+\}/.test(output);
  const passed = includesFunction && task.status === 'completed' && steps.length === 4 &&
    steps.every(step => step.status === 'completed' && !step.fallback) && casesMatched.every(Boolean);
  console.log(JSON.stringify({
    model: localName(), elapsedMs: Date.now() - started, status: task.status,
    steps, finalResponse: output, includesFunction, casesMatched, passed
  }, null, 2));
  if (!passed) process.exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ elapsedMs: Date.now() - started, passed: false, error: String(error.message || error) }, null, 2));
  process.exitCode = 1;
} finally {
  queue?.close();
  rmSync(dir, { recursive: true, force: true });
}
