import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readResult } from './preview.js';
import { csvTable, pagesOf } from './public/preview.js';

test('only saved chat outputs, no private paths, aliases or deleted files', async context => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'results-')));
  context.after(() => rmSync(project, { recursive: true }));
  const names = ['list.csv', 'note.md', 'page.pdf', 'fake.pdf', 'picture.png', '.hidden.txt', '../other.txt', 'keys.txt', 'large.txt', 'gone.txt'];
  const chat = { id: 'one', project, messages: [
    { work: { status: 'done', files: names.map(path => ({ path, status: 'A' })) } },
    { changes: { status: 'applied', files: [{ target: 'gone.txt', after: null }] } },
    { changes: { status: 'pending', files: [{ target: 'draft.txt', after: 'draft' }] } }
  ] };
  for (const name of names.concat('draft.txt', 'other.txt')) {
    if (!name.includes('/')) writeFileSync(join(project, name), 'hello');
  }
  symlinkSync(join(project, 'other.txt'), join(project, 'linked.txt'));
  chat.messages[0].work.files.push({ path: 'linked.txt' });
  writeFileSync(join(project, 'keys.txt'), 'password="private-example"');
  writeFileSync(join(project, 'large.txt'), 'x'.repeat(524289));
  writeFileSync(join(project, 'page.pdf'), '%PDF-1.7');
  const read = file => readResult({ projects: [project], chats: [chat] }, 'one', file);
  assert.ok(!pagesOf(chat).includes('gone.txt'));
  assert.equal((await read('note.md')).bytes.toString(), 'hello');
  assert.equal((await read('list.csv')).bytes.toString(), 'hello');
  assert.equal((await read('page.pdf')).type, 'application/pdf');
  assert.equal((await read('picture.png')).type, 'image/png');
  for (const file of ['other.txt', 'draft.txt', 'linked.txt', 'fake.pdf', '.hidden.txt', '../other.txt', 'keys.txt', 'large.txt', 'gone.txt'])
    assert.equal(await read(file), null, file);
});

test('CSV preview preserves quotes and embedded newlines and escapes cells', () => {
  const html = csvTable('a,"b,c"\r\n"<tag>\n""d""",', value => value.replaceAll('<', '&lt;'));
  assert.equal(html, '<table><tr><td>a</td><td>b,c</td></tr><tr><td>&lt;tag>\n"d"</td><td></td></tr></table>');
});

import { safeDrawing, fileTabs } from './public/preview.js';
test('static geometry only in inline previews', () => {
  assert.match(safeDrawing('<svg viewBox="0 0 10 10"><g><circle cx="5" cy="5" r="2"/></g></svg>'), /xmlns=/);
  for (const bad of ['<script/>','<image href="https://example.invalid"/>','<g onload="x"/>','<path fill="url(x)"/>','<style/>','<g></path>'])
    assert.throws(() => safeDrawing('<svg>' + bad + '</svg>'));
});
test('tabs retain the last six files without duplicates, polling reads only approved file metadata', async t => {
  const tabs = [...'abcdefg'].reduce(fileTabs, []);
  assert.deepEqual(fileTabs(tabs,'d'),[...'bcdefg']);
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'watch-')));
  t.after(() => rmSync(project, { recursive:true }));
  const chat = { id:'one', project, messages:[{work:{status:'done',files:[{path:'file.txt'}]}}] };
  const read = path => readResult({projects:[project],chats:[chat]},'one',path,true);
  writeFileSync(join(project,'file.txt'),'a');
  const before = await read('file.txt');
  assert.deepEqual(Object.keys(before),['version']);
  writeFileSync(join(project,'file.txt'),'ab');
  assert.notEqual((await read('file.txt')).version,before.version);
  assert.equal(await read('other.txt'),null);
});
