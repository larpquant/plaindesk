import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue, withRules, RULES_MAX } from './queue.js';

const wait = async check => { for (let i = 0; i < 200 && !check(); i++) await new Promise(r => setTimeout(r, 5)); assert.ok(check()); };

test('rules go in front of the prompt, and into the last message of a local chat', () => {
  const args = { agent: 'ollama', project: '/p', prompt: 'hi', messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'hi' }] };
  const out = withRules('Use tabs.', args);
  assert.match(out.prompt, /^Project rules\..*\nUse tabs\.\n\n---\n\nhi$/s);
  assert.equal(out.messages.length, 3);
  assert.equal(out.messages[1].content, 'b');
  assert.match(out.messages[2].content, /Use tabs\.[\s\S]*hi$/);
  assert.equal(args.prompt, 'hi', 'the request passed in is not changed');
  assert.equal(withRules('', args), args);
  assert.equal(withRules('  ', args), args);
});

test('every agent run in a project gets that project\'s rules, saved across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rules-'));
  const file = join(dir, 'workspace.json');
  const a = join(dir, 'a'), b = join(dir, 'b');
  const seen = [];
  const runAgent = async args => { seen.push(args); return 'ok'; };
  const queue = createQueue({ file, projects: [a, b], runAgent });
  assert.throws(() => queue.dispatch({ type: 'rules', project: a, text: 'x'.repeat(RULES_MAX + 1), previous: '' }), /Invalid or stale rules/);
  assert.throws(() => queue.dispatch({ type: 'rules', project: '/elsewhere', text: 'x', previous: '' }), /Invalid or stale rules/);
  queue.dispatch({ type: 'rules', project: a, text: 'Stack: Node 22. No new packages.', previous: '' });
  assert.throws(() => queue.dispatch({ type: 'rules', project: a, text: 'y', previous: '' }), /stale/);
  assert.deepEqual(queue.snapshot().rules, { [a]: 'Stack: Node 22. No new packages.' });

  queue.dispatch({ type: 'chat', project: a, agent: 'claude', prompt: 'hello' });
  await wait(() => seen.length === 1 && queue.snapshot().chats[0].status !== 'running');
  assert.match(seen[0].prompt, /^Project rules\.[\s\S]*No new packages\.[\s\S]*hello/);

  queue.dispatch({ type: 'run', project: b, agent: 'claude', prompt: 'task in b', context: '', workers: [] });
  await wait(() => seen.length === 2);
  assert.doesNotMatch(seen[1].prompt, /Project rules/, 'another project gets no rules');

  queue.dispatch({ type: 'run', project: a, agent: 'claude', prompt: 'task in a', context: '', workers: [] });
  await wait(() => seen.length === 3);
  assert.match(seen[2].prompt, /No new packages\.[\s\S]*task in a/);
  await wait(() => queue.snapshot().tasks.every(t => !['running', 'queued'].includes(t.status)));
  queue.close();

  assert.equal(JSON.parse(readFileSync(file, 'utf8')).rules[a], 'Stack: Node 22. No new packages.');
  const again = createQueue({ file, projects: [a], runAgent });
  assert.deepEqual(again.snapshot().rules, { [a]: 'Stack: Node 22. No new packages.' });
  again.dispatch({ type: 'rules', project: a, text: '', previous: 'Stack: Node 22. No new packages.' });
  assert.deepEqual(again.snapshot().rules, {});
  again.close();
});
