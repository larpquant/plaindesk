import { test } from 'node:test';
import assert from 'node:assert/strict';
import { savedDrafts } from './public/drafts.js';
function memory(start = {}) {
  const m = new Map(Object.entries(start));
  return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); } };
}
test('unsent text survives a reload and goes away when empty', () => {
  const s = memory();
  savedDrafts('chat', s).set('new', 'half a thought');
  const again = savedDrafts('chat', s);
  assert.equal(again.get('new'), 'half a thought');
  again.set('new', '');
  assert.equal(savedDrafts('chat', s).get('new'), '');
  again.set('a', 'x'); again.delete('a');
  assert.equal(s.m.size, 0, 'nothing is left behind');
});
test('only the newest 40 are kept', () => {
  const s = memory(), d = savedDrafts('chat', s);
  for (let i = 0; i < 45; i++) d.set('k' + i, 't' + i);
  assert.equal(d.get('k4'), ''); assert.equal(d.get('k5'), 't5'); assert.equal(d.get('k44'), 't44');
});
test('junk, blocked or full storage never breaks the page', () => {
  for (const junk of ['{', 'null', '[1]', '"x"', '{"new":5}']) assert.equal(savedDrafts('chat', memory({ chat: junk })).get('new'), '');
  const blocked = { getItem() { throw Error('blocked'); }, setItem() { throw Error('full'); }, removeItem() { throw Error('blocked'); } };
  const d = savedDrafts('chat', blocked);
  d.set('new', 'still here'); assert.equal(d.get('new'), 'still here'); d.delete('new');
  assert.equal(savedDrafts('chat', undefined).get('new'), '');
});

test('drafts of a renamed file or folder go along, others stay', () => {
  const box = new Map(), storage = { getItem: k => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: k => box.delete(k) };
  const d = savedDrafts('f', storage);
  d.set('p\na/x.md', '1'); d.set('p\nab.md', '2'); d.rename('p\na', 'p\nb');
  const again = savedDrafts('f', storage);
  assert.deepEqual([again.get('p\nb/x.md'), again.get('p\na/x.md'), again.get('p\nab.md')], ['1', '', '2']);
});
