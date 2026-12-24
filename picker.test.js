import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from './server.js';

test('source picker is scoped and filters files', async () => {
  const project = await realpath(await mkdtemp(join(tmpdir(), 'agent-picker-')));
  const server = createServer({snapshot: () => ({projects: [project]})});
  try {
    await mkdir(join(project, 'src'));
    await mkdir(join(project, 'node_modules'));
    await writeFile(join(project, 'src', 'ok.js'), 'const x = 1');
    await writeFile(join(project, 'src', 'secret.js'), 'secret');
    await writeFile(join(project, 'src', 'large.py'), 'x'.repeat(128 * 1024 + 1));
    await writeFile(join(project, 'src', 'medium.py'), 'x'.repeat(9000));
    await writeFile(join(project, 'notes.md'), '# notes');
    await writeFile(join(project, 'photo.png'), 'not text');
    await writeFile(join(project, 'node_modules', 'skip.js'), 'x');
    await symlink(join(project, 'src'), join(project, 'linked'));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/sources?project=${encodeURIComponent(project)}`;
    assert.equal((await fetch(url)).status, 403);
    const response = await fetch(url, {headers:{'X-Plaindesk':'1'}});
    assert.deepEqual(await response.json(), {files:['notes.md', 'src/medium.py', 'src/ok.js'], truncated:false});
    assert.equal((await fetch(url.replace(encodeURIComponent(project), encodeURIComponent('/tmp')), {headers:{'X-Plaindesk':'1'}})).status, 403);
  } finally { server.close(); await rm(project, {recursive:true, force:true}); }
});
