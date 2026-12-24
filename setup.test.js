import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistants, anyReady, bestAssistant, setupHtml } from './public/setup.js';
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const state = (providers = {}, models = []) => ({ providers, models, model: 'qwen3.5:4b' });

test('says which AIs are ready', () => {
  assert.deepEqual(assistants(state({ claude: true })).map(a => [a.id, a.ready]), [['ollama', false], ['claude', true], ['codex', false], ['gemini', false]]);
  assert.equal(anyReady(state()), false);
  assert.equal(anyReady(state({ freebuff: true })), false, 'Freebuff is copy and paste, not an AI Plaindesk can run');
  assert.equal(anyReady(state({}, ['qwen3.5:4b'])), true);
  assert.equal(anyReady(undefined), false);
});
test('picks an AI that works, free and private first', () => {
  assert.equal(bestAssistant(state({ claude: true, codex: true }, ['m'])), 'ollama');
  assert.equal(bestAssistant(state({ codex: true, gemini: true })), 'codex');
  assert.equal(bestAssistant(state({ gemini: true }), ['ollama', 'claude', 'codex']), null);
  assert.equal(bestAssistant(state()), null);
});
test('every AI that is missing comes with steps, and with none ready the free one is open', () => {
  for (const a of assistants(state())) assert.ok(a.steps.some(s => s.command), a.id + ' has a command to copy');
  const html = setupHtml(state(), esc);
  assert.match(html, /<details class="setup-ai" data-ai="ollama" open>/);
  assert.equal((html.match(/ open>/g) || []).length, 1);
  assert.match(html, /ollama pull qwen3\.5:4b/);
  assert.doesNotMatch(html, /undefined|null/);
  assert.doesNotMatch(setupHtml(state({ claude: true }), esc), / open>/);
});
