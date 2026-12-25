import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFiles } from './files.js';
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'files-'))); t.after(() => rmSync(dir, { recursive: true, force: true }));
  let busy = false; const files = createFiles({ projects: () => [dir], busy: () => busy });
  mkdirSync(join(dir, 'docs')); writeFileSync(join(dir, 'a.md'), 'one'); writeFileSync(join(dir, '.env'), 'x'); writeFileSync(join(dir, 'my-secret.txt'), 'x');
  return { dir, go: (op, more) => files({ op, project: dir, ...more }), setBusy: v => { busy = v; } };
}
test('look around, open, save and undo; hidden and secret files and links stay out', t => {
  const { dir, go } = setup(t); symlinkSync('/etc', join(dir, 'link'));
  assert.deepEqual(go('list').entries.map(e => e.name), ['docs', 'a.md']);
  const { version, text } = go('read', { path: 'a.md' }); assert.equal(text, 'one');
  assert.equal(go('save', { path: 'a.md', text: 'two', version }).undo, 'the change to a.md');
  assert.equal(readFileSync(join(dir, 'a.md'), 'utf8'), 'two'); go('undo'); assert.equal(readFileSync(join(dir, 'a.md'), 'utf8'), 'one'); assert.throws(() => go('undo'), /nothing/);
  for (const path of ['../x.md', '/etc/hosts', '.env', 'my-secret.txt', 'link/hosts', '', null]) { assert.throws(() => go('read', { path }), String(path)); assert.throws(() => go('create', { path })); }
  assert.throws(() => createFiles({ projects: () => [], busy: () => false })({ op: 'list', project: dir }), /Choose a folder/);
});
test('a file that changed behind your back is never replaced', t => {
  const { dir, go } = setup(t), { version } = go('read', { path: 'a.md' });
  writeFileSync(join(dir, 'a.md'), 'theirs'); assert.throws(() => go('save', { path: 'a.md', text: 'mine', version }), e => e.conflict); assert.equal(readFileSync(join(dir, 'a.md'), 'utf8'), 'theirs');
  go('save', { path: 'a.md', text: 'mine', version: go('read', { path: 'a.md' }).version }); writeFileSync(join(dir, 'a.md'), 'again'); assert.throws(() => go('undo'), /left as it is/); assert.equal(readFileSync(join(dir, 'a.md'), 'utf8'), 'again');
});
test('new files and folders, new names, and nothing while an assistant works there', t => {
  const { dir, go, setBusy } = setup(t);
  go('create', { path: 'docs/new.md' }); go('create', { path: 'docs/sub', folder: true }); assert.throws(() => go('create', { path: 'a.md' }), /exists/); assert.throws(() => go('create', { path: 'app.exe' }), /text file/);
  go('move', { from: 'docs', to: 'papers' }); assert.ok(existsSync(join(dir, 'papers/new.md'))); go('move', { from: 'a.md', to: 'papers/b.md' }); assert.throws(() => go('move', { from: 'papers/new.md', to: 'papers/b.md' }), /exists/); assert.throws(() => go('move', { from: 'papers', to: 'papers/in' }));
  for (let i = 0; i < 4; i++) go('undo'); assert.deepEqual(go('list').entries.map(e => e.name), ['docs', 'a.md']); assert.deepEqual(go('list', { folder: 'docs' }).entries, []);
  setBusy(true); for (const [op, more] of [['create', { path: 'c.md' }], ['move', { from: 'a.md', to: 'c.md' }], ['undo', {}]]) assert.throws(() => go(op, more), /working in this folder/); assert.ok(go('list').entries.length);
});
