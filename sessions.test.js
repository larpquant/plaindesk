import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sessions } from './sessions.js';

test('sanitizes metadata, skips symlinks and tolerates partial records', async () => {
  const home = await mkdtemp(join(tmpdir(), 'agent-sessions-'));
  try {
    const dir = join(home, '.codex/sessions/2026/01/01'); await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'session.jsonl'), JSON.stringify({timestamp:'2026-01-01T00:00:00Z',payload:{cwd:'/secret/my-project',model:'example'}}) + '\n{partial');
    await symlink(join(dir, 'session.jsonl'), join(dir, 'linked.jsonl'));
    const result = await sessions(home);
    assert.equal(result.length, 1); assert.equal(result[0].project, 'my-project');
    assert.equal(result[0].model, 'example'); assert.equal(result[0].started, Date.parse('2026-01-01T00:00:00Z'));
    assert.equal(result[0].tokens, null); assert(!JSON.stringify(result).includes('/secret'));
    assert.deepEqual(await sessions(home), result);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('reads provider-specific usage without exposing chat text', async () => {
  const home = await mkdtemp(join(tmpdir(), 'agent-usage-'));
  try {
    const fixtures = [
      ['.claude/projects/demo/a.jsonl', {type:'assistant',cwd:'/private/demo',message:{model:'test-model',content:'private text',usage:{input_tokens:10,output_tokens:5}}}],
      ['.codex/sessions/log.jsonl', {payload:{info:{total_token_usage:{total_tokens:42}}}}],
      ['.gemini/tmp/demo/chats/session.json', {messages:[{model:'gemini',content:'private text'}]}]
    ];
    for (const [path,record] of fixtures) {
      await mkdir(join(home,path,'..'),{recursive:true});
      await writeFile(join(home,path),JSON.stringify(record));
    }
    const rows = await sessions(home);
    assert.equal(rows.find(s=>s.agent==='claude').tokens,15);
    assert.equal(rows.find(s=>s.agent==='codex').tokens,42);
    assert.equal(rows.find(s=>s.agent==='gemini').model,'gemini');
    assert(!JSON.stringify(rows).includes('private'));
  } finally { await rm(home, {recursive:true,force:true}); }
});
