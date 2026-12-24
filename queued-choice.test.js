import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue } from './queue.js';

const wait = async f => { for (let i=0; i<400; i++) { if (f()) return; await new Promise(r=>setTimeout(r,5)); } throw Error('timed out'); };
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'queued-choice-'))), project = join(dir,'project'), file=join(dir,'state.json');
  mkdirSync(project); const calls=[]; let release;
  const first = new Promise(r=>release=r);
  const run = async args => { calls.push(args); if (calls.length===1) await first; return {answer:'done', sessionId:'session-123'}; };
  const q = createQueue({file, projects:[project], runAgent:run, runSession:run});
  t.after(()=>{ release(); q.close(); rmSync(dir,{recursive:true,force:true}); });
  const id = q.dispatch({type:'chat',project,prompt:'first',agent:'claude',cloudModel:'sonnet',effort:'high',web:true,edit:true}).chatId;
  return {q,id,project,file,dir,calls,release};
}
test('replacement stores isolated choices and sends selected provider without carrying prior switches', async t => {
  const {q,id,file,calls,release} = setup(t);
  q.dispatch({type:'chatQueue',id,prompt:'old',agent:'claude',web:true});
  q.dispatch({type:'chatQueue',id,prompt:'new',replace:true,agent:'codex',cloudModel:'gpt-6',effort:'medium',mode:'agent', helper:{agent:'ollama',model:'local'},allowAll:true,project:'/elsewhere',arbitrary:'bad'});
  const c=q.snapshot().chats[0];
  assert.equal(c.agent,'claude'); assert.equal(c.web,true); assert.equal(c.edit,true);
  assert.deepEqual(Object.keys(c.next).sort(), ['agent','at','cloudModel','effort','helper','mode','prompt'].sort());
  assert.equal(c.next.prompt,'new');
  assert.deepEqual(JSON.parse(readFileSync(file)).chats[0].next,c.next);
  release(); await wait(()=>calls.length>=2);
  assert.equal(calls[1].agent,'codex'); assert.equal(calls[1].cloudModel,'gpt-6'); assert.equal(calls[1].effort,'medium');
  const sent=q.snapshot().chats[0]; assert.equal(sent.web,undefined); assert.equal(sent.edit,undefined); assert.equal(sent.allowAll,undefined);
});
test('append compatibility and invalid selections do not modify running chat', t => {
  const {q,id}=setup(t);
  q.dispatch({type:'chatQueue',id,prompt:'one',web:true});
  q.dispatch({type:'chatQueue',id,prompt:'two'});
  assert.equal(q.snapshot().chats[0].next.prompt,'one\n\ntwo');
  const before=q.snapshot().chats[0];
  assert.throws(()=>q.dispatch({type:'chatQueue',id,prompt:'bad',replace:true,agent:'gemini',effort:'high'}));
  assert.throws(()=>q.dispatch({type:'chatQueue',id,prompt:'bad',replace:'yes'}));
  assert.deepEqual(q.snapshot().chats[0],before);
});
test('pictures are validated against the queued provider and replacement discards old pictures', t => {
  const {q,id,dir}=setup(t), uploads=join(dir,'uploads'); mkdirSync(uploads);
  const img='12345678-1234-1234-1234-123456789abc.png'; writeFileSync(join(uploads,img),'x');
  q.dispatch({type:'chatQueue',id,prompt:'image',agent:'codex',images:[img]});
  assert.throws(()=>q.dispatch({type:'chatQueue',id,prompt:'append',agent:'ollama'}),/Pictures work/);
  q.dispatch({type:'chatQueue',id,prompt:'replace',replace:true,agent:'ollama',model:'local'});
  assert.equal(q.snapshot().chats[0].next.images,undefined);
});

// A chat whose first reply was stopped, or failed, before it said anything.
async function unanswered(t, { fail = false, images } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'retry-choice-'))), project = join(dir, 'project'), file = join(dir, 'state.json');
  mkdirSync(project); mkdirSync(join(dir, 'uploads')); for (const n of images || []) writeFileSync(join(dir, 'uploads', n), 'x');
  const calls = [];
  const run = async args => {
    calls.push(args);
    if (calls.length > 1) return { answer: 'done', sessionId: 'session-456' };
    if (fail) throw Error('usage limit');
    await new Promise((_, no) => args.signal.addEventListener('abort', () => no(Error('stopped'))));
  };
  const q = createQueue({ file, projects: [project], runAgent: run, runSession: run });
  t.after(() => { q.close(); rmSync(dir, { recursive: true, force: true }); });
  const id = q.dispatch({ type: 'chat', project, prompt: 'hello', agent: 'claude', cloudModel: 'sonnet', effort: 'high', web: true, ...(images ? { images } : {}) }).chatId;
  await wait(() => calls.length === 1);
  if (!fail) q.dispatch({ type: 'stopChat', id });
  await wait(() => q.snapshot().chats[0].status !== 'running');
  return { q, id, calls, chat: () => q.snapshot().chats[0] };
}
test('a message whose reply was stopped before it began can be sent again, once', async t => {
  const { q, id, calls, chat } = await unanswered(t);
  assert.equal(chat().status, 'ready'); assert.deepEqual(chat().messages.map(m => m.role), ['user']);
  q.dispatch({ type: 'chatRetry', id });
  await wait(() => chat().status === 'ready' && calls.length === 2);
  assert.deepEqual(chat().messages.map(m => [m.role, m.content]), [['user', 'hello'], ['assistant', 'done']]);
  assert.equal(calls[1].agent, 'claude'); assert.equal(calls[1].cloudModel, 'sonnet'); assert.equal(calls[1].effort, 'high'); assert.equal(chat().web, true);
  assert.throws(() => q.dispatch({ type: 'chatRetry', id }), /nothing to try again/);
});
test('trying again goes to the AI that is picked now and leaves the old one\'s settings behind', async t => {
  const { q, id, calls, chat } = await unanswered(t, { fail: true });
  assert.equal(chat().status, 'failed');
  q.dispatch({ type: 'chatRetry', id, agent: 'codex', cloudModel: 'gpt-6', effort: 'medium' });
  await wait(() => chat().status === 'ready' && calls.length === 2);
  assert.equal(calls[1].agent, 'codex'); assert.equal(calls[1].cloudModel, 'gpt-6'); assert.equal(calls[1].effort, 'medium');
  assert.equal(chat().agent, 'codex'); assert.equal(chat().web, undefined); assert.equal(chat().error, undefined);
});
test('trying again keeps the pictures, and a choice that cannot take them changes nothing', async t => {
  const img = '12345678-1234-1234-1234-123456789abc.png';
  const { q, id, calls, chat } = await unanswered(t, { fail: true, images: [img] }), before = chat();
  assert.throws(() => q.dispatch({ type: 'chatRetry', id, agent: 'ollama', model: 'local' }), /Pictures work/);
  assert.throws(() => q.dispatch({ type: 'chatRetry', id, agent: 'gemini', effort: 'high' }));
  assert.deepEqual(chat(), before);
  q.dispatch({ type: 'chatRetry', id });
  await wait(() => chat().status === 'ready' && calls.length === 2);
  assert.deepEqual(chat().messages[0].images, [img]);
});
test('Ultracode needs Claude in Agent mode', async t => {
  const { q, id, calls, chat } = await unanswered(t, { fail: true }), before = chat();
  assert.throws(() => q.dispatch({ type: 'chatRetry', id, agent: 'claude', cloudModel: 'opus', effort: 'ultracode' }), /Agent mode/);
  assert.throws(() => q.dispatch({ type: 'chatRetry', id, agent: 'codex', cloudModel: 'gpt-6', effort: 'ultracode', mode: 'agent' }), /Agent mode/);
  assert.deepEqual(chat(), before);
  q.dispatch({ type: 'chatRetry', id, agent: 'claude', cloudModel: 'opus', effort: 'ultracode', mode: 'agent' });
  await wait(() => chat().status === 'ready' && calls.length === 2);
  assert.equal(calls[1].effort, 'ultracode'); assert.equal(calls[1].mode, 'agent');
});
