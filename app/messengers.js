import { setTimeout as delay } from 'node:timers/promises';
import { keychain } from './connections.js';
import { jsonReply } from './service-response.js';
import { pairing } from './sharing.js';
import { localModels } from './runner.js';

export function transport(service,token,channel,send,stop) {
  let offset = 0, cursor = '', ready = false;
  const telegram = service === 'telegram', slack = service === 'slack';
  async function call(method, body, signal = stop) {
    const headers = { 'Content-Type':'application/json' };
    if (!telegram) headers.Authorization = (slack ? 'Bearer ' : 'Bot ') + token;
    const base = telegram ? 'https://api.telegram.org/bot'+token+'/' :
      slack ? 'https://slack.com/api/' : 'https://discord.com/api/v10/channels/'+channel;
    try {
      const data = await jsonReply(await send(base+method,{
        method:body ? 'POST':'GET', headers, redirect:'error',
        signal:AbortSignal.any([stop,signal,AbortSignal.timeout(40000)]),
        body:body ? JSON.stringify(body) : undefined
      }));
      if ((telegram || slack) && data.ok !== true) throw Error();
      return data;
    } catch { throw Error('Bot unavailable. Check its token, permissions and private chat.'); }
  }
  return {
    async poll() {
      if (telegram) {
        const {result} = await call('getUpdates',{offset,timeout:25,limit:20,allowed_updates:['message']});
        const messages = [];
        for (const {update_id,message:m} of result) {
          offset = update_id+1;
          if (m?.chat?.type === 'private' && !m.from?.is_bot && Number.isSafeInteger(m.from?.id) && m.from.id === m.chat.id && !m.forward_origin)
            messages.push({id:String(m.from.id),time:m.date*1000,text:m.text});
        }
        return messages;
      }
      if (!ready && !slack) {
        const dm = await call('');
        if (dm.type !== 1 || dm.id !== channel) throw Error();
        ready = true;
      }
      const list = slack ? (await call('conversations.history?channel='+channel+'&limit=15'+(cursor?'&oldest='+cursor:''))).messages :
        await call('/messages?limit=15'+(cursor?'&after='+cursor:''));
      const messages = [];
      for (const m of list.reverse()) {
        if (slack) {
          if (!/^\d+\.\d+$/.test(m.ts)) continue;
          cursor = m.ts;
          if (!m.bot_id && !m.subtype && /^U[A-Z0-9]+$/.test(m.user))
            messages.push({id:m.user,time:Number(m.ts)*1000,text:m.text});
        } else {
          if (!/^\d+$/.test(m.id)) continue;
          cursor = m.id;
          if (m.channel_id === channel && !m.author?.bot && !m.webhook_id && /^\d+$/.test(m.author?.id) && m.type === 0)
            messages.push({id:m.author.id,time:Date.parse(m.timestamp),text:m.content});
        }
      }
      return messages;
    },
    reply(id,text,signal) {
      if (text.includes(token)) throw Error();
      if (telegram) return call('sendMessage',{chat_id:id,text:text.slice(0,4000),link_preview_options:{is_disabled:true}},signal);
      if (slack) return call('chat.postMessage',{channel,text:text.slice(0,3900),mrkdwn:false,unfurl_links:false,unfurl_media:false},signal);
      return call('/messages',{content:text.slice(0,1900),allowed_mentions:{parse:[]},flags:4},signal);
    }
  };
}

export function messenger(service,{vault=keychain(service),models=localModels,send=fetch,run,now=Date.now}={}) {
  let live, generation = 0, changing = false;
  function close() {
    generation++;
    live?.stop.abort();
    live?.gate.close();
    live = null;
  }
  async function listen(state) {
    const {gate,bot,stop,since} = state;
    while (!stop.signal.aborted) {
      try {
        const messages = await bot.poll();
        if (state !== live) break;
        state.notice = 'Listening for private messages.';
        for (const {id,time,text} of messages) {
          if (state !== live || !(time >= since) || typeof text !== 'string' || !text.trim()) continue;
          if (!gate.has(id)) {
            if (!/^[a-f0-9]{32}$/.test(text.trim())) continue;
            try { gate.pair(text.trim(),id,id); } catch { continue; }
            await bot.reply(id,'Paired. Send one question at a time. Only local text chat is available.',gate.signal(id));
          } else if (!/^[a-f0-9]{32}$/.test(text.trim())) {
            let answer;
            try { answer = await gate.ask(id,text); } catch { answer = 'Could not answer. Check the local model or shorten your message.'; }
            if (state === live && gate.has(id)) await bot.reply(id,answer,gate.signal(id));
          }
        }
      } catch { state.notice = 'Connection failed. Check bot permissions and token. Retrying.'; }
      const interval = state.notice.startsWith('Connection') ? 30000 : service === 'telegram' ? 500 : service === 'slack' ? 61000 : 5000;
      await delay(interval,null,{signal:stop.signal,ref:false}).catch(()=>{});
    }
  }
  return async action => {
    let code;
    if (action.op === 'shutdown') { close(); return {}; }
    if (action.op === 'enable' || action.op === 'disable') {
      if (changing) throw Error('Wait for the Keychain update.');
      changing = true;
      try {
        if (action.op === 'disable') { close(); await vault.remove(); return {devices:[]}; }
        const { consent,model,token,channel } = action;
        const pattern = service === 'telegram' ? /^\d{5,15}:[\w-]{25,100}$/ : /^[\w.-]{20,300}$/;
        if (live || consent !== true || typeof token !== 'string' || !pattern.test(token) ||
            (service === 'discord' && !/^\d{15,22}$/.test(channel)) ||
            (service === 'slack' && !/^D[A-Z0-9]{7,20}$/.test(channel))) throw Error();
        const ticket = ++generation;
        if (!(await models()).includes(model)) throw Error();
        await vault.set({token});
        if (ticket !== generation) throw Error();
        const gate = pairing(model,run,now), stop = new AbortController();
        code = gate.issue();
        live = { gate, model, stop, since:now(), bot:transport(service,token,channel,send,stop.signal), notice:'Connecting…' };
        void listen(live);
      } catch { throw Error('Check the local model, bot details and macOS Keychain access.'); }
      finally { changing = false; }
    }
    if (action.op === 'code') code = live?.gate.issue();
    if (action.op === 'remove' && action.id) live?.gate.remove(action.id);
    return { code, model:live?.model, notice:live?.notice, devices:live?.gate.list() || [] };
  };
}
