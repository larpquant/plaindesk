import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue, updateTodos } from './queue.js';
import { claudeProgress, codexProgress } from './runner.js';
const until = async ok => { for (let i = 0; i < 400; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 5)); } throw Error('Waited too long'); };
function setup(t, run = async ({ messages }) => 'answer ' + messages.filter(m => m.role === 'user').length) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'plaindesk-chats-')));
  const seen = [], q = createQueue({ file: join(dir, 'w.json'), projects: [dir], runAgent: args => { seen.push(args); return run(args); } });
  t.after(() => { q.close(); rmSync(dir, { recursive: true, force: true }); });
  const say = async (prompt, extra = {}) => { const { chatId } = q.dispatch({ type: 'chat', project: dir, model: 'm', prompt, ...extra }); await until(() => q.snapshot().chats.find(c => c.id === chatId).status !== 'running'); return chatId; };
  return { q, say, seen, get: id => q.snapshot().chats.find(c => c.id === id) };
}
test('a branch keeps what was said up to one message and leaves the chat alone', async t => {
  const { q, say, get, seen } = setup(t), id = await say('one'); await say('two', { id });
  const { chatId } = q.dispatch({ type: 'chatBranch', id, at: 1 }), branch = get(chatId);
  assert.notEqual(chatId, id); assert.deepEqual(branch.messages.map(m => m.content), ['one', 'answer 1']); assert.equal(branch.title, 'Branch of one'); assert.equal(get(id).messages.length, 4); assert.equal(branch.status, 'ready');
  await say('other', { id: chatId }); assert.deepEqual(seen.at(-1).messages.map(m => m.content), ['one', 'answer 1', 'other']);
  for (const at of [-1, 9, 1.5, '1']) assert.throws(() => q.dispatch({ type: 'chatBranch', id, at }), /no longer exists/);
});
test('editing the last message replaces it; editing an earlier one goes into a new chat', async t => {
  const { q, say, get } = setup(t), id = await say('one'); await say('two', { id });
  let { chatId } = q.dispatch({ type: 'chatEdit', id, at: 2, prompt: 'two again' });
  assert.equal(chatId, id); await until(() => get(id).status === 'ready');
  assert.deepEqual(get(id).messages.map(m => m.content), ['one', 'answer 1', 'two again', 'answer 2']);
  ({ chatId } = q.dispatch({ type: 'chatEdit', id, at: 0, prompt: 'uno' }));
  assert.notEqual(chatId, id); await until(() => get(chatId).status === 'ready');
  assert.deepEqual(get(chatId).messages.map(m => m.content), ['uno', 'answer 1']); assert.equal(get(id).messages.length, 4);
  assert.throws(() => q.dispatch({ type: 'chatEdit', id, at: 1, prompt: 'x' }), /own messages/); assert.throws(() => q.dispatch({ type: 'chatEdit', id, at: 0, prompt: ' ' }), /Write a message/); assert.equal(q.snapshot().chats.length, 2);
});
test('a finished reply is unread until you look, and you can mark it again', async t => {
  const { q, say, get } = setup(t), id = await say('one');
  assert.equal(get(id).unread, true); q.dispatch({ type: 'chatFlag', id, unread: false }); assert.equal(get(id).unread, undefined);
  q.dispatch({ type: 'chatFlag', id, unread: true }); assert.equal(get(id).unread, true); assert.throws(() => q.dispatch({ type: 'chatFlag', id, unread: 1 }));
});
test('helpers work at the same time', async t => {
  let now = 0, most = 0, asked = 0;
  const { say, get } = setup(t, async ({ prompt }) => { if (/^You are a helper/.test(prompt)) { most = Math.max(most, ++now); await new Promise(r => setTimeout(r, 20)); now--; return 'part'; } return asked++ ? 'final' : 'HELPER: a\nHELPER: b\nHELPER: c'; });
  const id = await say('one', { helper: { agent: 'claude' } });
  assert.equal(most, 3); assert.equal(get(id).messages[1].content, 'final'); assert.ok(get(id).messages[1].helpers.every(h => h.status === 'done'));
});
test('to-do lists from Claude and Codex come out the same', () => {
  let list; const got = part => { if (part.kind === 'todos') list = updateTodos(list, part); };
  const use = (name, input, id) => claudeProgress({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input, id }] } }, got);
  use('TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }] }); assert.deepEqual(list, [{ text: 'a', status: 'done' }, { text: 'b', status: 'doing' }]);
  list = undefined; use('TaskCreate', { subject: 'x' }, 't1'); use('TaskCreate', { subject: 'y' }, 't2');
  for (const [id, n] of [['t2', 5], ['t1', 4]]) claudeProgress({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: `Task #${n} created successfully: x` }] } }, got);
  use('TaskUpdate', { taskId: '5', status: 'completed' }); use('TaskUpdate', { taskId: '4', status: 'deleted' }); assert.deepEqual(list, [{ text: 'y', status: 'done', id: '5' }]);
  codexProgress({ type: 'item.updated', item: { type: 'todo_list', items: [{ text: 'c', completed: true }, { text: 'd', completed: false }] } }, got); assert.deepEqual(list, [{ text: 'c', status: 'done' }, { text: 'd', status: 'pending' }]);
});
test('after a branch or an edit Claude Code starts a new session that never saw what was removed', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'plaindesk-session-'))), runs = [];
  const q = createQueue({ file: join(dir, 'w.json'), projects: [dir], runAgent: async () => 'x', runSession: async args => { runs.push(args); return { answer: 'reply ' + runs.length, sessionId: 'session-' + runs.length }; } });
  t.after(() => { q.close(); rmSync(dir, { recursive: true, force: true }); });
  const get = id => q.snapshot().chats.find(c => c.id === id), done = id => until(() => get(id).status !== 'running');
  const go = async a => { const { chatId } = q.dispatch({ project: dir, agent: 'claude', ...a }); await done(chatId); return chatId; };
  const id = await go({ type: 'chat', prompt: 'ALPHA' }); await go({ type: 'chat', id, prompt: 'BRAVO' });
  assert.equal(runs[1].resume, true); assert.equal(runs[1].sessionId, 'session-1');
  const branch = q.dispatch({ type: 'chatBranch', id, at: 1 }).chatId; await go({ type: 'chat', id: branch, prompt: 'CHARLIE' });
  const last = () => runs.at(-1), said = () => JSON.stringify([last().prompt, last().messages]);
  assert.ok(!last().resume); assert.match(said(), /ALPHA/); assert.match(said(), /CHARLIE/); assert.doesNotMatch(said(), /BRAVO/);
  await go({ type: 'chatEdit', id, at: 2, prompt: 'DELTA' }); assert.ok(!last().resume); assert.match(said(), /ALPHA/); assert.match(said(), /DELTA/); assert.doesNotMatch(said(), /BRAVO/);
  const early = await go({ type: 'chatEdit', id, at: 0, prompt: 'ECHO' }); assert.notEqual(early, id); assert.ok(!last().resume); assert.doesNotMatch(said(), /ALPHA|DELTA/);
  await go({ type: 'chat', id, prompt: 'FOXTROT' }); assert.equal(last().resume, true); assert.equal(last().sessionId, 'session-4', 'the first chat goes on in its own session');
});
