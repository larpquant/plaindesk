import test from 'node:test';
import assert from 'node:assert/strict';
import { templates, specialists, prepare, profile, readSkills, importSkill } from './public/assistants.js';

test('specialist drafts keep the AI choice and include product guidance', () => {
  const all = [...templates, ...specialists];
  assert.equal(new Set(all.map(item => item.name)).size, all.length);
  for (const item of specialists) {
    assert.deepEqual(profile(item.name, item.instructions, item.preferred), item);
    assert.equal(prepare(item, [], 'Question').who, '');
  }
  assert.match(specialists.find(item => item.name === 'Plaindesk help').instructions, /Scheduled jobs.*Ollama/);
});

test('skills import as visible text and apply only to selected drafts', async () => {
  const skill = await importSkill(new File(['Keep all headings.'], 'Headings.md'));
  const list = readSkills(JSON.stringify([skill]));
  assert.equal(list.at(-1).name, 'Headings');
  const item = { ...templates[0], skills: ['Headings'] };
  const result = prepare(item, [], 'Revise this', list);
  assert.equal(result.prompt, item.instructions + '\n\nHeadings\nKeep all headings.\n\nRevise this');
  assert.equal(prepare(templates[0], [], '', list).prompt, templates[0].instructions + '\n\n');
  assert.throws(() => readSkills(JSON.stringify([skill, skill])), /different/);
  for (const file of [new File(['code'], 'a.js'), new File(['a\0b'], 'a.txt'), new File(['a'.repeat(17000)], 'a.md')])
    await assert.rejects(importSkill(file));
});

test('the five assistants keep the chosen AI and the original request', () => {
  assert.deepEqual(templates.map(item => item.name), ['Documents', 'Spreadsheets', 'Slides', 'Research', 'Writing']);
  for (const item of templates) {
    assert.ok(item.instructions.trim());
    assert.deepEqual(prepare(item, ['claude'], 'My request'), { prompt: item.instructions + '\n\nMy request', who: '' });
  }
});

test('a saved preference never silently switches to another provider', () => {
  const item = profile(' Editor ', ' Check spelling ', 'local:small');
  assert.equal(item.name, 'Editor');
  assert.throws(() => prepare(item, ['claude'], ''), /unavailable/);
  assert.deepEqual(prepare(item, ['local:small'], ''), { who: 'local:small', prompt: 'Check spelling\n\n' });
  assert.throws(() => profile('', 'write', ''));
  assert.throws(() => profile('Editor', ' ', ''));
  assert.throws(() => profile('Editor', 'a'.repeat(4001), ''));
  assert.throws(() => profile('Editor', 'write', {}));
});
