import test from 'node:test';
import assert from 'node:assert/strict';
import { schedules } from './schedules.js';
import { createQueue } from './queue.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const base = new Date(2026, 0, 12, 10).getTime();
const job = { op: 'save', project: '/work', model: 'small', prompt: 'Draft a checklist', next: base + 1000, repeat: 'once' };
const tick = { op: 'tick', list: true };
const finish = () => new Promise(resolve => setImmediate(resolve));

test('interval runs keep their original cadence across missed periods', async () => {
  let now = base, calls = 0;
  const send = schedules([], new Set(['/work']), async () => { calls++; return 'ok'; }, () => {}, () => now).dispatch;
  const save = { ...job, repeat: 'interval', minutes: 15 };
  for (const minutes of [undefined, 0, 1, 5.1, 10081, '5']) assert.throws(() => send({ ...save, minutes }), /minutes/);
  send(save);
  now = job.next + 31 * 60000;
  const [missed] = send(tick);
  assert.equal(missed.next, job.next + 45 * 60000);
  assert.equal(calls, 0);
  now = missed.next - 5000;
  send(tick);
  now += 10000;
  assert.equal(send(tick)[0].next, job.next + 60 * 60000);
  await finish();
  assert.equal(calls, 1);
});

test('only one local text job runs, manual runs preserve pause and history', async () => {
  let now = base, done;
  const calls = [];
  const calendar = schedules([], new Set(['/work']), args => new Promise(resolve => { calls.push(args); done = resolve; }), () => {}, () => now);
  const send = calendar.dispatch;
  send(tick);
  const [{ id }] = send({ ...job, agent: 'claude', mode: 'agent', allowAll: true, write: true });
  now += 1000;
  assert.equal(send(tick)[0].paused, true);
  send(tick);
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0]).sort(), ['agent', 'model', 'project', 'prompt', 'signal']);
  assert.equal(calls[0].agent, 'ollama');
  assert.throws(() => send({ op: 'run', id }), /Stop/);
  done('answer');
  await finish();
  assert.equal(send(tick)[0].history[0].answer, 'answer');
  send({ op: 'run', id });
  send({ op: 'stop', id });
  assert.equal(calls[1].signal.aborted, true);
  done('late');
  await finish();
  assert.equal(send(tick)[0].history[0].status, 'Stopped');
  assert.deepEqual(send({ op: 'delete', id }), []);
});

test('daily and weekly schedules skip missed runs, pause, resume and edit', async () => {
  for (const repeat of ['daily', 'weekly']) {
    let now = base, calls = 0;
    const send = schedules([], new Set(['/work']), async () => { calls++; return 'ok'; }, () => {}, () => now).dispatch;
    const [{ id }] = send({ ...job, repeat });
    now += 120000;
    const [missed] = send(tick);
    assert.equal(missed.history[0].status, 'Missed');
    assert.equal(calls, 0);
    assert.equal(missed.next, job.next + (repeat === 'daily' ? 1 : 7) * 86400000);
    send({ id, op: 'pause' });
    now = missed.next;
    send(tick);
    assert.equal(calls, 0);
    assert.ok(send({ id, op: 'resume' })[0].next > now);
    send({ ...job, id, repeat, next: now + 1000 });
    now += 1000;
    send(tick);
    await finish();
    assert.equal(calls, 1);
  }
});

test('no scheduled work without valid choices and durable state', () => {
  const send = schedules([], new Set(['/work']), () => assert.fail(), () => { throw Error(); }, () => base).dispatch;
  for (const invalid of [{ project: '/else' }, { model: 'cloud' }, { repeat: 'always' }, { next: base }, { prompt: '' }])
    assert.throws(() => send({ ...job, ...invalid }), /Choose/);
  assert.throws(() => send(job), /save/);
  assert.deepEqual(send(tick), []);
});

test('queue persists scheduled history and marks interrupted runs without replay', context => {
  const dir = mkdtempSync(join(tmpdir(), 'calendar-'));
  context.after(() => rmSync(dir, { force: true, recursive: true }));
  const options = { file: join(dir, 'state'), projects: [job.project], runAgent: () => new Promise(() => {}) };
  const queue = createQueue(options);
  const [{ id }] = queue.schedule({ ...job, next: Date.now() + 60000 });
  queue.schedule({ op: 'run', id });
  assert.ok(queue.alerts().busy);
  queue.close();
  const reopened = createQueue(options);
  assert.equal(reopened.schedule(tick)[0].history[0].status, 'Interrupted');
  assert.equal(reopened.alerts().busy, false);
  reopened.close();
});

import { nextCron, fromWords } from './public/calendar.js';
test('cron handles leap dates, steps, weekday ranges, missing and repeated local times', () => {
  const next = (expr,time,zone='UTC') => new Date(nextCron(expr,zone,Date.parse(time))).toISOString();
  assert.equal(next('0 0 29 2 *','2025-02-01'),'2028-02-29T00:00:00.000Z');
  assert.equal(next('*/15 9-10 * * 1-5','2026-01-02T09:10Z'),'2026-01-02T09:15:00.000Z');
  assert.equal(next('30 2 * * *','2026-03-08T05:00Z','America/New_York'),'2026-03-09T06:30:00.000Z');
  assert.equal(next('30 1 * * *','2026-11-01T05:30Z','America/New_York'),'2026-11-02T06:30:00.000Z');
  for (const expr of ['*','*/0 * * * *','0 0 31 2 *']) assert.throws(() => nextCron(expr,'UTC',base));
  assert.throws(() => nextCron('* * * * *','No/Such',base));
});
test('plain language fills a proposal and the scheduler independently calculates the next instant', () => {
  const proposed = fromWords('Every Monday at 1:05 pm, prepare notes');
  assert.deepEqual(proposed,{cron:'5 13 * * 1', prompt:'prepare notes'});
  assert.throws(() => fromWords('sometime soon'));
  const send = schedules([],new Set([job.project]),()=>assert.fail(),()=>{},()=>base).dispatch;
  const [saved] = send({...job,...proposed,repeat:'cron',zone:'Asia/Tokyo'});
  assert.equal(saved.next,nextCron(proposed.cron,'Asia/Tokyo',base));
});

for (const provider of ['claude','codex']) test(provider + ' needs consent, runs read-only and continues only the approved idle chat', async () => {
  const calls = [], chat = { id:'c', agent:provider, project:job.project, messages:[{role:'user',content:'Earlier question'}] };
  const services = { chat:id => id === 'c' && chat, session:async args => { calls.push(args); return { answer:'Report' }; } };
  const send = schedules([],new Set([job.project]),()=>assert.fail(),()=>{},()=>base,services).dispatch;
  const proposal = {...job,provider,model:provider,chatId:'c',mode:'agent',web:true,allowAll:true,effort:'high'};
  assert.throws(() => send(proposal),/Confirm/);
  assert.throws(() => send({...proposal,consent:true,chatId:'other'}),/idle/);
  const [{id}] = send({...proposal,consent:true});
  send({op:'run',id});
  await finish();
  assert.equal(calls[0].mode,'read');
  assert.equal(calls[0].effort,'high');
  assert.equal(calls[0].web,false);
  assert.equal(calls[0].onAsk,undefined);
  assert.equal(calls[0].allowAll,undefined);
  assert.match(calls[0].prompt,/Earlier question/);
  assert.equal(chat.messages.at(-1).content,'Report');
  chat.status = 'running';
  send({op:'run',id});
  await finish();
  assert.equal(calls.length,1);
});

test('a missed run is caught up once when asked, and settings keep the Mac awake only while a job is on', async () => {
  let now = base, calls = 0, killed = 0, started = 0;
  const child = () => { started++; return { on() {}, kill() { killed++; } }; }, settings = {};
  const calendar = schedules([], new Set([job.project]), async () => { calls++; return 'ok'; }, () => {}, () => now, { settings, caffeinate: child });
  const [{ id }] = calendar.dispatch({ ...job, repeat: 'daily', next: now + 60000, catchUp: true });
  assert.deepEqual(calendar.settings(), { background: false, awake: false }); assert.equal(started, 0); assert.equal(calendar.alerts().keep, false);
  calendar.dispatch({ op: 'settings', awake: true, background: true });
  assert.equal(started, 1); assert.equal(calendar.alerts().keep, true); assert.throws(() => calendar.dispatch({ op: 'settings', awake: 'yes' }));
  now += 5 * 86400000;
  const [caught] = calendar.dispatch(tick);
  await finish();
  assert.equal(calls, 1); assert.ok(caught.next > now); assert.equal(calendar.dispatch({ op: 'list' })[0].history.length, 1);
  assert.equal(calendar.alerts().jobs[0].status, 'Done');
  calendar.dispatch({ op: 'pause', id });
  assert.equal(killed, 1); assert.equal(calendar.alerts().keep, false);
  calendar.close();
});
test('jobs run by themselves, without a page asking', async t => {
  let calls = 0, now = base;
  const calendar = schedules([], new Set([job.project]), async () => { calls++; return 'ok'; }, () => {}, () => now);
  t.after(() => calendar.close());
  calendar.dispatch({ ...job, repeat: 'once', next: now + 1000 });
  calendar.begin(5);
  now += 2000;
  for (let i = 0; i < 100 && !calls; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(calls, 1);
});
test('your own service can run a job after you agree', async () => {
  const calls = [], send = schedules([], new Set([job.project]), async a => { calls.push(a); return 'ok'; }, () => {}, () => base, { session: async () => assert.fail() }).dispatch;
  const values = { ...job, provider: 'service', model: 'm-0123456789ab' };
  assert.throws(() => send(values), /Confirm/); assert.throws(() => send({ ...values, model: 'gpt', consent: true }), /Confirm/);
  const [{ id }] = send({ ...values, consent: true }); send({ op: 'run', id }); await finish();
  assert.equal(calls[0].agent, 'service'); assert.equal(calls[0].cloudModel, 'm-0123456789ab');
});
