import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runCommand } from './terminal.js';

test('fixed commands validate paths and filter file listings', async t => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'agent-terminal-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await writeFile(path.join(project, 'good.js'), 'const x = 1;');
  await writeFile(path.join(project, '.env'), 'secret');
  await writeFile(path.join(project, 'api-key.txt'), 'secret');
  await mkdir(path.join(project, 'node_modules'));
  await writeFile(path.join(project, 'node_modules', 'x'), 'x');
  assert.equal(await runCommand({ project, command: 'files' }), 'good.js\n');
  assert.equal(await runCommand({ project, command: 'node-check', target: 'good.js' }), '');
  await assert.rejects(runCommand({ project, command: 'node-check', target: '../x' }), /Invalid target/);
  await assert.rejects(runCommand({ project, command: 'other' }), /Unsupported/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(runCommand({ project, command: 'files', signal: controller.signal }), /cancelled/);
});
