import { jsonReply } from './service-response.js';
import { spawn } from 'node:child_process';
import { pictures } from './pictures.js';
import { modelId, serviceTurn } from './service.js';
import { readFileSync, writeFileSync, renameSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';

// The interactive command reads a single base64 value from stdin. Neither the
// process arguments nor errors contain credentials.
function security(args, input = '') {
  return new Promise((resolve,reject) => {
    const child = spawn('/usr/bin/security', args, { stdio:['pipe','pipe','ignore'], timeout:15000 });
    let data = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { data += chunk; });
    child.on('error', reject);
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('close', code => {
      if (code === 44 && !input) resolve('');
      else if (code === 0) resolve(data.trim());
      else reject(Error('Keychain unavailable.'));
    });
  });
}

export function keychain(service, execute = security) {
  if (!/^[a-z-]+$/.test(service)) throw Error('Invalid service.');
  const name = 'plaindesk-' + service;
  const read = () => execute(['find-generic-password','-s',name,'-a','Plaindesk','-w']);
  return {
    async get() {
      const data = await read();
      return data ? JSON.parse(Buffer.from(data,'base64').toString()) : null;
    },
    async set(value) {
      const data = Buffer.from(JSON.stringify(value)).toString('base64');
      if (data.length > 3500) throw Error('Key too long.');
      await execute(['-i'], 'add-generic-password -U -s ' + name + ' -a Plaindesk -w ' + data + '\n');
      if (await read() !== data) throw Error('Could not verify Keychain update.');
    },
    async remove() {
      await execute(['delete-generic-password','-s',name,'-a','Plaindesk']);
      if (await read()) throw Error('Could not remove key.');
    }
  };
}

function endpoint(base) {
  const url = new URL(base);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
      url.username || url.password || url.search || url.hash || !/^\/[\w./-]*$/.test(url.pathname) || base.length > 240)
    throw Error();
  return url.href.replace(/\/+$/, '');
}

// What the page needs to know about the saved service (address and model names, never the key), so that showing the model
// list does not have to open the Keychain.
export function serviceNote(file) {
  const read = () => { try { const v = JSON.parse(readFileSync(file, 'utf8')); return v?.id && Array.isArray(v.models) ? v : null; } catch { return null; } };
  return { read, write(value) {
    if (!value) return rmSync(file, { force: true });
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600 }); renameSync(file + '.tmp', file);
  } };
}
const modelOk = name => typeof name === 'string' && /^[\w.@][\w.:/@-]{0,179}$/.test(name);

export function providerService(vault = keychain('compatible'), send = fetch, note = null) {
  let active, saving = false;
  // Keep the note in step with the Keychain; extra model names belong to the same service only.
  const remember = config => {
    if (!note) return;
    const old = note.read();
    if (!config) { if (old) note.write(null); return; }
    if (old?.id !== config.id) note.write({ id: config.id, base: config.base, kind: config.kind, models: [...new Set([config.model, ...(old?.base === config.base ? old.models : [])])] });
  };
  const describe = config => config ? { id:config.id, base:config.base, kind:config.kind, model:config.model } : {};
  const run = async action => {
    if (saving) throw Error('Wait for the Keychain update.');
    if (action.op === 'save' || action.op === 'remove') {
      if (active) throw Error('Stop the current request first.');
      saving = true;
      try {
        if (action.op === 'remove') { await vault.remove(); remember(null); return {}; }
        const { key, kind, model, consent, base } = action;
        if (consent !== true || typeof key !== 'string' || !/^[!-~]{1,1500}$/.test(key) ||
            !['openai','anthropic'].includes(kind) || typeof model !== 'string' || !/^[\w.][\w.:/-]{0,179}$/.test(model) ||
            typeof base !== 'string' || base.includes(key) || model.includes(key)) throw Error();
        const config = { id:crypto.randomUUID(), key, kind, model, base:endpoint(base) };
        await vault.set(config);
        remember(config);
        return describe(config);
      } catch { throw Error('Check the address, model, key and permission to use macOS Keychain.'); }
      finally { saving = false; }
    }
    // The models of this service you want in the chat menu. Their names are not secret, so no Keychain is needed.
    if (action.op === 'models') {
      const now = note?.read(), names = action.models;
      if (!now) throw Error('Save a service first.');
      if (!Array.isArray(names) || !names.length || names.length > 30 || !names.every(modelOk)) throw Error('Write 1 to 30 model names, without spaces in them.');
      note.write({ ...now, models: [...new Set(names)] });
      return { models: note.read().models };
    }
    if (action.op === 'stop') { active?.abort(); return {}; }
    if (active) throw Error('A request is already running.');
    const controller = new AbortController();
    active = controller;
    try {
      const config = await vault.get();
      if (action.op === 'status') { remember(config); return { ...describe(config), ...(note?.read() ? { models: note.read().models } : {}) }; }
      if (!config || (action.op !== 'offers' && config.id !== action.id)) throw Error();
      if (action.op === 'offers') {
        // The names the service itself lists.
        const { key, kind, base } = config;
        const list = await jsonReply(await send(endpoint(base) + '/models', { redirect:'error', signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]),
          headers: kind === 'anthropic' ? { 'x-api-key':key, 'anthropic-version':'2023-06-01' } : { Authorization:'Bearer ' + key } }), 4 * 1024 * 1024);
        return { offers: (list.data || []).map(m => m?.id).filter(modelOk).sort((a, b) => a.localeCompare(b)).slice(0, 2000) };
      }
      if (action.op === 'image') return await pictures(config,action,send,controller.signal);
      if (action.op !== 'chat') throw Error();
      const { model, kind, base, key } = config;
      const messages = action.messages.map(({ role,content }) => {
        if (!['user','assistant'].includes(role) || typeof content !== 'string' || !content.trim() || content.includes(key)) throw Error();
        return { role,content };
      });
      if (messages.length > 31 || messages.at(-1)?.role !== 'user') throw Error();
      const anthropic = kind === 'anthropic';
      const headers = anthropic ? { 'x-api-key':key, 'anthropic-version':'2023-06-01' } : { Authorization:'Bearer ' + key };
      const response = await send(endpoint(base) + (anthropic ? '/messages' : '/chat/completions'), {
        method:'POST', redirect:'error', headers:{ ...headers, 'Content-Type':'application/json' },
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(120000)]),
        body:JSON.stringify({ model, messages, ...(anthropic ? { max_tokens:4096 } : {}) })
      });
      const result = await jsonReply(response);
      const answer = anthropic ? result.content.filter(part => part.type === 'text').map(part => part.text).join('\n') : result.choices[0].message.content;
      if (typeof answer !== 'string' || !answer.trim() || answer.includes(key)) throw Error();
      return { answer:answer.slice(0,32000) };
    } catch { throw Error(controller.signal.aborted ? 'Stopped.' : 'Check the connection, Keychain access, model and account limits.'); }
    finally { active = null; }
  };
  // For normal chats: what is offered, and one request with the saved key. Any number can run at the same time.
  run.info = () => note?.read() || null;
  run.nameOf = id => run.info()?.models.find(name => modelId(name) === id);
  run.turn = async ({ cloudModel, ...rest }) => {
    const config = await vault.get(), info = run.info(), model = run.nameOf(cloudModel);
    if (!config || !info || config.id !== info.id) throw Error('Your service is not connected any more. Add it again in Settings → More connections.');
    if (!model) throw Error('This model is no longer in your list. Pick another one.');
    return serviceTurn({ config: { ...config, base: endpoint(config.base) }, model, send, ...rest });
  };
  return run;
}
