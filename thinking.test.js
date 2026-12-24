import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue } from './queue.js';

test('a chat reply keeps the thinking and steps apart from the answer', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'thinking-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const queue = createQueue({ file: join(dir, '.state.json'), projects: [dir], runAgent: async ({ onStep }) => {
    onStep({ kind: 'step', text: 'Read math.js' });
    onStep({ kind: 'thinking', text: 'It exports ' });
    onStep({ kind: 'thinking', text: 'one constant.' });
    onStep({ kind: 'bogus', text: 'ignored' });
    onStep({ kind: 'thinking', text: 'x'.repeat(25000) });
    return 'math.js exports a.';
  } });
  t.after(() => queue.close());
  queue.dispatch({ type: 'chat', project: dir, agent: 'claude', prompt: 'What does math.js export?' });
  for (let i = 0; i < 200 && queue.snapshot().chats[0].status === 'running'; i++) await new Promise(r => setTimeout(r, 10));
  const reply = queue.snapshot().chats[0].messages.at(-1);
  assert.equal(reply.content, 'math.js exports a.');
  assert.equal(reply.steps.length, 1, 'older steps are dropped once the thinking passes 20,000 characters');
  assert.equal(reply.steps[0].text.length, 20000);
});
