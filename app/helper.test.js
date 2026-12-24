import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue } from './queue.js';

const setup = (t, runAgent) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'helper-')));
  const queue = createQueue({ file: join(dir, '.state.json'), projects: [dir], runAgent });
  t.after(() => { queue.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, queue };
};
const settle = async queue => { for (let i = 0; i < 300 && queue.snapshot().chats[0]?.status === 'running'; i++) await new Promise(r => setTimeout(r, 10)); };

test('the main model hands jobs to the helper, then answers with the results, and each part names its model', async t => {
  const calls = [];
  const { dir, queue } = setup(t, async args => {
    calls.push(args);
    if (args.cloudModel === 'claude-opus-5-5' && calls.length === 1) return 'HELPER: Summarize math.js\nHELPER: List the tests';
    if (args.agent === 'ollama') return args.prompt.includes('Summarize') ? 'math.js exports double()' : 'no tests';
    return 'Final: double() has no tests yet.';
  });
  queue.dispatch({ type: 'chat', project: dir, agent: 'claude', cloudModel: 'claude-opus-5-5', effort: 'high', prompt: 'Review math.js', helper: { agent: 'ollama', model: 'qwen3.5:4b' } });
  await settle(queue);
  const chat = queue.snapshot().chats[0], reply = chat.messages.at(-1);
  assert.equal(chat.status, 'ready', chat.error);
  assert.deepEqual(chat.helper, { agent: 'ollama', model: 'qwen3.5:4b' });
  assert.match(calls[0].prompt, /helper model \(qwen3\.5:4b\)/);
  assert.deepEqual(calls.slice(1, 3).map(c => [c.agent, c.model]), [['ollama', 'qwen3.5:4b'], ['ollama', 'qwen3.5:4b']]);
  assert.match(calls[1].prompt, /Job: Summarize math\.js$/);
  assert.match(calls[3].prompt, /Result:\nmath\.js exports double\(\)/);
  assert.equal(calls[3].cloudModel, 'claude-opus-5-5');
  assert.equal(reply.content, 'Final: double() has no tests yet.');
  assert.equal(reply.model, 'Claude Code · claude-opus-5-5 · high');
  assert.deepEqual(reply.helpers.map(h => [h.by, h.job, h.status, h.text]), [
    ['qwen3.5:4b', 'Summarize math.js', 'done', 'math.js exports double()'], ['qwen3.5:4b', 'List the tests', 'done', 'no tests']]);
});

test('no helper jobs means one call; a failed helper job is reported; bad helpers are refused', async t => {
  const calls = [];
  const { dir, queue } = setup(t, async args => {
    calls.push(args);
    if (args.prompt.startsWith('You are a helper')) throw Error('Claude Code exited without a result.');
    return calls.length === 1 ? 'Just the answer.' : calls.length === 2 ? 'HELPER: check one thing' : 'Done anyway.';
  });
  for (const helper of [{ agent: 'nobody' }, { agent: 'ollama' }, { agent: 'claude', effort: 'x y' }, { agent: 'gemini', effort: 'high' }])
    assert.throws(() => queue.dispatch({ type: 'chat', project: dir, agent: 'codex', prompt: 'x', helper }), /helper/);
  assert.throws(() => queue.dispatch({ type: 'chat', project: dir, agent: 'codex', prompt: 'x', pair: 'pair-12345678', helper: { agent: 'claude' } }), /helper/);
  queue.dispatch({ type: 'chat', project: dir, agent: 'codex', prompt: 'hi', helper: { agent: 'claude', cloudModel: 'claude-haiku-5-5', effort: 'low' } });
  await settle(queue);
  assert.equal(calls.length, 1);
  assert.equal(queue.snapshot().chats[0].messages.at(-1).helpers, undefined);
  const id = queue.snapshot().chats[0].id;
  queue.dispatch({ type: 'chat', id, agent: 'codex', prompt: 'again', helper: { agent: 'claude', cloudModel: 'claude-haiku-5-5', effort: 'low' } });
  await settle(queue);
  const reply = queue.snapshot().chats[0].messages.at(-1);
  assert.equal(reply.content, 'Done anyway.');
  assert.equal(reply.helpers[0].status, 'failed');
  assert.match(calls.at(-1).prompt, /Result \(failed\)/);
  queue.dispatch({ type: 'chat', id, agent: 'codex', prompt: 'no helper now' });
  await settle(queue);
  assert.equal(queue.snapshot().chats[0].helper, undefined);
});
