import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localUsage, claudeLine, codexLine, dayKey } from './usage.js';
import { claudeLimits } from './runner.js';

const now = Date.parse('2026-12-21T08:00:00Z');
const at = h => new Date(now - h * 3600000).toISOString();
const claude = (id, h, u) => JSON.stringify({ type: 'assistant', timestamp: at(h), message: { id, model: 'claude-x', usage: u } });
const codex = (h, total, limits) => JSON.stringify({ timestamp: at(h), type: 'event_msg', payload: { type: 'token_count', info: total && { total_token_usage: total }, rate_limits: limits } });

test('a Claude reply written over several lines counts once; cache re-reads are left out', () => {
  const state = { items: new Map(), days: {} };
  const u = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 5000, output_tokens: 20 };
  claudeLine(claude('m1', 1, u), state);
  claudeLine(claude('m1', 1, u), state);
  claudeLine(claude('m2', 1, { input_tokens: 1, output_tokens: 2 }), state);
  claudeLine(JSON.stringify({ type: 'assistant', timestamp: at(1), message: { id: 'm3', model: '<synthetic>', usage: { output_tokens: 9 } } }), state);
  claudeLine('not json "usage" "assistant"', state);
  assert.deepEqual([...state.items.values()], [{ day: dayKey(now - 3600000), tokens: 130 }, { day: dayKey(now - 3600000), tokens: 3 }]);
});

test('Codex totals become per-reply growth, and the newest limit reading wins', () => {
  const state = { days: {} };
  const t = (i, c, o) => ({ input_tokens: i, cached_input_tokens: c, output_tokens: o });
  codexLine(codex(3, t(100, 40, 10), { plan_type: 'plus', primary: { used_percent: 50, window_minutes: 300, resets_at: 1 }, secondary: { used_percent: 10, window_minutes: 10080, resets_at: 2 } }), state);
  codexLine(codex(3, t(100, 40, 10)), state); // the same total again: nothing new
  codexLine(codex(2, t(300, 140, 30), { primary: { used_percent: 80, window_minutes: 300, resets_at: 3 } }), state);
  codexLine(codex(5, null, { primary: { used_percent: 1 } }), state); // an older reading does not replace a newer one
  assert.deepEqual(Object.values(state.days), [{ replies: 2, tokens: 70 + 120 }]);
  assert.equal(state.limits.short.used, 0.8);
  assert.equal(state.limits.short.resetsAt, 3000);
  assert.equal(state.limits.week, null);
});

test('log files are read once, then only the lines added since', async () => {
  const home = mkdtempSync(join(tmpdir(), 'usage-'));
  const dir = join(home, '.claude', 'projects', 'p'), cdir = join(home, '.codex', 'sessions', '2026', '12', '21');
  mkdirSync(dir, { recursive: true }); mkdirSync(cdir, { recursive: true });
  const file = join(dir, 's.jsonl');
  writeFileSync(file, claude('a', 1, { input_tokens: 5, output_tokens: 5 }) + '\n' + claude('b', 1, { input_tokens: 1, output_tokens: 1 }).slice(0, 40));
  writeFileSync(join(cdir, 'r.jsonl'), codex(1, { input_tokens: 50, cached_input_tokens: 0, output_tokens: 0 }, { primary: { used_percent: 25 } }) + '\n');
  const old = join(dir, 'old.jsonl');
  writeFileSync(old, claude('z', 300, { output_tokens: 999 }) + '\n');
  utimesSync(old, new Date(now - 10 * 86400000), new Date(now - 10 * 86400000));
  let u = await localUsage(home, now);
  assert.deepEqual(Object.values(u.claude.days), [{ replies: 1, tokens: 10 }]);
  assert.equal(u.claude.files, 1, 'files untouched for more than 8 days are skipped');
  assert.equal(u.codex.limits.short.used, 0.25);
  appendFileSync(file, claude('b', 1, { input_tokens: 1, output_tokens: 1 }).slice(40) + '\n' + claude('a', 1, { input_tokens: 5, output_tokens: 5 }) + '\n');
  u = await localUsage(home, now);
  assert.deepEqual(Object.values(u.claude.days), [{ replies: 2, tokens: 12 }], 'a half-written line is read once finished; a repeat id is not');
  // A resumed session copies old replies into a new file: they still count once.
  const copy = join(dir, 'resumed.jsonl');
  writeFileSync(copy, claude('a', 1, { input_tokens: 5, output_tokens: 5 }) + '\n' + claude('c', 1, { output_tokens: 7 }) + '\n');
  u = await localUsage(home, now);
  assert.deepEqual(Object.values(u.claude.days), [{ replies: 3, tokens: 19 }]);
  const [a, b] = await Promise.all([localUsage(home, now), localUsage(home, now)]);
  assert.equal(a, b, 'two requests at once share one read');
});

test('Claude limit readings are read from its live output', () => {
  assert.deepEqual(claudeLimits({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.36, resetsAt: 10 }, seven_day: { utilization: 0.35 } } } }),
    { short: { used: 0.36, resetsAt: 10000 }, week: { used: 0.35, resetsAt: null }, status: 'allowed' });
  assert.equal(claudeLimits({ type: 'rate_limit_event' }), null);
});

test('Plaindesk records its own runs, their tokens and Claude\'s latest limit reading', async () => {
  const { createQueue } = await import('./queue.js');
  const { readFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'usage-q-'));
  const file = join(dir, 'w.json');
  const runAgent = async args => { args.onUsage({ limits: { short: { used: 0.5, resetsAt: null }, week: null } }); args.onUsage({ tokens: 42 }); return 'ok'; };
  const queue = createQueue({ file, projects: [dir], runAgent });
  assert.equal(await queue.checkClaude('claude-haiku-5-5'), null);
  const u = queue.usage();
  assert.equal(u.runs.length, 1);
  assert.equal(u.runs[0].agent, 'claude');
  assert.equal(u.runs[0].model, 'claude-haiku-5-5');
  assert.equal(u.runs[0].tokens, 42);
  assert.equal(u.claude.short.used, 0.5);
  queue.close();
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).usage.runs[0].tokens, 42);
  assert.equal(createQueue({ file, projects: [dir], runAgent }).usage().claude.short.used, 0.5);
});
