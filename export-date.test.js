import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('a saved chat carries the date where you are, not the UTC one', () => {
  // 23:30 on 23 December in UTC is already the 24th in Jakarta.
  const code = "import('./export-chat.js').then(m=>console.log(m.chatMarkdown([{project:'/w',created:Date.UTC(2026,11,23,23,30),messages:[{role:'user',content:'hi'}]}])))";
  const started = zone => execFileSync(process.execPath, ['-e', code], { cwd: import.meta.dirname, encoding: 'utf8', env: { ...process.env, TZ: zone } }).match(/Started ([\d-]+)/)[1];
  assert.equal(started('Asia/Jakarta'), '2026-12-24');
  assert.equal(started('UTC'), '2026-12-23');
});
