import { networkInterfaces } from 'node:os';
import { execFileSync } from 'node:child_process';
import { randomBytes, generateKeyPairSync, X509Certificate } from 'node:crypto';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { localModels, runAgent } from './runner.js';

const secret = () => randomBytes(16).toString('hex');
export function pairing(model, run = runAgent, now = Date.now) {
  const devices = new Map();
  let code, expiry, attempts, busy, locked = 0;
  function issue() {
    if (now() < locked) throw Error('Wait five minutes after failed attempts.');
    expiry = now() + 300000;
    attempts = 5;
    return code = secret();
  }
  function pair(input, name, token = secret()) {
    if (!code || now() >= expiry || devices.size >= 12) throw Error();
    if (input !== code) {
      if (!--attempts) { locked = now() + 300000; code = null; }
      throw Error();
    }
    code = null;
    devices.set(token, { id:crypto.randomUUID(), name:String(name).slice(0,60), controller:new AbortController() });
    return token;
  }
  function remove(id) {
    for (const [token,device] of devices) if (!id || device.id === id) {
      device.controller.abort();
      devices.delete(token);
    }
  }
  async function ask(token, prompt) {
    const device = devices.get(token);
    if (!device || busy || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) throw Error();
    busy = true;
    try {
      const signal = device.controller.signal;
      const answer = await run({ agent:'ollama', project:process.cwd(), prompt, model, signal });
      signal.throwIfAborted();
      return answer.slice(0,12000);
    } finally { busy = false; }
  }
  return { issue, pair, ask, remove, signal:token=>devices.get(token).controller.signal, has:token=>devices.has(token), close(){ code = null; remove(); },
    list:()=>Array.from(devices.values(), ({id,name})=>({id,name})) };
}

export function certificate() {
  const key = generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'pem'});
  const cert = execFileSync('/usr/bin/openssl',['req','-new','-x509','-key','/dev/stdin','-days','1','-subj','/CN=Plaindesk'],
    { input:key, timeout:5000, stdio:['pipe','pipe','pipe'] });
  return { key, cert };
}
const addresses = () => Object.values(networkInterfaces()).flat()
  .filter(row => !row.internal && row.family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(row.address))
  .map(row => row.address);

export function remotePage(session, origin) {
  return async (req,res) => {
    const send = (status,type,body) => res.writeHead(status,{
      'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    }).end(body);
    try {
      if (origin() !== 'https://'+req.headers.host) throw Error();
      if (req.method === 'GET' && ['/', '/phone.js','/phone.css'].includes(req.url)) {
        const file = req.url === '/' ? '/phone.html' : req.url;
        return send(200,file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html',readFileSync(new URL('.'+file,import.meta.url)));
      }
      if (req.method !== 'POST' || req.headers.origin !== origin() || req.headers['content-type'] !== 'application/json') throw Error();
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) { body += chunk; if (body.length > 16000) throw Error(); }
      const { code,name,prompt } = JSON.parse(body);
      if (req.url === '/pair' && typeof name === 'string' && name.trim())
        return send(200,'application/json',JSON.stringify({ token:session.pair(code,name) }));
      if (req.url === '/ask' && req.headers.authorization?.startsWith('Bearer '))
        return send(200,'application/json',JSON.stringify({ answer:await session.ask(req.headers.authorization.slice(7),prompt) }));
      throw Error();
    } catch { send(403,'application/json','{}'); }
  };
}

export function remoteService({ listen=createServer, ips=addresses, models=localModels, run }={}) {
  let server, session, details, starting = false, generation = 0;
  function close() {
    generation++;
    session?.close();
    server?.close();
    server?.closeAllConnections();
    server = session = details = null;
  }
  return async action => {
    let code;
    if (action.op === 'disable') close();
    if (action.op === 'enable') {
      const { address, model, consent } = action;
      if (server || starting || consent !== true || !ips().includes(address)) throw Error('Choose a private network address.');
      starting = true;
      const ticket = ++generation;
      try {
        if (!(await models()).includes(model) || ticket !== generation) throw Error();
        const tls = certificate();
        const fingerprint = new X509Certificate(tls.cert).fingerprint256;
        session = pairing(model,run);
        server = listen({ ...tls, minVersion:'TLSv1.2', requestTimeout:15000, headersTimeout:10000 },remotePage(session,()=>details?.url));
        server.maxConnections = 16;
        await new Promise((resolve,reject)=>server.once('error',reject).listen(0,address,resolve));
        if (ticket !== generation) throw Error();
        details = { url:'https://'+address+':'+server.address().port, fingerprint, model };
        server.on('error',close);
        code = session.issue();
      } catch { close(); throw Error('Cannot start secure sharing. Check the network address, local model and system OpenSSL.'); }
      finally { starting = false; }
    }
    if (action.op === 'code') code = session?.issue();
    if (action.op === 'remove' && action.id) session?.remove(action.id);
    return { ...details, code, addresses:ips(), devices:session?.list() || [] };
  };
}
