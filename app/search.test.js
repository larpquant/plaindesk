import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { searchSessions, messageParts, snippet } from './search.js';
import { sessionId } from './sessions.js';

test('only what the user and the assistant said is kept', () => {
  assert.deepEqual(messageParts('claude', { type: 'user', message: { content: 'fix the heatmap' } }), [{ role: 'user', text: 'fix the heatmap' }]);
  assert.deepEqual(messageParts('claude', { type: 'user', message: { content: [{ type: 'tool_result', content: 'secret file' }] } }), []);
  assert.deepEqual(messageParts('claude', { type: 'user', isMeta: true, message: { content: 'note' } }), []);
  assert.deepEqual(messageParts('claude', { type: 'user', message: { content: '<command-name>/x</command-name>' } }), []);
  assert.deepEqual(messageParts('claude', { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'Done.' }] } }), [{ role: 'assistant', text: 'Done.' }]);
  assert.deepEqual(messageParts('codex', { type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'You are Codex' }] } }), []);
  assert.deepEqual(messageParts('codex', { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for /x' }, { type: 'input_text', text: 'add a chart' }] } }), [{ role: 'user', text: 'add a chart' }]);
  assert.deepEqual(messageParts('gemini', { type: 'gemini', content: 'Hello' }), [{ role: 'assistant', text: 'Hello' }]);
  assert.deepEqual(messageParts('gemini', { type: 'user', content: [{ text: 'plain part' }] }), [{ role: 'user', text: 'plain part' }]);
  assert.equal(snippet('a'.repeat(100) + 'NEEDLE' + 'b'.repeat(100), 100, 6), '…' + 'a'.repeat(60) + 'NEEDLE' + 'b'.repeat(80) + '…');
});

test('past sessions are searched by their words, case ignored, and new lines are picked up', async () => {
  const home = mkdtempSync(join(tmpdir(), 'search-'));
  const cdir = join(home, '.claude', 'projects', 'p'), xdir = join(home, '.codex', 'sessions', '2026', '12', '21'), gdir = join(home, '.gemini', 'tmp', 'h', 'chats');
  for (const d of [cdir, xdir, gdir]) mkdirSync(d, { recursive: true });
  const cfile = join(cdir, 's.jsonl');
  writeFileSync(cfile, JSON.stringify({ type: 'user', message: { content: 'Please make the Order Book faster' } }) + '\n' +
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'zebra in a tool result' }] } }) + '\n');
  writeFileSync(join(xdir, 'r.jsonl'), JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'I changed the order book sort.' }] } }) + '\n');
  writeFileSync(join(gdir, 'c.json'), JSON.stringify({ messages: [{ type: 'user', content: 'what is a zebra crossing' }] }));
  writeFileSync(join(gdir, 'session-1.jsonl'), JSON.stringify({ type: 'user', content: [{ text: 'a giraffe question' }] }) + '\n');
  let found = await searchSessions(home, 'order book');
  assert.deepEqual(found.map(f => f.agent).sort(), ['claude', 'codex']);
  assert.equal(found.find(f => f.agent === 'claude').id, sessionId('claude', cfile));
  assert.match(found.find(f => f.agent === 'claude').snippet, /Order Book faster/);
  assert.deepEqual((await searchSessions(home, 'giraffe')).map(f => f.agent), ['gemini'], 'newer .jsonl Gemini chats are searched');
  found = await searchSessions(home, 'zebra');
  assert.deepEqual(found.map(f => [f.agent, f.role]), [['gemini', 'user']], 'tool output is not searched');
  appendFileSync(cfile, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'The zebra stripes are drawn now.' }] } }) + '\n');
  found = await searchSessions(home, 'ZEBRA');
  assert.deepEqual(found.map(f => f.agent).sort(), ['claude', 'gemini']);
  assert.deepEqual(await searchSessions(home, 'z'), [], 'one letter is too short');
});
