import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, writeFile, mkdir, symlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scanSources } from './scan.js';

test('reads eligible source files and excludes sensitive, binary, hidden and linked files', async () => {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'scan-')));
  try {
    await writeFile(path.join(dir, 'ok.js'), 'export const ok = true;');
    await writeFile(path.join(dir, 'secret.py'), 'x = 1');
    await writeFile(path.join(dir, 'key.js'), 'const password = "a-long-password"');
    await writeFile(path.join(dir, 'binary.py'), Buffer.from([0xff]));
    await mkdir(path.join(dir, '.hidden'));
    await writeFile(path.join(dir, '.hidden', 'x.js'), 'x');
    await symlink('/etc', path.join(dir, 'linked'));
    const result = await scanSources(dir);
    assert.deepEqual([...result.sources.keys()], ['ok.js']);
    assert.equal(result.truncated, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
