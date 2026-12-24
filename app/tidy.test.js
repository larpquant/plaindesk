import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, realpathSync, writeFileSync, existsSync, symlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { organize } from './tidy.js';

function fixture(t) {
  const project = realpathSync(mkdtempSync(join(tmpdir(),'organize-')));
  t.after(() => rmSync(project, { recursive:true }));
  const path = name => join(project,name);
  for (const name of ['A.txt','B.csv','.private.txt','secret.txt','script.js']) writeFileSync(path(name), name);
  symlinkSync(path('A.txt'),path('alias.txt'));
  return { path, run: (op,id,prefix='Old ') => organize([project], { project,op,id,prefix }) };
}
for (const op of ['prefix','sort']) test(op + ' requires a plan, preserves excluded files and supports undo', t => {
  const { path,run } = fixture(t);
  const { files,id } = run(op);
  assert.equal(files.length,2);
  assert.throws(() => run('apply','bad'));
  assert.ok(existsSync(path('A.txt')));
  run('apply',id);
  for (const item of files) assert.equal(readFileSync(path(item.to),'utf8'),item.from);
  run('undo',id);
  assert.ok(existsSync(path('B.csv')));
  assert.ok(!existsSync(path('Tables')));
});
test('collision, path escape, directory alias and stale review are refused before moving anything', t => {
  const { path,run } = fixture(t);
  assert.throws(() => run('prefix',null,'../'));
  const {id} = run('prefix');
  writeFileSync(path('Old B.csv'),'taken');
  assert.throws(() => run('apply',id));
  assert.ok(existsSync(path('A.txt')));
  const sort = run('sort');
  symlinkSync(path('.'),path('Tables'));
  assert.throws(() => run('apply',sort.id));
  const next = run('prefix',null,'New ');
  writeFileSync(path('A.txt'),'changed');
  assert.throws(() => run('apply',next.id));
});
