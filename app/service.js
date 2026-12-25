// Talking to the service you saved with your own key: any with an OpenAI or Anthropic style address (OpenRouter, DeepSeek,
// LM Studio and more). Answers arrive as they are written, and the model may ask for tools in Agent mode.
import { createHash } from 'node:crypto';

// A short id for a model name: names hold "/" and ":" which the rest of Plaindesk does not allow in an id.
export const modelId = name => 'm-' + createHash('sha256').update(name).digest('hex').slice(0, 12);

const MAX = 4 * 1024 * 1024;
async function* events(response) {
  let pending = '', size = 0;
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    if ((size += chunk.length) > MAX) throw Error('The answer was too long.');
    const lines = (pending + chunk).split(/\r?\n/); pending = lines.pop();
    for (const line of lines) if (line.startsWith('data:')) { const data = line.slice(5).trim(); if (data && data !== '[DONE]') yield JSON.parse(data); }
  }
  if (pending.startsWith('data:')) { const data = pending.slice(5).trim(); if (data && data !== '[DONE]') yield JSON.parse(data); }
}
const args = text => { try { const v = JSON.parse(text || '{}'); return v && typeof v === 'object' ? { args: v } : { args: {}, broken: true }; } catch { return { args: {}, broken: true }; } };

function openaiBody(model, messages, tools) {
  return { model, stream: true, ...(tools.length ? { tools: tools.map(t => ({ type: 'function', function: t })) } : {}),
    messages: messages.map(m => m.role === 'tool' ? { role: 'tool', tool_call_id: m.id, content: m.content }
      : { role: m.role, content: m.content || (m.calls?.length ? null : ''), ...(m.calls?.length ? { tool_calls: m.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } })) } : {}) }) };
}
// Anthropic keeps the instructions apart, wants user and assistant to take turns, and tool results inside a user turn.
function anthropicBody(model, messages, tools) {
  const turns = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const parts = m.role === 'tool' ? [{ type: 'tool_result', tool_use_id: m.id, content: m.content }]
      : [...(m.content?.trim() ? [{ type: 'text', text: m.content }] : []), ...(m.calls || []).map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args || {} }))];
    if (!parts.length) continue;
    if (turns.at(-1)?.role === role) turns.at(-1).content.push(...parts); else turns.push({ role, content: parts });
  }
  const used = messages.some(m => m.calls?.length);
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  // Earlier tool requests are only understood when the tools are named again, also when no new ones are wanted.
  return { model, stream: true, max_tokens: 8192, ...(system ? { system } : {}), messages: turns, ...(tools.length ? { tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : used ? { tools: [{ name: 'none', description: 'Not available.', input_schema: { type: 'object', properties: {} } }], tool_choice: { type: 'none' } } : {}) };
}

function problem(status, body) {
  let said = '';
  try { const e = JSON.parse(body); said = String(e.error?.message || e.message || e.error || ''); } catch { /* not in a form to show */ }
  const why = status === 401 || status === 403 ? 'The service did not accept your key.' : status === 402 ? 'Your account at the service has no credit left.' : status === 429 ? 'The service says you reached a limit. Wait a moment and try again.'
    : status === 404 ? 'The service does not know this model or address.' : status >= 500 ? 'The service has a problem right now. Try again later.' : 'The service did not accept the request.';
  return why + (said ? ' It said: ' + said.replace(/\s+/g, ' ').slice(0, 240) : '') + (status === 401 || status === 403 || status === 404 ? ' Check it in Settings → More connections.' : '');
}

export async function serviceTurn({ config, model, messages, tools = [], signal, onText, send = fetch, idle = 180000 }) {
  const { key, kind, base } = config, anthropic = kind === 'anthropic';
  // The key never travels as text, for example when you pasted it into the chat.
  const clean = messages.map(m => ({ ...m, content: String(m.content ?? '').replaceAll(key, '[key removed]') }));
  const controller = new AbortController(), all = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
  let timer; const alive = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), idle); };
  const hide = text => String(text).replaceAll(key, '[key removed]');
  alive();
  try {
    const response = await send(base + (anthropic ? '/messages' : '/chat/completions'), { method: 'POST', redirect: 'error', signal: all,
      headers: { 'Content-Type': 'application/json', ...(anthropic ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { Authorization: 'Bearer ' + key }) },
      body: JSON.stringify(anthropic ? anthropicBody(model, clean, tools) : openaiBody(model, clean, tools)) });
    if (!response.ok) throw Object.assign(Error(hide(problem(response.status, (await response.text()).slice(0, 20000)))), { shown: true });
    let text = '', tokens = 0, cut = false;
    const calls = [], add = t => { if (typeof t === 'string' && t) { text += t; onText?.(t); } };
    const finish = () => ({ text: hide(text) + (cut && !calls.length ? '\n\n(Cut at the length limit of the service. Ask it to go on.)' : ''), tokens: tokens || undefined,
      calls: calls.filter(c => c?.name).map((c, i) => ({ id: c.id || 'call-' + i, name: c.name, ...args(c.text) })) });
    if (/application\/json/.test(response.headers.get('content-type') || '')) {
      // Some services do not stream.
      const body = JSON.parse(await response.text());
      if (anthropic) for (const p of body.content || []) { if (p.type === 'text') add(p.text); if (p.type === 'tool_use') calls.push({ id: p.id, name: p.name, text: JSON.stringify(p.input) }); }
      else { const m = body.choices?.[0]?.message || {}; add(m.content); for (const c of m.tool_calls || []) calls.push({ id: c.id, name: c.function?.name, text: c.function?.arguments }); }
      return finish();
    }
    for await (const e of events(response)) {
      alive();
      if (e.error) throw Object.assign(Error(hide('The service stopped: ' + String(e.error.message || e.error).slice(0, 240))), { shown: true });
      if (anthropic) {
        if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') calls[e.index] = { id: e.content_block.id, name: e.content_block.name, text: '' };
        if (e.type === 'content_block_delta') { if (e.delta?.type === 'text_delta') add(e.delta.text); if (e.delta?.type === 'input_json_delta' && calls[e.index]) calls[e.index].text += e.delta.partial_json; }
        if (e.type === 'message_start') tokens += e.message?.usage?.input_tokens || 0;
        if (e.type === 'message_delta') { tokens += e.usage?.output_tokens || 0; if (e.delta?.stop_reason === 'max_tokens') cut = true; }
      } else {
        const choice = e.choices?.[0], d = choice?.delta || {};
        add(d.content);
        for (const c of d.tool_calls || []) {
          const at = calls[c.index ?? 0] ??= { text: '' };
          if (c.id) at.id = c.id; if (c.function?.name) at.name = c.function.name; if (c.function?.arguments) at.text += c.function.arguments;
        }
        if (choice?.finish_reason === 'length') cut = true;
        if (e.usage) tokens = (e.usage.prompt_tokens || 0) + (e.usage.completion_tokens || 0);
      }
    }
    return finish();
  } catch (error) {
    if (signal?.aborted) throw Error('Agent run cancelled');
    if (controller.signal.aborted) throw Error('The service stopped answering.');
    if (error.shown || /^The answer/.test(error.message)) throw Error(error.message);
    throw Error('Could not reach the service. Check your internet connection and the address in Settings → More connections.');
  } finally { clearTimeout(timer); }
}
