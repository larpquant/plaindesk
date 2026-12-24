import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const freePort = () => new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
// Starts Plaindesk the way `npm start` does, with a pretend `open` command that only writes down the address.
function setup() {
  const home = mkdtempSync(join(tmpdir(), 'start-')), bin = join(home, 'bin'), log = join(home, 'opened');
  mkdirSync(bin);
  for (const name of ['open', 'xdg-open']) { writeFileSync(join(bin, name), `#!/bin/sh\necho "$1" >> "${log}"\n`); chmodSync(join(bin, name), 0o755); }
  return { home, log, run(t, env = {}) {
    const child = spawn(process.execPath, [join(here, 'start.js')], { env: { ...process.env, HOME: home, PATH: bin + ':' + process.env.PATH, PLAINDESK_DATA: join(home, 'data'), PLAINDESK_PROJECTS: '', ...env } });
    child.text = ''; for (const s of [child.stdout, child.stderr]) s.on('data', d => { child.text += d; });
    child.done = new Promise(r => child.on('exit', code => r(code)));
    t.after(async () => { child.kill('SIGTERM'); await child.done; });
    return child;
  } };
}
async function until(check, what) { for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail('Timed out: ' + what()); }
const opened = s => existsSync(s.log) ? readFileSync(s.log, 'utf8').trim().split('\n').length : 0;
const pidAt = port => fetch(`http://127.0.0.1:${port}/api/alerts`, { headers: { 'X-Plaindesk': '1' } }).then(r => r.json()).then(b => b.pid);
const stop = (port, flag = '', env = {}) => new Promise(r => spawn(process.execPath, [join(here, 'stop.js'), ...(flag ? [flag] : [])], { env: { ...process.env, PORT: port, ...env } }).on('exit', r));
// A pretend Plaindesk (a program called server.js) that says an AI is working. `old` answers like versions before this one.
async function busyCopy(t, { old = false, busy = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'copy-')), port = await freePort();
  writeFileSync(join(dir, 'server.js'), `require('http').createServer((q, r) => r.end(JSON.stringify({ tasks: [{ id: 'a', status: '${busy ? 'running' : 'completed'}' }], chats: [], ...(${old} ? {} : { busy: ${busy}, pid: process.pid }) }))).listen(${port}, '127.0.0.1')`);
  const child = spawn(process.execPath, [join(dir, 'server.js')]); busyCopy.pid = child.pid; t.after(() => child.kill('SIGKILL'));
  await until(() => answers(port), 'the pretend copy');
  return port;
}
const answers = port => fetch(`http://127.0.0.1:${port}/api/alerts`, { headers: { 'X-Plaindesk': '1' } }).then(r => r.ok, () => false);

test('starting opens the page, and starting again gives you a fresh copy', async t => {
  const s = setup(), port = await freePort(), first = s.run(t, { PORT: port });
  await until(() => existsSync(s.log), () => first.text);
  assert.equal(readFileSync(s.log, 'utf8'), `http://127.0.0.1:${port}/\n`);
  assert.ok(existsSync(join(s.home, 'Plaindesk Projects')));
  const old = await pidAt(port); assert.ok(old > 1);
  const second = s.run(t, { PORT: port });
  await until(() => opened(s) === 2, () => second.text);
  assert.equal(await first.done, 0, 'the old copy ends without an error'); assert.match(first.text, /closed/);
  const fresh = await pidAt(port); assert.ok(fresh > 1 && fresh !== old, 'a new server answers');
  second.kill('SIGTERM'); assert.equal(await second.done, 0);
  assert.equal(await answers(port), false, 'stopping it stops the server too');
});
test('starting again while an AI works leaves it working and only opens the page', async t => {
  const s = setup(), port = await busyCopy(t);
  const child = s.run(t, { PORT: port });
  assert.equal(await child.done, 0); assert.match(child.text, /still working/); await until(() => opened(s) === 1, () => child.text);
  assert.ok(await answers(port));
});
test('closing the Mac app stops the server; it is left alone while busy unless you say so', async t => {
  const s = setup(), port = await freePort(), app = s.run(t, { PORT: port, PLAINDESK_OPEN: '0' });
  await until(() => answers(port), () => app.text);
  assert.equal(await stop(port), 0); assert.equal(await answers(port), false); assert.equal(await stop(port), 0, 'nothing to stop is fine');
  const busy = await busyCopy(t);
  assert.equal(await stop(busy), 1); assert.ok(await answers(busy));
  assert.equal(await stop(busy, '--force'), 0); assert.equal(await answers(busy), false);
});
test('an older version without its own number is found and stopped', async t => {
  const s = setup(), port = await busyCopy(t, { old: true, busy: false }), pid = busyCopy.pid;
  writeFileSync(join(s.home, 'bin', 'lsof'), `#!/bin/sh\necho ${pid}\n`); chmodSync(join(s.home, 'bin', 'lsof'), 0o755);
  assert.equal(await stop(port, '', { PATH: join(s.home, 'bin') + ':' + process.env.PATH }), 0); assert.equal(await answers(port), false);
});
test('never stops a program that is not Plaindesk, whatever number it gives', async t => {
  const victim = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']); t.after(() => victim.kill());
  const liar = createServer((q, r) => r.end(JSON.stringify({ tasks: [], chats: [], pid: victim.pid }))); await new Promise(r => liar.listen(0, '127.0.0.1', r)); t.after(() => liar.close());
  assert.equal(await stop(liar.address().port, '--force'), 1);
  assert.equal(victim.exitCode, null); assert.equal(victim.signalCode, null);
});
test('another program on the port is explained in plain words', async t => {
  const s = setup(), other = createServer((q, r) => r.end('hello')); await new Promise(r => other.listen(0, '127.0.0.1', r)); t.after(() => other.close());
  const child = s.run(t, { PORT: other.address().port });
  assert.equal(await child.done, 1); assert.match(child.text, /Another program is using/); assert.doesNotMatch(child.text, /at .*\.js:\d+/); assert.equal(existsSync(s.log), false);
});
test('PLAINDESK_OPEN=0 starts without opening the browser', async t => {
  const s = setup(), port = await freePort(), child = s.run(t, { PORT: port, PLAINDESK_OPEN: '0' });
  await until(() => answers(port), () => child.text); await new Promise(r => setTimeout(r, 300));
  assert.equal(existsSync(s.log), false); assert.match(child.text, new RegExp(`127.0.0.1:${port}`));
});
test('people who already have chats keep the whole Plaindesk folder, not the code folder inside it', async t => {
  const s = setup(), port = await freePort(); mkdirSync(join(s.home, 'data')); writeFileSync(join(s.home, 'data', 'projects.json'), '{}');
  const child = s.run(t, { PORT: port, PLAINDESK_OPEN: '0' });
  await until(() => answers(port), () => child.text);
  const { projects } = await fetch(`http://127.0.0.1:${port}/api/workspace`, { headers: { 'X-Plaindesk': '1' } }).then(r => r.json());
  assert.deepEqual(projects, [realpathSync(join(here, '..'))]); assert.ok(existsSync(join(projects[0], 'Start Plaindesk.command')));
});
test('uses its own address everywhere, so a different app on 4178 is never touched', () => {
  for (const file of ['start.js', 'stop.js', 'server.js', 'macos/main.swift', '../docs/details.md']) {
    const text = readFileSync(join(here, file), 'utf8');
    assert.match(text, /\b4280\b/, file); assert.doesNotMatch(text, /\b4178\b/, file);
  }
});
