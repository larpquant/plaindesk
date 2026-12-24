import { jsonReply } from './service-response.js';
import { spawn } from 'node:child_process';
import { pictures } from './pictures.js';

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

export function providerService(vault = keychain('compatible'), send = fetch) {
  let active, saving = false;
  const describe = config => config ? { id:config.id, base:config.base, kind:config.kind, model:config.model } : {};
  return async action => {
    if (saving) throw Error('Wait for the Keychain update.');
    if (action.op === 'save' || action.op === 'remove') {
      if (active) throw Error('Stop the current request first.');
      saving = true;
      try {
        if (action.op === 'remove') { await vault.remove(); return {}; }
        const { key, kind, model, consent, base } = action;
        if (consent !== true || typeof key !== 'string' || !/^[!-~]{1,1500}$/.test(key) ||
            !['openai','anthropic'].includes(kind) || typeof model !== 'string' || !/^[\w.][\w.:/-]{0,179}$/.test(model) ||
            typeof base !== 'string' || base.includes(key) || model.includes(key)) throw Error();
        const config = { id:crypto.randomUUID(), key, kind, model, base:endpoint(base) };
        await vault.set(config);
        return describe(config);
      } catch { throw Error('Check the address, model, key and permission to use macOS Keychain.'); }
      finally { saving = false; }
    }
    if (action.op === 'stop') { active?.abort(); return {}; }
    if (active) throw Error('A request is already running.');
    const controller = new AbortController();
    active = controller;
    try {
      const config = await vault.get();
      if (action.op === 'status') return describe(config);
      if (!config || config.id !== action.id) throw Error();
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
}
