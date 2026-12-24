import { randomUUID } from 'node:crypto';
import { nextCron } from './public/calendar.js';

function advance(job, now) {
  if (job.repeat === 'cron') { job.next = nextCron(job.cron, job.zone, now); return; }
  if (job.repeat === 'once') { job.next = null; job.paused = true; return; }
  if (job.repeat === 'interval') {
    const period = job.minutes * 60000;
    job.next += (Math.floor((now - job.next) / period) + 1) * period;
    return;
  }
  const date = new Date(job.next);
  const days = job.repeat === 'weekly' ? 7 : 1;
  date.setDate(date.getDate() + Math.max(1, Math.floor((now - job.next) / (days * 86400000))) * days);
  while (date.getTime() <= now) date.setDate(date.getDate() + days);
  job.next = date.getTime();
}

export function schedules(jobs, allowed, run, persist, clock = Date.now, services = {}) {
  let active, previous = 0, closed = false;
  for (const job of jobs) {
    if (job.history[0]?.status === 'Running') job.history[0].status = 'Interrupted';
  }
  const visible = () => jobs.filter(job => allowed.has(job.project));
  function record(job, status, at) {
    const entry = { at, status };
    job.history.unshift(entry);
    job.history.length = Math.min(job.history.length, 20);
    return entry;
  }
  function conversation(job) {
    if (!job.chatId) return;
    const chat = services.chat?.(job.chatId);
    if (!chat || chat.project !== job.project || (chat.agent || 'ollama') !== job.provider ||
        (job.provider === 'ollama' && chat.model !== job.model) || chat.archived || chat.pair || chat.mode === 'agent' ||
        chat.next || chat.status === 'running' || chat.messages.length > 198)
      throw Error('Choose an idle, single chat in this folder using the same AI.');
    return chat;
  }
  async function start(job, entry) {
    const controller = new AbortController();
    active = { controller, job };
    try {
      const chat = conversation(job), previous = chat?.messages.at(-1);
      const context = chat?.messages.filter(m => m.content && !m.note).slice(-12)
        .map(m => m.role + ': ' + m.content.slice(-4000)).join('\n').slice(-16000);
      const prompt = context ? 'Earlier conversation:\n' + context + '\n\nScheduled request:\n' + job.prompt : job.prompt;
      const args = { project: job.project, prompt, signal: controller.signal };
      const answer = ['claude','codex'].includes(job.provider)
        ? (await services.session({ ...args, agent:job.provider, mode:'read', web:false, ...(job.effort ? { effort:job.effort } : {}) })).answer
        : await run({ ...args, agent:'ollama', model: job.model });
      if (chat && !controller.signal.aborted) {
        if (conversation(job) !== chat || chat.messages.at(-1) !== previous) throw Error('Chat changed.');
        chat.messages.push({ role:'user', content:job.prompt }, { role:'assistant', content:answer.slice(0,12000), model:job.model + ' · Scheduled' });
      }
      entry.status = 'Done';
      entry.answer = answer.slice(0, 12000);
    } catch { entry.status = 'Failed. Check the AI and make sure the selected chat is available and unchanged.'; }
    finally {
      if (controller.signal.aborted) { entry.status = 'Stopped'; delete entry.answer; }
      active = null;
      try { persist(); } catch { job.paused = true; entry.status = 'Could not save. Paused.'; }
    }
  }
  function change(action) {
    if (closed) throw Error('Plaindesk is closing.');
    const now = clock(), list = visible(), job = list.find(item => item.id === action.id);
    const { op, project, prompt, model, repeat } = action;
    if (op === 'tick') {
      const last = previous;
      previous = now;
      const due = list.filter(item => !item.paused && item.next && item.next <= now).sort((left, right) => left.next - right.next);
      if (!due.length) return;
      let chosen;
      for (const item of due) {
        if (!last || now - last > 90000 || now - item.next > 90000) {
          record(item, 'Missed', item.next);
          advance(item, now);
        } else if (!active && !chosen) chosen = item;
      }
      if (!chosen) return;
      advance(chosen, now);
      return chosen;
    }
    if (op === 'stop' && job && active?.job === job) { active.controller.abort(); return; }
    if (job && active?.job === job) throw Error('Stop this job first.');
    if (op === 'save') {
      const cron = repeat === 'cron' ? action.cron : null, zone = repeat === 'cron' ? action.zone : null;
      const next = repeat === 'cron' ? nextCron(cron, zone, now) : action.next;
      if (!allowed.has(project) || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000 ||
          typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model) || /cloud/i.test(model) ||
          !['once', 'daily', 'weekly', 'interval', 'cron'].includes(repeat) || !Number.isSafeInteger(next) || next <= now || next > now + 10 * 366 * 86400000)
        throw Error('Choose a folder, local model, prompt and future time within ten years.');
      if (action.id && !job) throw Error('Schedule not found.');
      if (!job && jobs.length >= 50) throw Error('Delete an old schedule first.');
      const minutes = repeat === 'interval' ? action.minutes : null;
      if (repeat === 'interval' && (!Number.isInteger(minutes) || minutes < 5 || minutes > 10080))
        throw Error('Choose a whole number of minutes between 5 and 10080.');
      const provider = action.provider ?? 'ollama';
      if (provider !== 'ollama' && (!['claude','codex'].includes(provider) || !services.session || action.consent !== true || model !== provider))
        throw Error('Confirm read-only access and possible usage charges first.');
      const effort = action.effort || null;
      if (effort && (provider === 'ollama' || !['low','medium','high'].includes(effort))) throw Error('Choose a supported effort.');
      const values = { project, prompt: prompt.trim(), provider, model, effort, chatId:action.chatId || null, repeat, minutes, cron, zone, next, paused: false };
      conversation(values);
      if (job) Object.assign(job, values);
      else jobs.push({ ...values, id: randomUUID(), history: [] });
      return;
    }
    if (!job) throw Error('Schedule not found.');
    if (op === 'delete') jobs.splice(jobs.indexOf(job), 1);
    else if (op === 'pause') job.paused = true;
    else if (op === 'resume') {
      if (!job.next || (job.repeat === 'once' && job.next <= now)) throw Error('Edit the time first.');
      if (job.next <= now) advance(job, now);
      job.paused = false;
    } else if (op === 'run') {
      if (active) throw Error('Another scheduled job is running.');
      return job;
    } else throw Error('Unknown schedule action.');
  }
  function dispatch(action) {
    if (!closed && action.op === 'tick' && !visible().some(item => !item.paused && item.next && item.next <= clock())) {
      previous = clock();
      return action.list ? structuredClone(visible()) : [];
    }
    const before = structuredClone(jobs);
    const chosen = change(action);
    const entry = chosen && record(chosen, 'Running', clock());
    if (action.op !== 'tick' || chosen || JSON.stringify(before) !== JSON.stringify(jobs)) {
      try { persist(); }
      catch {
        jobs.splice(0, jobs.length, ...before.map(item => item.id === active?.job.id ? active.job : item));
        throw Error('Could not save schedules.');
      }
    }
    if (chosen) void start(chosen, entry);
    return structuredClone(visible());
  }
  return { dispatch, busy: () => Boolean(active), close() { closed = true; active?.controller.abort(); } };
}
