import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';

test('display preferences restore before paint and ignore unsupported values', () => {
  const script = readFileSync(new URL('./public/appearance.js', import.meta.url), 'utf8');
  const load = (accent, width, dark) => {
    const dataset = {};
    const prefs = { 'plaindesk:accent': accent, 'plaindesk:width': width };
    runInNewContext(script, {
      document: { documentElement: { dataset, toggleAttribute() {} } },
      localStorage: { getItem: key => prefs[key] },
      matchMedia: () => ({ matches: dark, addEventListener() {} }),
      MutationObserver: class { observe() {} }
    });
    return dataset;
  };
  for (const accent of ['plum', 'earth', 'blue']) {
    for (const width of ['wide', 'narrow']) {
      assert.deepEqual(load(accent, width, true), { accent, width, text: 'standard', font: 'system', theme: 'system', palette: 'dark' });
    }
  }
  assert.deepEqual(load('other', '5000', false), { accent: 'green', width: 'standard', text: 'standard', font: 'system', theme: 'system', palette: 'light' });
});
