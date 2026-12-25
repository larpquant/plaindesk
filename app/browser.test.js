// Clicks through the real page in a browser, with made-up answers from the server. Skipped when Playwright is not
// installed: Plaindesk itself needs no packages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from './server.js';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const skip = chromium ? false : 'Playwright is not installed';
let browser, server, base;
const folders = [];
before(async () => {
  if (skip) return;
  server = createServer({ snapshot: () => ({ projects: ['/work/site', ...folders], tasks: [], chats: [], plans: [] }), busyIn: () => false, dispatch() {} });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/';
  browser = await chromium.launch({ executablePath: process.env.PLAINDESK_TEST_BROWSER || undefined });
});
// Chrome sometimes never confirms that it closed; that must not hold up the result.
after(async () => { let timer; await Promise.race([browser?.close(), new Promise(r => { timer = setTimeout(r, 4000); })]); clearTimeout(timer); server?.close(); server?.closeAllConnections(); });

const claude = [{ id: 'claude-x', name: 'Claude X', efforts: ['low', 'medium'] }];
const fake = (over = {}) => ({ projects: ['/work/site'], memory: {}, rules: {}, tasks: [], chats: [], plans: [], folderLabels: {}, canPickFolder: false,
  providers: { claude: true, codex: false, ollama: false, gemini: false, freebuff: true }, models: [], cloud: { claude, codex: [], gemini: [] }, model: 'qwen3.5:4b', geminiModel: 'g', ...over });
const none = { providers: { claude: false, codex: false, ollama: false, gemini: false, freebuff: true } };
const plan = (over = {}) => ({ id: 'p1', goal: 'Make a page', project: '/work/site', agent: 'claude', workers: [], size: 1, check: 'node-check', status: 'ready', current: 0, created: 1, updated: 1, steps: [{ text: 'Write it', files: ['index.html'], status: 'planned' }], ...over });
const job = (over = {}) => ({ id: 't1', project: '/work/site', agent: 'claude', prompt: 'Read this', status: 'completed', output: 'Done', workers: [], created: 1, updated: 1, lite: true, ...over });

// Opens the page on `hash`. `act` answers what the page sends (it may change `state`); everything sent is in `sent`.
async function open(t, hash, state = fake(), { act = () => {}, available = () => true, storage = {}, width = 1280, height = 820, userAgent } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...(userAgent ? { userAgent } : {}) });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const page = await context.newPage(), sent = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await context.addInitScript(s => { if (!sessionStorage.started) { sessionStorage.started = 1; for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); } }, storage);
  await page.route('**/api/workspace', async route => {
    const r = route.request();
    if (!available()) return route.fulfill({status: 503, json: { error: 'Temporarily offline' }});
    if (r.method() === 'POST') { const a = r.postDataJSON(); sent.push(a); const bad = await act(a, state); if (bad) return route.fulfill({ status: 400, json: { error: bad } }); }
    return route.fulfill({ json: state });
  });
  await page.route('**/api/status', route => route.fulfill({ json: { agents: ['codex', 'claude', 'gemini', 'ollama'].map(id => ({ id, installed: id === 'claude', running: false })), sessions: [], updated: Date.now() } }));
  await page.goto(base + hash);
  t.after(() => assert.deepEqual(errors, [], 'no errors in the page'));
  return { page, sent, state, go: h => page.evaluate(x => { location.hash = x; }, h) };
}
const pause = ms => new Promise(r => setTimeout(r, ms));
const reply = (a, state, text = 'Hello') => { state.chats = [{ id: 'c1', agent: a.agent, cloudModel: a.cloudModel, project: a.project, status: 'ready', created: 1, updated: 1, messages: [{ role: 'user', content: a.prompt }, { role: 'assistant', content: text, model: 'Claude Code' }] }]; };

test('leaving Chat while a message is sent does not bring it back as unsent', { skip }, async t => {
  const { page, sent, go } = await open(t, '#chat', fake(), { act: async (a, state) => { await pause(500); reply(a, state); } });
  await page.fill('#chat-draft', 'my question'); await page.keyboard.press('Enter');
  await pause(100); await go('tasks'); await page.waitForSelector('#prompt', { state: 'attached' }); await pause(800);
  assert.equal(await page.locator('.chat-layout').count(), 0, 'Chat is not drawn over the page you went to');
  await go('chat'); await page.waitForSelector('#chat-draft');
  assert.equal(await page.inputValue('#chat-draft'), '');
  assert.equal(sent.filter(a => a.type === 'chat').length, 1);
});

test('a message that could not be sent stays in the box', { skip }, async t => {
  const { page } = await open(t, '#chat', fake(), { act: () => 'No room' });
  await page.fill('#chat-draft', 'keep me'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => /No room/.test(document.querySelector('#notice')?.textContent));
  assert.equal(await page.inputValue('#chat-draft'), 'keep me');
});

test('typed text survives a reload in Chat, Projects, Quick job and Rules', { skip }, async t => {
  const { page, go } = await open(t, '#chat');
  await page.fill('#chat-draft', 'chat text');
  await go('project-mode'); await page.fill('#goal', 'project text');
  await go('tasks'); await page.fill('#prompt', 'job text');
  await go('memory'); await page.fill('#rules', 'rule text');
  await page.reload(); await page.waitForSelector('#rules');
  assert.equal(await page.inputValue('#rules'), 'rule text');
  await go('tasks'); assert.equal(await page.inputValue('#prompt'), 'job text');
  await go('project-mode'); assert.equal(await page.inputValue('#goal'), 'project text');
  await go('chat'); assert.equal(await page.inputValue('#chat-draft'), 'chat text');
});

test('Projects starts with an AI that works', { skip }, async t => {
  const { page, sent } = await open(t, '#project-mode', fake(), { act: (a, state) => { if (a.type === 'plan') state.plans = [plan()]; } });
  await page.fill('#goal', 'Make a page');
  await page.click('#plan-form [type=submit]');
  await page.waitForSelector('#plan-start');
  assert.equal(sent[0].agent, 'claude');
});

test('a reply shows real lists, and copying it gives the original text', { skip }, async t => {
  const state = fake(); reply({ agent: 'claude', cloudModel: 'claude-x', project: '/work/site', prompt: 'hi' }, state, '- one\n- **two**');
  const { page } = await open(t, '#chat', state);
  await page.evaluate(() => { navigator.clipboard.writeText = async x => { window.copied = x; }; });
  await page.click('.recent'); await page.waitForSelector('.chat-content li');
  assert.equal(await page.locator('.chat-content li').count(), 2);
  await page.hover('.msg.assistant'); await page.click('.copy-msg');
  assert.equal(await page.evaluate(() => window.copied), '- one\n- **two**');
});

test('the main links are New chat, Projects and Settings', { skip }, async t => {
  const { page } = await open(t, '');
  await page.waitForSelector('#chat-draft');
  assert.deepEqual((await page.locator('nav a > span').allTextContents()).map(s => s.trim()), ['New chat', 'Projects', 'Settings']);
  assert.equal(await page.locator('dialog[open]').count(), 0, 'nothing is in the way on the first visit');
});

test('old links still open and show a way back', { skip }, async t => {
  const { page, go } = await open(t, '#chat');
  for (const [hash, title, back, parent] of [['tasks', 'Quick job', '#project-mode', 'Projects'], ['memory', 'Rules & notes', '#settings', 'Settings'], ['overview', 'Overview', '#settings', 'Settings'],
    ['agents', 'AI tools', '#settings', 'Settings'], ['sessions', 'Past sessions', '#settings', 'Settings'], ['usage', 'Usage', '#settings', 'Settings'], ['git', 'Git', '#settings', 'Settings'], ['projects', 'Folders', '#settings', 'Settings']]) {
    await go(hash);
    await page.waitForFunction(x => document.querySelector('h1').textContent === x, title);
    assert.equal(await page.getAttribute('#back', 'href'), back, hash);
    assert.equal((await page.textContent('nav a.active')).trim(), parent, hash);
  }
  await go('settings'); await page.waitForSelector('.setup-list');
  assert.equal(await page.isVisible('#back'), false);
});

test('Settings shows the AIs and leads to every other page', { skip }, async t => {
  const { page } = await open(t, '#settings');
  await page.waitForSelector('.setup-list');
  assert.match(await page.textContent('[data-ai=claude] .badge'), /Ready/);
  await page.click('.advanced-pages summary');
  assert.deepEqual(await page.locator('.advanced-pages a').evaluateAll(a => a.map(x => x.getAttribute('href'))), ['#overview', '#memory', '#agents', '#sessions', '#usage', '#git', '#projects']);
  await page.click('.advanced-pages a[href="#memory"]');
  await page.waitForSelector('#rules');
});

test('Settings stays as you left it while the page refreshes, and notices a new AI', { skip }, async t => {
  const { page, state } = await open(t, '#settings', fake(none));
  await page.waitForSelector('.setup-list'); await page.click('[data-ai=codex] summary');
  await page.click('[data-recheck]'); await page.waitForFunction(() => /Nothing new/.test(document.querySelector('.setup-foot [role=status]')?.textContent));
  assert.equal(await page.getAttribute('[data-ai=codex]', 'open'), '');
  state.providers = { ...state.providers, codex: true };
  await page.click('[data-recheck]'); await page.waitForSelector('[data-ai=codex] .badge.green');
});

test('the menu shows how many things wait for you', { skip }, async t => {
  const { page } = await open(t, '#chat', fake({ plans: [plan()], tasks: [job({ id: 'r', status: 'review', proposal: { id: 'x', files: [] }, targets: [] })] }));
  await page.waitForSelector('nav a[data-count]');
  assert.equal(await page.getAttribute('nav a[href="#project-mode"]', 'data-count'), '2');
});

test('the menu fits a phone', { skip }, async t => {
  const { page, go } = await open(t, '#chat', fake(), { width: 390 });
  for (const h of ['chat', 'project-mode', 'tasks', 'settings', 'memory']) {
    await go(h); await pause(200);
    assert.equal(await page.locator('nav a:visible').count(), 3, h);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390, h + ' does not scroll sideways');
  }
});

test('Chat puts the model, effort and folder directly in the composer', { skip }, async t => {
  const { page, sent } = await open(t, '#chat', fake({ projects: ['/work/site', '/work/shop'] }), { act: (a, state) => reply(a, state) });
  await page.waitForSelector('#chat-draft');
  for (const control of ['[data-menu="0"]', '[data-menu="effort-0"]', '#chat-folder']) assert.ok(await page.isVisible(control), control);
  assert.match(await page.textContent('.who-answers'), /Claude.*“site”/s);
  await page.selectOption('#chat-folder', '/work/shop');
  assert.match(await page.textContent('.who-answers'), /“shop”/);
  await page.click('[data-menu="effort-0"]'); await page.fill('.effort-range', '0'); await page.keyboard.press('Escape');
  await page.fill('#chat-draft', 'hi'); await page.click('[aria-label=Send]');
  await page.waitForSelector('.msg.assistant');
  assert.deepEqual([sent[0].agent, sent[0].project, sent[0].effort], ['claude', '/work/shop', 'low']);
});

test('the web page example turns on file suggestions, which you can see and turn off', { skip }, async t => {
  const { page, sent } = await open(t, '#chat', fake(), { act: (a, state) => reply(a, state) });
  await page.click('.starters button:has-text("Make a web page")');
  assert.equal(await page.locator('[data-off=edit]').count(), 1);
  await page.keyboard.type('cats'); await page.keyboard.press('Enter'); await page.waitForSelector('.msg.assistant');
  assert.equal(sent[0].edit, true); assert.match(sent[0].prompt, /web page about cats$/);
});

test('clicking a second example replaces the first and keeps your own words', { skip }, async t => {
  const { page } = await open(t, '#chat');
  await page.click('.starters button:has-text("Explain something")'); await page.keyboard.type('gravity');
  await page.click('.starters button:has-text("Help me write")');
  assert.equal(await page.inputValue('#chat-draft'), 'Help me write: gravity');
});

test('with no AI, Chat shows how to add one and starts by itself once it is there', { skip }, async t => {
  const { page, state } = await open(t, '#chat', fake(none));
  await page.waitForSelector('.setup-list');
  assert.equal(await page.locator('#chat-draft').count(), 0);
  assert.doesNotMatch(await page.textContent('body'), /undefined/);
  state.models = ['qwen3.5:4b']; state.providers = { ...state.providers, ollama: true };
  await page.click('[data-recheck]'); await page.waitForSelector('#chat-draft');
  assert.match(await page.textContent('.who-answers'), /on this computer/);
});

test('an open chat whose AI is gone, or failed, points to the setup', { skip }, async t => {
  const state = fake(none); reply({ agent: 'claude', project: '/work/site', prompt: 'hi' }, state);
  Object.assign(state.chats[0], { status: 'failed', error: 'Not logged in' }); state.chats[0].messages.pop();
  const { page } = await open(t, '#chat', state);
  await page.click('.recent'); await page.waitForSelector('.chat-error');
  assert.equal(await page.locator('.chat-error a[href="#settings"]').count(), 1);
  assert.match(await page.textContent('.who-answers'), /No AI is ready/);
  await page.click('[data-menu=opts]'); assert.doesNotMatch(await page.textContent('.opts-menu'), /undefined/);
});

test('a new project is one box, a folder and one button', { skip }, async t => {
  const { page, sent } = await open(t, '#project-mode', fake(), { act: (a, state) => { if (a.type === 'plan') state.plans = [plan({ goal: a.goal })]; } });
  await page.waitForSelector('#goal');
  assert.equal(await page.locator('.project-side').count(), 0, 'no empty list next to it');
  assert.deepEqual(await page.locator('#plan-form :is(textarea,select,input):visible').evaluateAll(x => x.map(e => e.id)), ['goal', 'plan-folder']);
  await page.click('[data-example="1"]'); assert.match(await page.inputValue('#goal'), /quiz/i);
  await page.click('[data-example="2"]'); assert.match(await page.inputValue('#goal'), /to-do/i, 'another example replaces it');
  await page.fill('#goal', 'My own idea'); await page.click('[data-example="1"]');
  assert.equal(await page.inputValue('#goal'), 'My own idea', 'your own words are never replaced');
  await page.click('.more-box > summary'); await page.selectOption('#plan-size', '2'); await page.click('#add-helper');
  await page.waitForSelector('#helper-0'); assert.equal(await page.isVisible('#plan-size'), true, 'More options stays open');
  await page.click('#plan-form [type=submit]'); await page.waitForSelector('#plan-start');
  assert.deepEqual([sent[0].goal, sent[0].size, sent[0].check, sent[0].workers.length], ['My own idea', 2, 'node-check', 1]);
  assert.equal(await page.locator('.project-side').count(), 1);
});

test('Quick job is one box, a folder and one button, and keeps everything else', { skip }, async t => {
  const { page, sent } = await open(t, '#project-mode', fake(), { act: (a, state) => { if (a.type === 'run') state.tasks = [job({ prompt: a.prompt, status: 'running' })]; } });
  await page.click('a[href="#tasks"]'); await page.waitForSelector('#prompt');
  assert.deepEqual(await page.locator('#workspace :is(textarea,select,input):visible').evaluateAll(x => x.map(e => e.id)), ['prompt', 'project']);
  assert.equal(await page.isVisible('#results'), false); assert.equal(await page.isVisible('.queue-strip'), false);
  await page.fill('#prompt', 'Read this'); await page.click('#submit');
  await page.waitForSelector('#results:visible'); assert.equal(sent[0].agent, 'claude'); assert.equal(sent[0].prompt, 'Read this');
  await page.click('.more-box > summary');
  for (const id of ['assignee', 'starter', 'attach', 'store-prompt', 'templates', 'to-plan', 'task-web']) assert.equal(await page.isVisible('#' + id), true, id);
  await page.click('.terminal summary'); assert.equal(await page.isVisible('#run-command'), true);
});

test('a quick job with a local AI can suggest changes to chosen files', { skip }, async t => {
  const { page, sent } = await open(t, '#tasks', fake({ models: ['qwen3.5:4b'], providers: { ollama: true, freebuff: true } }));
  page.on('dialog', d => d.accept());
  await page.fill('#prompt', 'Fix it'); await page.click('.more-box > summary'); await page.check('#write'); await page.fill('#target', 'a.py');
  assert.deepEqual(await page.locator('#check option').evaluateAll(o => o.map(x => x.value)), ['node-check', 'node-test', 'python-test']);
  await page.click('#submit'); await pause(200);
  assert.deepEqual([sent[0].write, sent[0].targets, sent[0].check, sent[0].trusted], [true, ['a.py'], 'node-check', false]);
});

test('reusing an old job keeps a check that is no longer in the list', { skip }, async t => {
  const old = job({ agent: 'ollama', status: 'cancelled', check: 'python-check', targets: ['a.py'], lite: false });
  const { page } = await open(t, '#tasks', fake({ models: ['qwen3.5:4b'], providers: { ollama: true, freebuff: true }, tasks: [old] }));
  await page.click('[data-id=t1]'); await page.click('#reuse');
  assert.equal(await page.inputValue('#check'), 'python-check');
});

test('with no AI, Projects and Quick job show how to add one', { skip }, async t => {
  const { page, go, state } = await open(t, '#project-mode', fake(none));
  await page.waitForSelector('.setup-list'); assert.equal(await page.locator('#goal').count(), 0);
  await go('tasks'); await page.waitForSelector('#workspace .setup-list'); assert.equal(await page.locator('#submit').count(), 0);
  await page.click('#use-freebuff'); await page.waitForSelector('#submit'); assert.equal(await page.inputValue('#assignee'), 'freebuff');
  await page.reload(); await page.waitForSelector('#workspace .setup-list');
  state.models = ['qwen3.5:4b']; state.providers = { ...state.providers, ollama: true };
  await page.click('[data-recheck]'); await page.waitForSelector('#submit'); assert.equal(await page.inputValue('#assignee'), 'ollama');
});

test('on a phone, More options opens on the screen', { skip }, async t => {
  const { page } = await open(t, '#chat', fake(), { width: 390 });
  await page.click('[data-menu=opts]'); await pause(300);
  const box = await page.locator('.opts-menu').boundingBox();
  assert.ok(box.y >= 0 && box.x >= 0 && box.y + box.height <= 820 && box.x + box.width <= 390, JSON.stringify(box));
  await page.keyboard.press('Escape'); await page.click('[data-menu="0"]'); await pause(300);
  const ai = await page.locator('.model-menu').boundingBox();
  assert.ok(ai.y >= 0 && ai.y + ai.height <= 820, JSON.stringify(ai));
});

test('picking Freebuff in Quick job stays picked', { skip }, async t => {
  const { page } = await open(t, '#tasks');
  await page.waitForSelector('#prompt'); await page.click('.more-box > summary');
  await page.selectOption('#assignee', 'freebuff');
  assert.equal(await page.inputValue('#assignee'), 'freebuff');
  assert.equal(await page.textContent('#submit'), 'Prepare prompt');
});

test('Chat sits in the middle and its box shows one outline while you type', { skip }, async t => {
  const { page } = await open(t, '#chat');
  await page.focus('#chat-draft');
  const [box, main, outline] = await page.evaluate(() => [...['.composer', 'main'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return r.x + r.width / 2; }), getComputedStyle(document.querySelector('#chat-draft')).outlineStyle]);
  assert.ok(Math.abs(box - main) < 2, `${box} and ${main}`); assert.equal(outline, 'none');
});

// A chat that made web pages in a real folder; Preview shows them.
async function made(t, files, { width } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pages-')));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  t.after(() => rmSync(dir, { recursive: true }));
  folders.push(dir);
  const state = fake({ projects: [dir] });
  const chat = (id, title, changes) => ({ id, title, agent: 'claude', cloudModel: 'claude-x', project: dir, status: 'ready', created: 1, updated: 1, messages: [{ role: 'user', content: title }, { role: 'assistant', content: 'Here it is', model: 'Claude Code', ...(changes ? { changes } : {}) }] });
  const change = (status, names) => ({ id: 'ch', status, files: names.map(target => ({ target, before: null, after: 'x', mode: 0o644 })) });
  state.chats = [chat('chat-0001', 'Make pages', change('applied', Object.keys(files))), chat('chat-0002', 'Just talk'), chat('chat-0003', 'Not saved', change('pending', ['index.html']))];
  const opened = await open(t, '#chat?open=chat-0001', state, { width, act: a => { if (a.type === 'chat') state.chats[0].messages.push({ role: 'user', content: a.prompt }, { role: 'assistant', content: 'ok', model: 'Claude Code' }); } });
  return { ...opened, dir, state, frame: opened.page.frameLocator('#preview-pane iframe') };
}

test('Preview shows the page a chat made and refreshes only when its files change', { skip }, async t => {
  const { page, frame, dir } = await made(t, { 'about.html': '<h1>About</h1>', 'index.html': '<link rel=stylesheet href=look.css><h1>Home</h1><input id=name>', 'look.css': 'h1{color:rgb(1,2,3)}' });
  await page.click('#chat-preview');
  await frame.locator('h1').waitFor();
  assert.equal(await frame.locator('h1').textContent(), 'Home', 'the main page comes first');
  assert.equal(await frame.locator('h1').evaluate(e => getComputedStyle(e).color), 'rgb(1, 2, 3)');
  await frame.locator('#name').fill('typed');
  await page.fill('#chat-draft', 'thanks'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelectorAll('.msg.user').length === 2);
  await pause(2300);
  assert.equal(await frame.locator('#name').inputValue(), 'typed', 'chatting on does not restart the page');
  writeFileSync(join(dir, 'look.css'), 'h1{color:rgb(9,8,7)}');
  await page.waitForFunction(() => true); await pause(2600);
  assert.equal(await frame.locator('h1').evaluate(e => getComputedStyle(e).color), 'rgb(9, 8, 7)', 'a changed file shows by itself');
  await page.selectOption('#preview-pane select', 'about.html'); await frame.getByText('About').waitFor();
  assert.match(await page.getAttribute('#preview-browser', 'href'), /^http:\/\/127\.0\.0\.1:\d+\/about\.html$/);
  const chat = await page.locator('.chat-compose').boundingBox(), side = await page.locator('#preview-pane').boundingBox();
  assert.ok(chat.x + chat.width <= side.x + 1, 'the preview is next to the chat, not over it');
  await page.click('#preview-close'); assert.equal(await page.locator('#preview-pane').count(), 0);
  assert.equal(await page.getAttribute('#chat-preview', 'aria-pressed'), 'false');
});

test('Preview is there only for a chat with saved pages, and closes when you leave it', { skip }, async t => {
  const { page, go } = await made(t, { 'index.html': '<h1>Home</h1>' });
  await page.click('#chat-preview'); await page.waitForSelector('#preview-pane');
  await page.locator('.recent', { hasText: 'Just talk' }).click(); await page.waitForFunction(() => !document.querySelector('#preview-pane'));
  assert.equal(await page.locator('#chat-preview').count(), 0);
  await page.locator('.recent', { hasText: 'Not saved' }).click(); await page.waitForSelector('.s-pending');
  assert.equal(await page.locator('#chat-preview').count(), 0, 'not before the page is saved');
  await page.locator('.recent', { hasText: 'Make pages' }).click(); await page.click('#chat-preview'); await page.waitForSelector('#preview-pane');
  await go('settings'); await page.waitForSelector('#settings-page');
  assert.equal(await page.locator('#preview-pane').count(), 0);
});

test('a previewed page cannot use Plaindesk or move its window', { skip }, async t => {
  const evil = `<h1>x</h1><script>
    const out = {}, app = document.referrer || 'APP';
    (async () => {
      for (const [name, opts] of Object.entries({ read: { headers: { 'X-Plaindesk': '1' } }, act: { method: 'POST', headers: { 'X-Plaindesk': '1', 'Content-Type': 'application/json' }, body: '{"type":"deleteChat","id":"chat-0001"}' }, plain: { method: 'POST', mode: 'no-cors', body: '{}' } }))
        out[name] = await fetch('BASEapi/workspace', opts).then(r => r.type === 'opaque' ? 'opaque' : 'ANSWER ' + r.status, () => 'blocked');
      try { out.parent = 'SAW ' + parent.document.title } catch { out.parent = 'blocked' }
      try { top.location = 'http://127.0.0.1:1/'; out.top = 'tried' } catch { out.top = 'blocked' }
      out.popup = String(window.open('about:blank'));
      localStorage.setItem('a', '1'); out.storage = localStorage.getItem('a');
      document.querySelector('h1').textContent = JSON.stringify(out);
    })()</script>`;
  const { page, frame } = await made(t, { 'index.html': evil.replaceAll('BASE', base) });
  // What the previewed page asks goes to the real server, not to the made-up answers.
  let asked = 0;
  await page.route('**/api/workspace', route => route.request().frame() === page.mainFrame() ? route.fallback() : (asked++, route.continue()));
  const seen = []; page.on('response', r => { if (r.frame() !== page.mainFrame() && r.url().includes('/api/')) seen.push(r.status()); });
  await page.click('#chat-preview');
  await frame.locator('h1', { hasText: 'storage' }).waitFor();
  const out = JSON.parse(await frame.locator('h1').textContent());
  assert.deepEqual({ ...out, top: undefined }, { read: 'blocked', act: 'blocked', plain: 'opaque', parent: 'blocked', top: undefined, popup: 'null', storage: '1' });
  assert.ok(asked >= 1);
  assert.ok(seen.every(code => code === 403), String(seen));
  assert.ok(page.url().startsWith(base), 'still in Plaindesk');
});

test('in a small window Preview covers the chat and gives it back', { skip }, async t => {
  const { page, frame } = await made(t, { 'index.html': '<h1>Home</h1>' }, { width: 720 });
  await page.click('#chat-preview'); await frame.locator('h1').waitFor();
  assert.equal(await page.locator('#chat-draft').isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.click('#preview-close'); assert.equal(await page.locator('#chat-draft').isVisible(), true);
});

test('messages a previewed page shows with alert() are seen, one after the other', { skip }, async t => {
  const { page, frame, dir } = await made(t, { 'index.html': '<!doctype html><html lang="nl"><head><title>q</title><style>p,button,dialog{display:none}</style></head><body><h1>Quiz</h1><script>alert("Correct!"); alert("<b>2</b> points"); document.title = String(confirm("Again?")) + document.compatMode + document.documentElement.lang</script></body></html>' });
  await page.click('#chat-preview');
  for (const text of ['Correct!', '<b>2</b> points', 'Again?']) {
    await frame.locator('dialog[open] p', { hasText: text }).waitFor();
    assert.equal(await frame.locator('dialog').count(), 1);
    await frame.locator('dialog button').click();
  }
  // The browser reports a closed box a moment later, and only then is it removed.
  await frame.locator('dialog').waitFor({ state: 'detached' });
  assert.equal(await frame.locator('html').evaluate(() => document.title), 'falseCSS1Compatnl', 'the page itself stays as written');
  const plain = await (await fetch(await page.getAttribute('#preview-browser', 'href'))).text();
  assert.doesNotMatch(plain, /use Open in browser/, 'in a real browser window nothing is added');
});

const conversation = (id, over = {}) => ({
  id, agent: 'claude', cloudModel: 'claude-x', project: '/work/site', status: 'ready', created: 5, updated: 5,
  messages: [{ role: 'user', content: id }, { role: 'assistant', content: 'Reply to ' + id, model: 'Claude Code' }], ...over
});

test('a delayed new chat never switches away from a different draft', { skip }, async t => {
  const { page, sent } = await open(t, '#chat', fake({ chats: [conversation('other')] }), {
    act: async (a, state) => {
      await pause(500);
      state.chats.unshift(conversation('one', { messages: [{ role: 'user', content: a.prompt }] }));
      state.chatId = 'one';
    }
  });
  await page.fill('#chat-draft', 'a slow question'); await page.keyboard.press('Enter');
  await page.click('[data-id="other"]'); await page.fill('#chat-draft', 'preserve this');
  await page.waitForSelector('[data-id="one"]');
  assert.equal(await page.inputValue('#chat-draft'), 'preserve this');
  assert.equal(await page.getAttribute('.recent.selected', 'data-id'), 'other');
  assert.equal(sent.length, 1);
  await page.click('.new-chat'); assert.equal(await page.inputValue('#chat-draft'), '');
  await page.click('[data-id="other"]'); assert.equal(await page.inputValue('#chat-draft'), 'preserve this');
});

test('new chats use the returned id even when another window sent the same prompt', { skip }, async t => {
  const { page } = await open(t, '#chat', fake(), {
    act: (a, state) => {
      state.chats = ['theirs', 'mine'].map(id => conversation(id, { messages: [{ role: 'user', content: a.prompt }] }));
      state.chatId = 'mine';
    }
  });
  await page.fill('#chat-draft', 'Hello'); await page.keyboard.press('Enter');
  await page.waitForSelector('.recent.selected');
  assert.equal(await page.getAttribute('.recent.selected', 'data-id'), 'mine');
});

test('a delayed queue response preserves words typed since submission', { skip }, async t => {
  const state = fake({ chats: [conversation('live', { status: 'running' })] });
  const { page, sent } = await open(t, '#chat', state, {
    act: async (a, s) => { await pause(450); s.chats[0].next = { prompt: a.prompt }; }
  });
  await page.click('.recent'); await page.fill('#chat-draft', 'next');
  await page.click('.queue-next'); await page.fill('#chat-draft', 'a later question');
  await page.waitForSelector('.queued');
  assert.equal(sent[0].type, 'chatQueue');
  assert.equal(await page.inputValue('#chat-draft'), 'a later question');
  assert.equal(await page.textContent('.queue-next'), 'Replace');
});

test('pictures stay with their draft and a send waits for uploads', { skip }, async t => {
  const { page, sent } = await open(t, '#chat', fake({ chats: [conversation('other')] }));
  await page.route('**/api/upload', async route => {
    await pause(500); await route.fulfill({ json: { name: 'picture.png' } });
  });
  await page.fill('#chat-draft', 'With an image');
  const picker = page.waitForEvent('filechooser');
  await page.click('[data-menu=opts]'); await page.click('#chat-picture');
  await (await picker).setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('example') });
  await page.waitForSelector('.uploading');
  await page.focus('#chat-draft'); await page.keyboard.press('Enter');
  assert.equal(await page.isDisabled('[aria-label=Send]'), true);
  await page.click('[data-id=other]'); await page.fill('#chat-draft', 'another question'); await pause(550);
  assert.equal(await page.locator('[data-unpick]').count(), 0);
  assert.ok(await page.isEnabled('[aria-label=Send]'));
  assert.equal(sent.length, 0);
});


test('turning a chat into a project keeps its lead, model and effort', { skip }, async t => {
  const { page, sent } = await open(t, '#chat', fake({ chats: [conversation('project', { effort: 'low' })] }), {
    act: (a, s) => { s.plans = [plan(a)]; }
  });
  await page.click('.recent'); await page.click('[data-menu=chat]'); await page.click('#chat-project');
  await page.waitForSelector('#goal');
  assert.match(await page.inputValue('#goal'), /Reply to project/);
  assert.equal(await page.inputValue('#plan-cloud-model'), 'claude-x');
  assert.equal(await page.inputValue('#plan-effort'), 'low');
  await page.click('#plan-form [type=submit]'); await page.waitForSelector('#plan-start');
  assert.deepEqual([sent[0].agent, sent[0].cloudModel, sent[0].effort], ['claude', 'claude-x', 'low']);
});

test('a failed Quick job keeps its draft, can be retried and carries the choice to a project', { skip }, async t => {
  const { page, sent } = await open(t, '#tasks', fake(), { act: () => 'Server busy' });
  await page.fill('#prompt', 'Review the changes'); await page.click('.more-box > summary');
  await page.selectOption('#task-cloud-model', 'claude-x'); await page.selectOption('#task-effort', 'medium');
  await page.click('#submit');
  await page.waitForFunction(() => document.querySelector('#notice')?.textContent.includes('Server busy'));
  assert.ok(await page.isEnabled('#submit')); assert.ok(await page.isEditable('#prompt'));
  assert.equal(await page.inputValue('#prompt'), 'Review the changes');
  assert.deepEqual([sent[0].cloudModel, sent[0].effort], ['claude-x', 'medium']);
  await page.click('#submit'); await page.waitForFunction(() => !document.querySelector('#prompt').readOnly);
  assert.equal(sent.length, 2);
  await page.click('#to-plan'); await page.waitForSelector('#goal');
  assert.equal(await page.inputValue('#goal'), 'Review the changes');
  assert.equal(await page.inputValue('#plan-cloud-model'), 'claude-x');
  assert.equal(await page.inputValue('#plan-effort'), 'medium');
});


test('failed connections can be retried without replacing a draft or replaying actions', { skip }, async t => {
  let online = false;
  const running = conversation('active', {status: 'running'});
  const { page, sent, go } = await open(t, '#chat', fake({chats: [running]}), {available: () => online});
  await page.waitForSelector('#connection.initial button');
  online = true;
  await page.click('#connection button');
  await page.fill('#chat-draft', 'keep my draft');
  online = false;
  await page.waitForSelector('#connection:not(.initial) button');
  assert.equal(await page.inputValue('#chat-draft'), 'keep my draft');
  online = true;
  await page.click('#connection button');
  await page.waitForSelector('#connection', {state:'hidden'});
  assert.equal(await page.inputValue('#chat-draft'), 'keep my draft');
  assert.deepEqual(sent, []);
  online = false;
  await go('settings');
  await page.reload();
  await page.waitForSelector('#retry-setup');
  online = true;
  await page.click('#retry-setup');
  await page.waitForSelector('[data-ai=claude] .badge.green');
});

test('search drops stale results and keeps the highlighted chat as past messages arrive', { skip }, async t => {
  const { page } = await open(t, '#chat', fake({chats: [conversation('alpha one'),conversation('alpha two')]}));
  await page.waitForSelector('#chat-draft');
  await page.route('**/api/workspace', async r => {
    if (r.request().method() !== 'POST') return r.fallback();
    const {query} = r.request().postDataJSON();
    await pause(80);
    return r.fulfill({json: {results: [{id:'s1', role:'user', agent:'claude', snippet:query + ' past session'}]}});
  });
  await page.keyboard.press('Control+k');
  const field = page.locator('.palette-input');
  await field.fill('alphax');
  await page.getByText('alphax past session', {exact:false}).waitFor();
  await field.fill('alpha');
  assert.equal(await page.locator('.palette-list').getByText(/alphax/).count(), 0);
  await field.press('ArrowDown');
  const active = page.locator('.palette-option[aria-selected=true] .palette-name');
  assert.equal(await active.textContent(), 'alpha two');
  await page.getByText('alpha past session', {exact:false}).waitFor();
  assert.equal(await active.textContent(), 'alpha two');
  await field.press('Enter');
  await page.waitForSelector('.chat-messages[data-conversation="alpha two"]');
  assert.equal(await page.locator('dialog.palette').count(), 0);
});

test('growing replies preserve text selection and reading position, and can follow again', { skip }, async t => {
  const c = conversation('live', { status: 'running' });
  const reply = c.messages.at(-1);
  reply.content = Array.from({length:60},(_,i)=>'Paragraph ' + i + ' is ready.').join('\n\n');
  const { page } = await open(t,'#chat',fake({chats:[c]}),{storage:{'plaindesk:quiet':'true'}});
  await page.click('.recent[data-id=live]');
  const log = page.locator('.chat-messages');
  await log.evaluate(el => {
    el.scrollTop=100;
    const range = document.createRange();
    range.selectNodeContents(el.querySelector('.assistant .chat-content p'));
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.waitForSelector('.jump-latest:visible');
  reply.content += '\n\nMore details.';
  await page.getByText('More details.',{exact:true}).waitFor();
  assert.equal(await log.evaluate(el=>el.scrollTop),100);
  assert.equal(await page.evaluate(()=>window.getSelection().toString()), 'Paragraph 0 is ready.');
  await page.click('.jump-latest');
  await page.waitForSelector('.jump-latest',{state:'hidden'});
  reply.content += '\n\nFinal paragraph.';
  await page.getByText('Final paragraph.',{exact:true}).waitFor();
  assert.ok(await log.evaluate(el=>el.scrollHeight - el.scrollTop - el.clientHeight < 3));
});

test('appearance, calmer motion and sidebar size persist without losing keyboard access', { skip }, async t => {
  const { page,go }=await open(t,'#settings');
  await page.click('.theme-card[data-swatch=dark]');
  await page.check('#quiet');
  await page.keyboard.press('Control+b');
  await page.waitForSelector('html[data-rail][data-quiet][data-palette=dark]');
  await page.reload();
  await page.waitForSelector('html[data-rail][data-quiet][data-palette=dark]');
  assert.equal(await page.isChecked('#quiet'),true);
  assert.equal(await page.isChecked('#theme input[value=dark]'),true);
  await page.keyboard.press('Control+b');
  await page.click('#show-keys');
  await page.keyboard.press('Escape');
  await go('chat');
  await page.waitForSelector('.chat-welcome');
  await page.locator('.effort-button').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  assert.match(await page.textContent('.effort-button'), /Low/);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('.effort-button:focus').count());
});


test('skill suggestions follow the draft, keep focus, and never replace a later file mention', { skip }, async t => {
  const {page, sent} = await open(t, '#chat', fake(), {width:390, height:844});
  let requests = 0;
  await page.route('**/api/skills?*', async r => {
    requests++;
    await pause(250);
    await r.fulfill({json:[{name:'review',from:'user'},{name:'rewrite',from:'site'}]});
  });
  await page.route('**/api/sources?*', r => r.fulfill({json:{files:['src/home.js','README.md']}}));
  const draft = page.locator('#chat-draft');
  await draft.fill('/');
  await draft.press('r');
  await draft.press('Escape');
  await draft.fill('Read @ho');
  await page.waitForSelector('#draft-suggestions');
  await pause(300);
  assert.equal(await page.textContent('.skill-menu .on b'), 'home.js');
  const list = await page.locator('.skill-menu').boundingBox(), input = await draft.boundingBox();
  assert.ok(list.x >= 0 && list.x + list.width <= 390);
  assert.ok(list.y + list.height < input.y || list.y > input.y + input.height);
  await draft.press('Tab');
  assert.equal(await draft.inputValue(), 'Read @src/home.js ');
  await draft.fill('/');
  await page.waitForSelector('.skill-menu');
  await draft.press('ArrowDown');
  assert.equal(await draft.getAttribute('aria-activedescendant'), 'suggestion-1');
  await draft.press('Enter');
  assert.equal(await draft.inputValue(), '/rewrite ');
  assert.equal(await draft.getAttribute('aria-controls'), null);
  assert.equal(await draft.evaluate(el => document.activeElement === el), true);
  assert.equal(requests, 1);
  assert.deepEqual(sent, []);
});

test('model browsing leaves the actual recipient alone and a phone sheet consumes outside clicks', { skip }, async t => {
  const {page,sent} = await open(t, '#chat', fake({
    providers:{claude:true, codex:true}, cloud:{claude,codex:[{id:'gpt-x', name:'GPT X', efforts:['medium','high']}]}
  }), {width:320, height:630, storage:{'chat-pick':'"invalid"', 'chat-pick-2':'[]','chat-side':'"false"', 'chat-pins':'{"length":3}'}});
  await page.fill('#chat-draft', 'pending');
  await page.click('[data-menu="0"]');
  await page.click('[data-tab=codex]');
  await page.waitForSelector('[data-model="gpt-x"]');
  await page.keyboard.press('Escape');
  assert.match(await page.textContent('[data-menu="0"]'), /Claude X/);
  await page.click('[data-menu="effort-0"]');
  await page.locator('.sheet-heading button').focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'effort-range');
  await page.mouse.click(79, 26);
  await page.waitForSelector('.effort-list',{state:'detached'});
  assert.equal(await page.inputValue('#chat-draft'), 'pending');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.menu), 'effort-0');
  await page.click('[data-menu="0"]');
  await page.click('[data-tab=codex]');
  await page.click('[data-model="gpt-x"]');
  await page.click('[data-menu="effort-0"]');
  await page.fill('.effort-range', '1');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.click('[aria-label=Send]');
  assert.equal(sent[0].agent, 'codex');
  assert.equal(sent[0].cloudModel, 'gpt-x');
  assert.equal(sent[0].effort, 'high');
});

test('comparison starts with two distinct choices and sends each side its own effort', { skip }, async t => {
  const {page,sent} = await open(t, '#chat', fake(), {width:390,height:844});
  await page.click('[data-menu=opts]');
  await page.click('#chat-side');
  await page.waitForSelector('.compare-models');
  assert.equal(await page.locator('.compare-models .model-controls').count(), 2);
  assert.equal(await page.locator('.chat-messages').count(), 0);
  assert.deepEqual(await page.locator('.effort-button span').allTextContents(), ['Medium','Low']);
  await page.fill('#chat-draft', 'compare these');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(120);
  assert.equal(sent[0].type,'chatPair');
  assert.deepEqual(sent[0].sends.map(s => s.effort), ['medium','low']);
  assert.equal(sent[0].sends[0].pair, sent[0].sends[1].pair);
});

test('the Replace action sends the newly selected model and effort for the next turn only', { skip }, async t => {
  const live = conversation('running', {status:'running',next:{prompt:'old'}});
  const {page,sent} = await open(t, '#chat', fake({chats:[live]}), {
    act: (a,s) => {s.chats[0].next = a}
  });
  await page.click('.recent');
  await page.click('[data-menu="effort-0"]');
  await page.fill('.effort-range', '0');
  await page.keyboard.press('Escape');
  await page.fill('#chat-draft','new');
  await page.click('.queue-next');
  await page.waitForFunction(() => document.querySelector('.queued')?.textContent.includes('Low'));
  assert.deepEqual(sent, [{type:'chatQueue',id:'running',agent:'claude',cloudModel:'claude-x',effort:'low',prompt:'new',replace:true}]);
  assert.doesNotMatch(await page.textContent('.queued'), /old/);
});

const five = [{ id: 'claude-x', name: 'Claude X', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }];
const knob = page => page.evaluate(() => {
  const k = document.querySelector('.effort-knob').getBoundingClientRect(), s = document.querySelector('.effort-slider').getBoundingClientRect();
  return (k.left + k.width / 2 - s.left - 19) / (s.width - 38);
});

test('the effort slider opens on the current level, and Enter closes it without sending the message', { skip }, async t => {
  const { page, sent } = await open(t, '#chat', fake({ cloud: { claude: five } }), { storage: { 'plaindesk:quiet': 'true' } });
  await page.fill('#chat-draft', 'not yet');
  await page.click('.effort-button');
  assert.ok(Math.abs(await knob(page) - .25) < .02, 'the knob is on Medium');
  assert.equal(await page.locator('.effort-stop').count(), 5);
  await page.keyboard.press('End');
  assert.match(await page.textContent('.effort-level'), /Max/);
  assert.match(await page.textContent('.effort-button'), /Max/);
  assert.match(await page.getAttribute('.effort-range', 'aria-valuetext'), /^Max/);
  assert.ok(Math.abs(await knob(page) - 1) < .02, 'reduced motion moves it at once');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.effort-list').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.menu), 'effort-0');
  assert.deepEqual(sent, []);
  assert.equal(await page.inputValue('#chat-draft'), 'not yet');
  await page.click('[aria-label=Send]');
  assert.equal(sent[0].effort, 'xhigh');
});

test('a reply that finishes while you drag the effort slider does not take it out of your hand', { skip }, async t => {
  const state = fake({ cloud: { claude: five }, chats: [conversation('busy-chat-1', { status: 'running', effort: 'medium' })] });
  const { page } = await open(t, '#chat?open=busy-chat-1', state);
  await page.waitForSelector('#chat-stop');
  await page.click('.effort-button');
  const box = await page.locator('.effort-range').boundingBox(), x = i => box.x + 19 + i / 4 * (box.width - 38), y = box.y + box.height / 2;
  await page.mouse.move(x(1), y); await page.mouse.down(); await page.mouse.move(x(2), y, { steps: 3 });
  await page.evaluate(() => { window.held = document.querySelector('.effort-range'); });
  state.chats = [conversation('busy-chat-1', { status: 'ready', effort: 'medium' })];
  await page.waitForResponse('**/api/workspace'); await pause(150);
  assert.equal(await page.evaluate(() => window.held.isConnected), true, 'still the same slider');
  await page.mouse.move(x(4), y, { steps: 3 }); await page.mouse.up();
  await page.waitForFunction(() => !window.held.isConnected);
  assert.match(await page.textContent('.effort-button'), /Max/);
  assert.equal(await page.locator('#chat-stop').count(), 0, 'the finished reply is drawn once you let go');
});

test('the theme you pick looks the same whatever theme the Mac uses', { skip }, async t => {
  const colours = async (scheme, theme, hash) => {
    const { page } = await open(t, hash, fake({ tasks: [job()], chats: [conversation('conversation-1')] }), { storage: { 'plaindesk:theme': theme, 'plaindesk:quiet': 'true' } });
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForSelector(hash === '#overview' ? '#view h2' : '#prompt');
    await page.evaluate(() => document.querySelectorAll('main details').forEach(d => { d.open = true; }));
    return page.evaluate(() => [...document.querySelectorAll('main *')].filter(e => !e.closest('svg')).map(e => { const c = getComputedStyle(e); return [e.tagName, e.className, c.color, c.backgroundColor].join(' '); }));
  };
  for (const hash of ['#overview', '#tasks']) for (const theme of ['dark', 'light'])
    assert.deepEqual(await colours('light', theme, hash), await colours('dark', theme, hash), theme + ' on ' + hash);
});

const twoClaudes = { claude: [...claude, { id: 'claude-y', name: 'Claude Y', efforts: ['low', 'medium'] }], codex: [], gemini: [] };
const asked = (id, text, over = {}) => ({ id, project: '/work/site', agent: 'claude', cloudModel: 'claude-x', effort: 'low', status: 'ready', created: 1, updated: 1, messages: [{ role: 'user', content: text }], ...over });
const answered = (id, text, over = {}) => { const c = asked(id, text, over); c.messages.push({ role: 'assistant', content: 'An answer', model: 'm' }); return c; };

test('reading an old chat does not change the AI a new chat starts with', { skip }, async t => {
  const state = fake({ cloud: twoClaudes, models: ['qwen:4b'], providers: { claude: true, ollama: true }, chats: [answered('old-chat-1', 'old local one', { agent: 'ollama', model: 'qwen:4b', cloudModel: undefined, effort: undefined })] });
  const { page } = await open(t, '#chat', state, { storage: { 'chat-pick': JSON.stringify({ who: 'claude', model: 'claude-y', effort: 'medium' }) } });
  const model = () => page.locator('.model-button').innerText();
  await page.locator('.recent').click(); await page.waitForSelector('.msg.assistant');
  assert.equal(await model(), 'qwen:4b');
  await page.locator('.new-chat').click(); await page.waitForSelector('.starters');
  assert.equal(await model(), 'Claude Y');
});

test('a local AI that is away for a moment is still your choice when it is back', { skip }, async t => {
  const state = fake({ models: ['qwen:4b'], providers: { claude: true, ollama: true } });
  const { page } = await open(t, '#chat', state, { storage: { 'chat-pick': JSON.stringify({ who: 'local:qwen:4b' }) } });
  const shows = async name => { await page.evaluate(() => { location.hash = 'settings'; }); await page.evaluate(() => { location.hash = 'chat'; }); await page.waitForFunction(n => document.querySelector('.model-button')?.innerText === n, name); };
  await shows('qwen:4b');
  state.models = []; await shows('Claude X');
  state.models = ['qwen:4b']; await shows('qwen:4b');
});

test('a reload keeps the chat you were reading, and New chat stays new', { skip }, async t => {
  const { page, state } = await open(t, '#chat', fake({ chats: [answered('chat-one-1', 'first question'), answered('chat-two-2', 'second question')] }));
  await page.locator('.recent', { hasText: 'second' }).click(); await page.waitForSelector('.chat-title');
  await page.reload(); await page.waitForSelector('.chat-title');
  assert.equal(await page.locator('.chat-title').innerText(), 'second question');
  await page.locator('.new-chat').click(); await page.waitForSelector('.starters');
  await page.reload(); await page.waitForSelector('.starters');
  // A chat that was deleted meanwhile is simply not opened.
  await page.locator('.recent', { hasText: 'second' }).click(); await page.waitForSelector('.chat-title');
  state.chats = state.chats.slice(0, 1);
  await page.reload(); await page.waitForSelector('.starters');
});

test('a message without an answer can be tried again, with the AI you picked meanwhile', { skip }, async t => {
  const { page, sent } = await open(t, '#chat', fake({ cloud: twoClaudes, chats: [asked('stopped-01', 'stopped early'), asked('failed-001', 'it failed', { status: 'failed', error: 'Codex: usage limit', mode: 'agent' })] }), { act: (a, state) => { if (a.type === 'chatRetry') { const c = state.chats.find(c => c.id === a.id); c.status = 'running'; delete c.error; } } });
  await page.locator('.recent', { hasText: 'stopped early' }).click();
  await page.waitForSelector('#chat-retry');
  assert.match(await page.locator('.thread').innerText(), /You stopped this before it answered\./);
  await page.locator('#chat-retry').click(); await page.waitForSelector('#chat-retry', { state: 'detached' });
  assert.deepEqual(sent.at(-1), { type: 'chatRetry', id: 'stopped-01', agent: 'claude', cloudModel: 'claude-x', effort: 'low' });
  await page.locator('.recent', { hasText: 'it failed' }).click(); await page.waitForSelector('.chat-error #chat-retry');
  await page.locator('.model-button').click(); await page.locator('[data-model="claude-y"]').click();
  assert.equal(await page.locator('#chat-retry').innerText(), 'Try again with Claude Y');
  await page.locator('#chat-retry').click(); await page.waitForSelector('#chat-retry', { state: 'detached' });
  assert.deepEqual(sent.at(-1), { type: 'chatRetry', id: 'failed-001', agent: 'claude', cloudModel: 'claude-y', effort: 'low', mode: 'agent' });
});

test('a chat stays with the AI that answered it when your usual one comes back', { skip }, async t => {
  const state = fake({ models: [], providers: { claude: true, ollama: true }, chats: [asked('stopped-01', 'ask the local one', { agent: 'ollama', model: 'qwen:4b', cloudModel: undefined, effort: undefined })] });
  const answer = (a, s) => {
    if (a.type === 'chat') s.chats.unshift({ ...answered('sent-chat-1', a.prompt), cloudModel: a.cloudModel, effort: a.effort });
    if (a.type === 'chatRetry') { const c = s.chats.find(c => c.id === a.id); Object.assign(c, { agent: a.agent, cloudModel: a.cloudModel, effort: a.effort, model: undefined }); c.messages.push({ role: 'assistant', content: 'An answer', model: 'm' }); }
  };
  const { page, sent } = await open(t, '#chat', state, { act: answer, storage: { 'chat-pick': JSON.stringify({ who: 'local:qwen:4b' }) } });
  const redraw = async () => { await page.evaluate(() => { location.hash = 'tasks'; }); await page.waitForSelector('.chat-layout', { state: 'detached' }); await page.evaluate(() => { location.hash = 'chat'; }); await page.waitForSelector('.model-button'); await pause(100); };
  const model = () => page.locator('.model-button').innerText();
  await page.waitForFunction(() => document.querySelector('.model-button')?.innerText === 'Claude X');
  await page.fill('#chat-draft', 'hello'); await page.keyboard.press('Enter'); await page.waitForSelector('.msg.assistant');
  assert.equal(sent.at(-1).agent, 'claude');
  state.models = ['qwen:4b']; await redraw();
  assert.equal(await model(), 'Claude X');
  await page.locator('.new-chat').click(); await page.waitForSelector('.starters');
  assert.equal(await model(), 'qwen:4b');
  // The same after "Try again" with another AI.
  state.models = []; await redraw();
  await page.locator('.recent', { hasText: 'ask the local one' }).click();
  await page.locator('#chat-retry', { hasText: 'Try again with Claude X' }).click(); await page.waitForSelector('.msg.assistant');
  state.models = ['qwen:4b']; await redraw();
  assert.equal(await model(), 'Claude X');
});

test('menus stay open while you press a button in them, also in Safari and the Mac app', { skip }, async t => {
  const { page } = await open(t, '#chat', fake({ cloud: { ...twoClaudes, codex: [{ id: 'gpt-6', name: 'GPT-6', efforts: ['low', 'high'] }] }, providers: { claude: true, codex: true, ollama: true }, models: ['qwen:4b'] }), { storage: { 'chat-pick': JSON.stringify({ who: 'local:qwen:4b' }) } });
  // Those two never give a button the focus when it is pressed: whatever had it loses it to the page.
  await page.evaluate(() => addEventListener('mousedown', e => { if (e.target.closest('button')) { e.preventDefault(); document.activeElement.blur(); } }, true));
  // Like a hand: the button is held for a moment, and the page draws meanwhile.
  const press = async sel => { const b = await page.locator(sel).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await pause(90); await page.mouse.up(); await pause(60); };
  const model = () => page.locator('.model-button').innerText();
  await press('.model-button'); await press('[data-tab=claude]');
  assert.equal(await page.locator('[data-tab=claude]').getAttribute('aria-pressed'), 'true');
  await press('[data-model="claude-y"]'); assert.equal(await model(), 'Claude Y');
  await press('.model-button'); await press('[data-tab=codex]'); await press('[data-model="gpt-6"]'); assert.equal(await model(), 'GPT-6');
  await press('[data-menu=opts]'); await press('#chat-agent'); assert.match(await page.locator('.chat-compose').innerText(), /Agent mode/);
  // Tabbing out or pressing next to it still closes the menu.
  await press('.model-button'); await page.locator('#chat-draft').focus(); await page.waitForSelector('.model-menu', { state: 'detached' });
  await press('.model-button'); await page.mouse.click(700, 60); await page.waitForSelector('.model-menu', { state: 'detached' });
});

const withTeams = { claude: [{ id: 'claude-x', name: 'Claude X', efforts: ['low', 'high', 'xhigh', 'max'], ultracode: true }, { id: 'claude-old', name: 'Claude Old', efforts: ['low', 'high'] }], codex: [], gemini: [] };
test('a PDF in the Mac shell is passed as document bytes only on request', { skip }, async t => {
  const chat = { id: 'c1', title: 'Review PDF', agent: 'claude', project: '/work/site', status: 'ready',
    messages: [{ role: 'user', content: 'Review PDF' }, { role: 'assistant', content: 'Saved',
      work: { id: 'result', status: 'done', files: [{ path: 'out.pdf', status: 'A' }], diff: '' } }] };
  const { page } = await open(t, '#chat', fake({ chats: [chat] }));
  const bytes = Buffer.from('%PDF-1.7\n');
  await page.route('**/api/result?**', route => route.fulfill({ contentType: 'application/pdf', body: bytes }));
  await page.evaluate(() => {
    window.pdfData = [];
    window.webkit = { messageHandlers: { previewPDF: { postMessage: data => window.pdfData.push(data) } } };
  });
  await page.click('.recent');
  await page.click('#chat-preview');
  await page.waitForSelector('.file-result button');
  assert.deepEqual(await page.evaluate(() => window.pdfData), []);
  await page.click('.file-result button');
  await page.waitForFunction(() => window.pdfData.length);
  assert.deepEqual(await page.evaluate(() => window.pdfData), [bytes.toString('base64')]);
});

test('a phone user saves display settings and attaches a reusable skill without sending a prompt', { skip }, async t => {
  const { page, sent, go } = await open(t, '#settings', fake(), { width: 390 });
  await page.click('#accent-choice [data-value=plum]');
  await page.click('#width-choice [data-value=wide]');
  await page.reload();
  await page.waitForSelector('html[data-accent=plum][data-width=wide]');
  await page.locator('summary', { hasText: 'Assistant skills' }).click();
  await page.selectOption('#assistant-skills select', { label: 'Create a skill…' });
  await page.fill('#assistant-skills input[type=text]', 'Check dates');
  await page.fill('#assistant-skills textarea', 'Include the year.');
  await page.click('#assistant-skills button');
  await go('chat');
  await page.click('#assistants');
  await page.selectOption('#assistant-list', { label: 'Create your own…' });
  await page.fill('#assistant-name', 'Editor');
  await page.fill('#assistant-rules', 'Keep my style.');
  await page.selectOption('#assistant-ai', 'claude');
  await page.locator('dialog.assistant-picker').getByRole('checkbox', { name: 'Check dates', exact: true }).check();
  await page.click('#assistant-save');
  await page.click('#assistant-close');
  await page.click('#assistants');
  await page.selectOption('#assistant-list', { label: 'Editor' });
  assert.equal(await page.inputValue('#assistant-ai'), 'claude');
  assert.ok(await page.locator('dialog.assistant-picker').getByRole('checkbox', { name: 'Check dates', exact: true }).isChecked());
  assert.ok(await page.locator('dialog.assistant-picker').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.click('#assistant-use');
  assert.match(await page.inputValue('#chat-draft'), /Keep my style\.\s+Check dates\s+Include the year\./);
  assert.equal(sent.length, 0);
});

test('phone access and messengers find the local model when Settings is the first page you open', { skip }, async t => {
  const { page, state } = await open(t, '#settings', fake({ models: ['local-a'] }));
  await page.waitForSelector('#your-ais .badge.green');
  await page.locator('summary', { hasText: 'More connections' }).click();
  await page.getByText('Private messages', { exact: true }).click();
  await page.locator('#bot-telegram').evaluate(el => { el.closest('details').open = true; });
  await page.waitForFunction(() => document.querySelector('#bot-telegram select')?.value === 'local-a');
  assert.ok(await page.locator('#bot-telegram form').isVisible(), 'the form to turn it on is offered');
  await page.fill('#bot-telegram input[type=password]', 'typed');
  state.models = ['local-a', 'local-b'];
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#bot-telegram option').length === 2);
  assert.equal(await page.inputValue('#bot-telegram input[type=password]'), 'typed', 'what you typed stays');
});

test('other agents are in the model menu: installed ones can be picked, the rest lead to their website', { skip }, async t => {
  const state = fake({ models: ['m1'], cloud: { claude, codex: [], gemini: [], opencode: [{ id: 'this-mac', name: 'OpenCode on this Mac', efforts: [] }, { id: 'free-online', name: 'OpenCode free online', efforts: [] }] } });
  Object.assign(state.providers, { opencode: true, hermes: true, openclaw: false });
  const { page, sent } = await open(t, '#chat', state, { act: reply });
  const pick = async name => { await page.click('.model-button'); if (await page.locator('[data-tab=others]').getAttribute('aria-pressed') === 'false') await page.click('[data-tab=others]'); await page.locator('.model-menu .menu-row', { hasText: name }).click(); };
  await page.click('.model-button'); await page.click('[data-tab=others]');
  const absent = page.locator('.model-menu a.menu-row', { hasText: 'OpenClaw' });
  assert.match(await absent.innerText(), /Not installed/); assert.match(await absent.getAttribute('href'), /^https:\/\/docs\.openclaw\.ai/);
  await page.keyboard.press('Escape');
  await pick('OpenCode free online'); assert.match(await page.locator('.model-button').innerText(), /OpenCode free online/);
  await pick('Hermes'); assert.match(await page.locator('.model-button').innerText(), /Hermes/);
  await pick('OpenCode on this Mac');
  // Installed, but without a model to think with: it says so and cannot be picked.
  state.providers.openclaw = true; state.cloud.openclaw = []; await page.reload(); await page.waitForSelector('.model-button'); await page.click('.model-button');
  if (await page.locator('[data-tab=others]').getAttribute('aria-pressed') === 'false') await page.click('[data-tab=others]');
  const idle = page.locator('.model-menu button.menu-row', { hasText: 'OpenClaw' });
  assert.match(await idle.innerText(), /Needs a model/); assert.equal(await idle.isDisabled(), true); await page.keyboard.press('Escape');
  await pick('OpenCode on this Mac');
  assert.equal(await page.locator('.effort-button').count(), 0);
  await page.fill('#chat-draft', 'hello'); await page.keyboard.press('Enter'); await page.waitForSelector('.msg.assistant');
  assert.equal(sent.at(-1).agent, 'opencode'); assert.equal(sent.at(-1).cloudModel, 'this-mac'); assert.equal(sent.at(-1).mode, undefined);
});

test('Ultracode is the last stop for Claude, turns on Agent mode by itself and lasts for this chat', { skip }, async t => {
  const { page, sent, state } = await open(t, '#chat', fake({ cloud: withTeams, chats: [] }), { act: async (a, s) => reply(a, s), storage: { 'chat-pick': JSON.stringify({ who: 'claude', model: 'claude-x', effort: 'max' }) } });
  const chips = () => page.locator('.chat-compose').innerText(), effort = () => page.locator('.effort-button').innerText();
  await page.locator('.effort-button').click(); await page.keyboard.press('End');
  assert.equal(await effort(), 'Ultracode'); assert.match(await page.locator('.effort-level').innerText(), /Agent mode/);
  await page.keyboard.press('Enter'); await page.waitForSelector('.model-menu', { state: 'detached' });
  assert.match(await chips(), /Agent mode/);
  await page.locator('.effort-button').click(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter'); await page.waitForSelector('.model-menu', { state: 'detached' });
  assert.equal(await effort(), 'Max'); assert.doesNotMatch(await chips(), /Agent mode/);
  await page.locator('.effort-button').click(); await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.waitForSelector('.model-menu', { state: 'detached' });
  await page.locator('[data-off=agent]').click(); assert.equal(await effort(), 'Extra high'); assert.doesNotMatch(await chips(), /Agent mode/);
  await page.locator('.effort-button').click(); await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.waitForSelector('.model-menu', { state: 'detached' });
  await page.fill('#chat-draft', 'fix it all'); await page.keyboard.press('Enter'); await page.waitForSelector('.msg.assistant');
  assert.equal(sent.at(-1).effort, 'ultracode'); assert.equal(sent.at(-1).mode, 'agent'); assert.equal(sent.at(-1).edit, undefined);
  Object.assign(state.chats[0], { effort: 'ultracode', mode: 'agent' });
  assert.equal(await effort(), 'Ultracode');
  await page.locator('.new-chat').click(); await page.waitForSelector('.starters');
  assert.equal(await effort(), 'Extra high'); assert.doesNotMatch(await chips(), /Agent mode/);
  await page.locator('.recent').click(); await page.waitForSelector('.msg.assistant'); assert.equal(await effort(), 'Ultracode');
});
test('Ultracode is not offered side by side or by a model without it', { skip }, async t => {
  const { page } = await open(t, '#chat', fake({ cloud: withTeams }), { storage: { 'chat-pick': JSON.stringify({ who: 'claude', model: 'claude-old', effort: 'low' }) } });
  await page.locator('.effort-button').click(); await page.keyboard.press('End'); assert.equal(await page.locator('.effort-button').innerText(), 'High'); await page.keyboard.press('Enter');
  await page.locator('.model-button').click(); await page.locator('[data-model="claude-x"]').click();
  await page.locator('.effort-button').click(); await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.waitForSelector('.model-menu', { state: 'detached' });
  await page.locator('[data-menu=opts]').click(); await page.locator('#chat-side').click();
  assert.equal(await page.locator('.effort-button').first().innerText(), 'Extra high');
  await page.locator('.effort-button').first().click(); await page.keyboard.press('End'); assert.equal(await page.locator('.effort-button').first().innerText(), 'Max');
});

test('you can branch from an answer, edit an earlier message, and see new replies and the to-do list', { skip }, async t => {
  const chat = { id: 'c1', agent: 'claude', cloudModel: 'claude-x', project: '/work/site', status: 'ready', created: 1, updated: 2, todos: [{ text: 'Read it', status: 'done' }, { text: 'Write it', status: 'doing' }],
    messages: [{ role: 'user', content: 'first' }, { role: 'assistant', content: 'one', model: 'Claude' }, { role: 'user', content: 'second' }, { role: 'assistant', content: 'two', model: 'Claude' }] };
  const other = { ...chat, id: 'c2', todos: undefined, unread: true, updated: 1, messages: [{ role: 'user', content: 'elsewhere' }, { role: 'assistant', content: 'x', model: 'Claude' }] };
  let n = 0;
  const { page, sent } = await open(t, '#chat', fake({ chats: [chat, other] }), { act: (a, state) => {
    if (a.type === 'chatFlag') { const c = state.chats.find(c => c.id === a.id); if (a.unread) c.unread = true; else delete c.unread; }
    if (['chatBranch', 'chatEdit'].includes(a.type)) state.chats = [{ ...chat, id: 'n' + ++n, title: a.type, messages: chat.messages.slice(0, 2), updated: 3 }, ...state.chats];
  } });
  const recent = text => page.locator('.recent', { hasText: text });
  assert.equal(await recent('elsewhere').locator('.new-dot').count(), 1);
  await recent('elsewhere').click(); await page.waitForFunction(() => !document.querySelector('.new-dot'));
  assert.deepEqual(sent, [{ type: 'chatFlag', id: 'c2', unread: false }]);
  await recent('first').click(); assert.match(await page.textContent('.todo-bar summary'), /1 of 2 done\s*Write it/);
  await page.locator('.msg.user').first().hover(); await page.click('[data-rewrite="0"]');
  await page.fill('#rewrite', 'first, better'); await page.keyboard.press('Escape'); assert.equal(await page.locator('#rewrite').count(), 0); assert.equal(sent.length, 1);
  await page.locator('.msg.user').first().hover(); await page.click('[data-rewrite="0"]'); assert.match(await page.textContent('.msg.user small'), /new chat/);
  await page.fill('#rewrite', 'first, better'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('.chat-title').textContent === 'chatEdit');
  assert.equal(sent[1].type, 'chatEdit'); assert.equal(sent[1].at, 0); assert.equal(sent[1].prompt, 'first, better'); assert.equal(sent[1].agent, 'claude');
  await recent('first').click(); await page.locator('.msg.assistant').first().hover(); await page.click('[data-branch="1"]'); await page.waitForFunction(() => document.querySelector('.chat-title').textContent === 'chatBranch');
  assert.deepEqual(sent[2], { type: 'chatBranch', id: 'c1', at: 1 });
});

test('Folder opens the files of a chat, saves a change and never overwrites a newer one', { skip }, async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pd-files-'))); folders.push(dir); t.after(() => { folders.splice(folders.indexOf(dir), 1); rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(join(dir, 'notes.md'), '# Notes\n');
  const state = fake({ projects: [dir] }); reply({ agent: 'claude', cloudModel: 'claude-x', project: dir, prompt: 'hi' }, state);
  const { page, go } = await open(t, '#chat', state);
  await page.click('.recent'); await page.click('#chat-files'); await page.click('.files-list button:has-text("notes.md")');
  await page.fill('.files-body textarea', '# Mine\n'); await page.keyboard.press('Control+s'); await page.waitForFunction(() => document.querySelector('.files-foot small').textContent === 'Saved');
  assert.equal(readFileSync(join(dir, 'notes.md'), 'utf8'), '# Mine\n');
  await page.fill('.files-body textarea', 'draft'); writeFileSync(join(dir, 'notes.md'), 'theirs');
  await page.click('.files-foot .primary'); await page.waitForSelector('.side-pane [role=status] button');
  assert.equal(readFileSync(join(dir, 'notes.md'), 'utf8'), 'theirs'); assert.equal(await page.inputValue('.files-body textarea'), 'draft');
  await page.click('text=Show the new file'); await page.waitForFunction(() => document.querySelector('.files-body textarea').value === 'theirs');
  await page.click('.files-crumbs button'); await page.click('#files-new'); await page.fill('.files-question input', 'list.csv'); await page.keyboard.press('Enter'); await page.waitForSelector('.files-body textarea');
  await page.click('#files-undo'); await page.waitForSelector('.files-list'); assert.deepEqual(readdirSync(dir), ['notes.md']);
  // A file from Windows opens unchanged and keeps its line ends; unsaved text is still there after closing the window.
  writeFileSync(join(dir, 'win.txt'), 'one\r\ntwo\r\n');
  await page.click('#files-close'); await page.click('#chat-files'); await page.click('.files-list button:has-text("win.txt")'); await page.waitForSelector('.files-foot');
  assert.equal(await page.textContent('.files-foot small'), 'Saved');
  await page.fill('.files-body textarea', 'one\nmore\n'); await page.reload();
  await page.waitForSelector('.recent'); if (!await page.locator('#chat-files').count()) await page.click('.recent');
  await page.click('#chat-files'); await page.waitForSelector('.files-list');
  assert.match(await page.textContent('.files-list li:has-text("win.txt")'), /Not saved/);
  await page.click('.files-list button:has-text("win.txt")'); await page.waitForSelector('.files-foot');
  assert.equal(await page.inputValue('.files-body textarea'), 'one\nmore\n');
  await page.click('.files-foot .primary'); await page.waitForFunction(() => document.querySelector('.files-foot small').textContent === 'Saved');
  assert.equal(readFileSync(join(dir, 'win.txt'), 'utf8'), 'one\r\nmore\r\n');
  await go('settings'); await page.waitForFunction(() => !document.querySelector('#files-pane'));
});

test('the mark of a new reply is cleared without holding up your next message, once for two sides', { skip }, async t => {
  const side = (id, created) => ({ id, pair: 'p', agent: 'claude', cloudModel: 'claude-x', project: '/work/site', status: 'ready', unread: true, created, updated: created, messages: [{ role: 'user', content: 'both' }, { role: 'assistant', content: id, model: 'Claude' }] });
  const one = { ...side('c3', 3), pair: undefined, messages: [{ role: 'user', content: 'single' }, { role: 'assistant', content: 'x', model: 'Claude' }] };
  const { page, sent } = await open(t, '#chat', fake({ chats: [one, side('a', 1), side('b', 2)] }), { act: async (a, state) => { if (a.type === 'chatFlag') { await pause(700); for (const c of state.chats) if (c.id === a.id || (c.pair && state.chats.find(x => x.id === a.id).pair === c.pair)) delete c.unread; } } });
  await page.locator('.recent', { hasText: 'both' }).click(); await pause(1200);
  assert.equal(sent.filter(a => a.type === 'chatFlag').length, 1);
  await page.locator('.recent', { hasText: 'single' }).click(); await page.fill('#chat-draft', 'go on'); await page.keyboard.press('Enter'); await pause(300);
  assert.equal(sent.filter(a => a.type === 'chat').length, 1, 'the message goes out while the mark is still being cleared');
  assert.doesNotMatch(await page.textContent('#notice') || '', /last request/);
});

test('the folder picker of a new chat still only picks a folder', { skip }, async t => {
  const { page } = await open(t, '#chat', fake({ projects: ['/work/site', '/work/two'] }));
  await page.click('#chat-folder'); await page.selectOption('#chat-folder', '/work/two');
  assert.equal(await page.inputValue('#chat-folder'), '/work/two'); assert.equal(await page.locator('#files-pane').count(), 0);
});

test('home lists what waits for you, and a row opens it', { skip }, async t => {
  const chat = (id, title, over) => ({ id, title, agent: 'claude', cloudModel: 'claude-x', project: '/work/site', status: 'ready', created: 1, updated: 1,
    messages: [{ role: 'user', content: title }, { role: 'assistant', content: 'An answer' }], ...over });
  const stopped = plan({ id: 'p2', goal: 'Given up', status: 'stopped', steps: [{ text: 'One', files: ['a.html'], status: 'review', taskId: 'gone' }] });
  const state = fake({ plans: [plan(), stopped], chats: [chat('c1', 'Old talk'), chat('c2', 'Broken talk', { status: 'failed', error: 'No' })],
    tasks: [job({ status: 'review', prompt: 'Fix the title', check: 'node-check', targets: ['a.html'], proposal: { id: 'x', target: 'a.html', before: 'a', after: 'b', files: [{ target: 'a.html', before: 'a', after: 'b' }] } })] });
  const { page, go } = await open(t, '#chat', state);
  const needs = page.locator('[aria-label="Needs you"]');
  await needs.waitFor();
  assert.equal(await needs.locator('.work-row').count(), 2);
  await page.locator('[aria-label="Continue"] .work-row', { hasText: 'Old talk' }).click();
  await page.waitForSelector('.thread');
  assert.equal(await page.locator('.chat-title').innerText(), 'Old talk');
  await page.click('nav .new-chat'); await needs.locator('.work-row[data-kind=plan]').click();
  await page.waitForSelector('#plan-start');
  await go('chat'); await needs.locator('.work-row[data-kind=task]').click();
  await page.waitForFunction(() => location.hash === '#tasks' && document.querySelector('dialog[open] #task'));
});

test('the list beside Settings goes to a part and marks it', { skip }, async t => {
  const { page } = await open(t, '#settings');
  await page.waitForFunction(() => document.querySelector('#your-ais .badge.green'));
  assert.equal(await page.locator('.settings-nav [aria-current]').innerText(), 'Appearance');
  await page.click('[data-part=connect-more]');
  await page.waitForFunction(() => document.querySelector('#connect-more details').open);
  assert.equal(await page.locator('.settings-nav [aria-current]').innerText(), 'More connections');
  assert.ok(await page.locator('#connect-more').isVisible());
  await page.click('[data-part=your-looks]'); await page.click('[data-part=your-skills]');
  assert.equal(await page.locator('.settings-nav [aria-current]').innerText(), 'Assistant skills', 'a second quick click counts too');
});

test('a chat without an answer says why on Home, and goes on with its own AI or another', { skip }, async t => {
  const failed = (id, title, over) => ({ id, title, agent: 'codex', cloudModel: 'gpt-6', project: '/work/site', status: 'failed', error: 'The usage limit is reached.', created: 1, updated: 1,
    messages: [{ role: 'user', content: title }], ...over });
  const cut = [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'Half a', stopped: true, cut: 'failed' }];
  const chats = [failed('c1', 'No reply'), failed('c2', 'Cut off', { messages: cut }), failed('c3', 'Working', { mode: 'agent', messages: cut }),
    failed('c4', 'Two', { pair: 'pair-0001' }), failed('c5', 'Two', { pair: 'pair-0001' })];
  const act = async (a, s) => { const c = s.chats.find(x => x.id === a.id); if (c) { c.status = 'running'; delete c.error } };
  for (const [title, button, want] of [
    ['No reply', 'Try again', { type: 'chatRetry', id: 'c1' }],
    ['No reply', 'Try with Claude X', { type: 'chatRetry', id: 'c1', agent: 'claude', cloudModel: 'claude-x' }],
    ['Cut off', 'Continue', { type: 'chatContinue', id: 'c2' }],
    ['Working', 'Continue with Claude X', { type: 'chat', id: 'c3', agent: 'claude', cloudModel: 'claude-x', mode: 'agent' }]]) {
    const { page, sent } = await open(t, '#chat', fake({ chats: structuredClone(chats), cloud: { claude: [{ id: 'claude-x', name: 'Claude X' }], codex: [{ id: 'gpt-6', name: 'GPT-6' }], gemini: [] }, providers: { claude: true, codex: true } }), { act });
    const row = page.locator('.work-failed', { hasText: title });
    await row.waitFor();
    assert.match(await row.innerText(), /The usage limit is reached/);
    assert.equal(await page.locator('.work-failed', { hasText: 'Two' }).locator('[data-fix]').count(), 0, 'side by side is only opened');
    await row.getByRole('button', { name: button, exact: true }).click();
    await page.waitForSelector('.thread');
    const { prompt, ...got } = sent.find(a => a.id === want.id && a.type !== 'chatFlag');
    assert.deepEqual(got, want);
    assert.equal(Boolean(prompt), want.type === 'chat');
  }
});

test('a new chat starts with Claude, unless you chose a local model', { skip }, async t => {
  const cloud = { claude: [{ id: 'claude-opus-9', name: 'Opus 9' }, { id: 'claude-sonnet-9', name: 'Sonnet 9' }], codex: [], gemini: [] };
  const old = { id: 'c1', title: 'Local talk', agent: 'ollama', model: 'gone:1b', project: '/work/site', status: 'ready', created: 1, updated: 1, messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }] };
  const shows = async (over, pick) => { const { page } = await open(t, '#chat', fake({ models: ['qwen:4b', 'gemma:9b'], model: 'qwen:4b', cloud, ...over }), { storage: pick ? { 'chat-pick': JSON.stringify(pick) } : {} });
    await page.waitForSelector('.model-button'); return page };
  const text = page => page.locator('.model-button').first().innerText();
  assert.match(await text(await shows()), /Sonnet 9/);
  assert.match(await text(await shows({}, { who: 'hermes', model: 'this-mac' })), /Sonnet 9/, 'an AI that is not ready');
  assert.match(await text(await shows({}, { who: 'local:gemma:9b' })), /gemma:9b/, 'your own choice');
  assert.match(await text(await shows({}, { who: 'local:gone:1b' })), /qwen:4b/, 'local stays local');
  assert.match(await text(await shows({ providers: { claude: false } })), /qwen:4b/);
  const page = await shows({ chats: [old] });
  await page.locator('.work-row', { hasText: 'Local talk' }).click(); await page.waitForSelector('.thread');
  assert.match(await text(page), /qwen:4b/, 'an open local chat is never moved to Claude');
});

test('in the Mac app the top of the page moves the window, and its buttons and text still work', { skip }, async t => {
  const chat = { id: 'c1', title: 'My talk', agent: 'claude', project: '/work/site', status: 'ready', created: 1, updated: 1, messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }] };
  const { page } = await open(t, '#chat', fake({ chats: [chat] }), { userAgent: 'Mozilla/5.0 PlaindeskMac' });
  await page.evaluate(() => { window.moves = []; window.webkit = { messageHandlers: { moveWindow: { postMessage: m => window.moves.push(m) } } } });
  const drag = async (x, y, far = 30) => { await page.evaluate(() => { window.moves = [] }); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + far, y + 5); await page.mouse.move(x + far + 5, y + 5); await page.mouse.up(); return page.evaluate(() => window.moves); };
  const at = async s => { const b = await page.locator(s).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  assert.deepEqual(await drag(700, 45), ['drag'], 'the empty top of Home');
  assert.deepEqual(await drag(...await at('.brand span')), ['drag'], 'the name beside the logo');
  assert.deepEqual(await drag(...await at('#sidebar-toggle')), [], 'a button is not a handle');
  assert.deepEqual(await drag(700, 400), [], 'only the top');
  await page.click('.recent'); await page.waitForSelector('.chat-top');
  assert.deepEqual(await drag(...await at('.chat-title')), ['drag'], 'the bar with the chat name');
  const [x, y] = await at('.chat-title');
  await page.evaluate(() => { window.moves = [] }); await page.mouse.dblclick(x, y); await page.waitForSelector('.chat-title-input');
  assert.deepEqual(await page.evaluate(() => window.moves), [], 'a double-click on the name still renames');
  await page.keyboard.press('Escape');
  const top = await page.locator('.chat-top').boundingBox();
  await page.mouse.dblclick(top.x + top.width / 2, top.y + 10);
  assert.deepEqual(await page.evaluate(() => window.moves), ['double']);
});
