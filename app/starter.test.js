import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startFolders, toolFolders } from './starter.js';
const make = t => { const home = realpathSync(mkdtempSync(join(tmpdir(), 'starter-'))), data = join(home, '.plaindesk'), app = join(home, 'plaindesk'); mkdirSync(app); return { home, data, app, mine: join(home, 'Plaindesk Projects') }; };

test('the first start makes a folder for your projects, and later starts keep using it', () => {
  const x = make();
  assert.deepEqual(startFolders(x), [x.mine]);
  mkdirSync(x.data); writeFileSync(join(x.data, 'workspace.json'), '{"tasks":[]}');
  assert.deepEqual(startFolders(x), [x.mine]);
});
test('people who already use Plaindesk see no change', () => {
  for (const file of ['workspace.json', 'projects.json']) {
    const x = make(); mkdirSync(x.data); writeFileSync(join(x.data, file), '{}');
    assert.deepEqual(startFolders(x), [x.app]); assert.equal(existsSync(x.mine), false);
  }
});
test('the app folder stays when your chats or jobs use it', () => {
  const x = make(); mkdirSync(x.data); mkdirSync(x.mine);
  writeFileSync(join(x.data, 'workspace.json'), JSON.stringify({ chats: [{ project: x.app }] }, null, 2));
  assert.deepEqual(startFolders(x), [x.mine, x.app]);
});
test('a file in the way, or a home that cannot be written, falls back to the app folder', () => {
  const x = make(); writeFileSync(x.mine, 'not a folder');
  assert.deepEqual(startFolders(x), [x.app]);
  assert.deepEqual(startFolders({ home: join(x.home, 'missing', 'deep'), data: x.data, app: x.app }), [x.app]);
});
test('looks for AI tools where installers put them, after your own PATH', () => {
  assert.equal(toolFolders('/usr/bin:/opt/homebrew/bin', '/home/kid', '/opt/node/bin/node'), '/usr/bin:/opt/homebrew/bin:/home/kid/.local/bin:/home/kid/.opencode/bin:/usr/local/bin:/opt/node/bin');
  assert.match(toolFolders(undefined, '/home/kid', '/n/node'), /^\/home\/kid\/\.local\/bin:/);
});
