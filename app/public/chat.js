// Chat: pick a model (and for Claude Code or Codex, how hard it thinks), type, press Enter.
// "Side by side" sends each message to two models at once; each side is its own chat, linked by a shared pair id.
// While a reply streams in, only that reply is updated, so the page stays still.
// "Can edit files" lets any assistant suggest file changes; they show as a diff and are saved only after Approve.
import { renderDiff } from './diff.js'
import { bindSuggestions } from './suggestions.js'
import { chooseAssistant } from './assistants.js'
import { documents } from './documents.js'
import { connectedChat } from './connections.js'
import { selectPlan } from './projects.js'
import { logo, effortNames, effortMeter, effortSlider, layEffort, moveEffort } from './model-choice.js'
import { format } from './format.js'
import { savedDrafts } from './drafts.js'
import { setupHtml, bindSetup, copyText } from './setup.js'
import { showFiles, closeFiles, followFiles, browsing as filesOpen } from './files.js'
import { pagesOf, showPreview, closePreview, previewing, followPreview } from './preview.js'
import { otherAgents, isOther } from './agents.js'
const online = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', service: 'Your service', ...Object.fromEntries(otherAgents.map(a => [a.id, a.name])) }
const notes = { claude: 'Uses your Claude plan. Can read the folder you chose.', codex: 'Uses your ChatGPT plan. Can read the folder you chose.', gemini: 'Uses your Google account. Can read the folder you chose.' }
const svg = (d, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const icons = {
  plus: svg('<path d="M12 5v14M5 12h14"/>', 15), up: svg('<path d="M12 19V5M6 11l6-6 6 6"/>', 17), stop: '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="2.5" fill="currentColor"/></svg>',
  down: svg('<path d="m6 9 6 6 6-6"/>', 13), two: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M12 4v16"/>', 15), folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', 13),
  more: svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>', 16),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>', 15), build: svg('<path d="M4 20h16M6 16l9-9 3 3-9 9H6z"/>', 15), search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>', 14), check: svg('<path d="m5 12 5 5 9-10"/>', 14), right: svg('<path d="m9 6 6 6-6 6"/>', 13)
}
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
let web = false, editing = false, helperPick = '', agentMode = false, pictures = [], allowAllNew = false
const diffs = new Map(), shown = new Map(), thoughts = new Set(), drawnSteps = new WeakMap(), drawn = new WeakMap()
const drafts = savedDrafts('chat-drafts')
// The chat you have open is kept for a reload of this window. Opening Plaindesk again starts with a new chat.
const OPEN_CHAT = 'plaindesk:open-chat'
let reopen = null
try { reopen = sessionStorage.getItem(OPEN_CHAT) } catch { /* blocked: a reload shows a new chat */ }
const select = id => { selected = id; reopen = null; try { if (id) sessionStorage.setItem(OPEN_CHAT, id); else sessionStorage.removeItem(OPEN_CHAT) } catch { /* only for this page then */ } }
let selected = null, draft = drafts.get('new'), project = '', pending = false, query = '', menu = null, more = false
// Pins used to be kept in this browser only; they now live with the chat, so the app window and the browser agree.
const storedPins = load('chat-pins', [])
const oldPins = Array.isArray(storedPins) ? storedPins : []
let pinsMoved = !oldPins.length, showArchived = false, afterRender = null
const copyBound = new WeakSet()
const key = c => c?.pair || c?.id || 'new'
// Examples to click: name, icon, the words it writes for you, and whether it may suggest files.
const starters = [
  ['Explain something', '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>', 'Explain this in simple words: '],
  ['Help me write', '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>', 'Help me write: '],
  ['Make a web page', '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/>', 'Make a simple, nice-looking web page about ', true],
  ['Fix a problem', '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6M10 7v3m0 3h.01"/>', 'Something is not working. What happens: ']
]
// One of your messages, open for editing: which chat and message, and the words so far.
let rewriting = null, todosOpen = false
const lookedAt = new Set()
let closeMenu, closeSuggestions, focusAfter, browsing, refreshControls
let selection = 0, draftKey = 'new', uploads = 0, pictureError = ''
const shapes = new WeakMap()
let reader, sliding = null, waiting = false
const following = box => box.scrollHeight - box.clientHeight - box.scrollTop < 60
function bindReader(box, old) {
  const jump = box.parentElement.querySelector('.jump-latest')
  const pin = () => { box.scrollTop = box.scrollHeight; jump.hidden = true }
  const update = () => { jump.hidden = following(box) }
  if (!old || old[1]) pin()
  else { box.scrollTop = old[0]; update() }
  box.onscroll = update
  jump.onclick = () => {
    box.focus({ preventScroll: true })
    const quiet = document.documentElement.hasAttribute('data-quiet') || matchMedia('(prefers-reduced-motion: reduce)').matches
    box.scrollTo({ top: box.scrollHeight, behavior: quiet ? 'instant' : 'smooth' })
  }
  // Images, preview resizing and a growing message field can all change the
  // available space without a new reply. Only follow if we were at the end.
  reader.observe(box)
  reader.observe(box.firstElementChild)
}

// The provider may reformat the last paragraph as it adds Markdown. Keep
// completed blocks, selection, table positions and text nodes in place.
function updateReply(el, incoming) {
  let node = el.firstChild
  for (const next of [...incoming.childNodes]) {
    if (!node) { el.append(next); continue }
    const after = node.nextSibling
    if (!node.isEqualNode(next) && !node.classList?.contains('copy-code')) {
      if (node.nodeType === Node.TEXT_NODE && next.nodeType === Node.TEXT_NODE && next.data.startsWith(node.data)) {
        node.appendData(next.data.slice(node.length))
      } else if (node.nodeType === Node.ELEMENT_NODE && next.nodeType === Node.ELEMENT_NODE &&
          node.cloneNode(false).isEqualNode(next.cloneNode(false))) {
        updateReply(node, next)
      } else node.replaceWith(next)
    }
    node = after
  }
  while (node) { const after = node.nextSibling; node.remove(); node = after }
}
// A chat's name: the one you gave it, else its first message.
const chatName = c => c?.title || c?.messages?.find(m => m.role === 'user')?.content || 'New chat'
const picks = ['chat-pick', 'chat-pick-2'].map(key => {
  const saved = load(key, {})
  return { who: saved.who, model: saved.model, effort: saved.effort }
})
// `picks` is what the message box shows. An AI can be away for a moment, and an older chat has its own: so what you
// wanted here (`wanted`) and what a new chat starts with (`usual`) are kept apart from it.
const usual = picks.map(p => ({ ...p })), wanted = picks.map(p => ({ ...p }))
let sideBySide = load('chat-side', false) === true
const seen = new Set()
// What goes out is what this chat uses from now on, also when your usual AI comes back.
const keep = () => picks.forEach((p, i) => set(wanted[i], p))
const lasting = p => p.effort === 'ultracode' ? { ...p, effort: 'xhigh' } : p
const save = () => { picks.forEach((p, i) => { set(usual[i], lasting(p)); set(wanted[i], p) }); try { localStorage.setItem('chat-pick', JSON.stringify(lasting(picks[0]))); localStorage.setItem('chat-pick-2', JSON.stringify(picks[1])); localStorage.setItem('chat-side', JSON.stringify(sideBySide)) } catch { /* keep the in-memory selection */ } }
const pickFromChat = c => c.agent && c.agent !== 'ollama' ? { who: c.agent, model: c.cloudModel, effort: c.effort } : { who: 'local:' + c.model }
const set = (p, values) => { Object.keys(p).forEach(k => delete p[k]); Object.assign(p, values) }

export function chat(root, state, helpers) {
  const { esc, sync, startProject, latest } = helpers
  const chats = state.chats || [], models = state.models || [], projects = state.projects || [], providers = state.providers || {}, cloud = state.cloud || {}
  if (reopen) { const id = reopen; if (chats.some(c => c.id === id)) selectChat(id, chats); else select(null) }
  const current = chats.find(c => c.id === selected)
  const version = selection
  const isHere = () => version === selection && document.body.dataset.page === 'chat'
  const sides = current ? (current.pair ? chats.filter(c => c.pair === current.pair).sort((a, b) => a.created - b.created) : [current]) : null
  const modelList = who => (cloud[who] || []).filter(m => !m.off)
  // Hermes and OpenClaw are installed, but have no model to think with until Ollama runs or you set them up.
  const idle = id => isOther(id) && Boolean(cloud[id]) && !modelList(id).length
  const choices = [...models.map(m => 'local:' + m), ...Object.keys(online).filter(id => providers[id] && !idle(id))]
  const head = sides ? sides.length > 1 : Boolean(choices.length && sideBySide)
  const levelsOf = (p, first = p === picks[0]) => { const m = modelList(p.who).find(m => m.id === p.model); return [...(m?.efforts || []), ...(m?.ultracode && first && !head ? ['ultracode'] : [])] }
  // Make each pick valid: a known assistant, and a model and effort it offers.
  const fix = (p, fallback) => {
    if (!choices.includes(p.who)) { p.who = fallback; delete p.model }
    if (!choices.includes(p.who)) p.who = models.includes(state.model) ? 'local:' + state.model : choices[0] || ''
    const list = modelList(p.who)
    if (list.length) {
      // A first chat with Claude starts on Sonnet: quick, and lighter on your plan than the largest model.
      if (!p.model && !current && p.who === 'claude') p.model = list.find(m => m.id.startsWith('claude-sonnet'))?.id
      if (!list.some(m => m.id === p.model)) p.model = list[0].id
      const efforts = levelsOf(p)
      if (!efforts.includes(p.effort)) p.effort = p.effort === 'ultracode' && efforts.includes('xhigh') ? 'xhigh' : efforts.includes('medium') ? 'medium' : efforts[0]
      if (!p.effort) delete p.effort
    } else { delete p.model; delete p.effort }
    return p
  }
  picks.forEach((p, i) => set(p, wanted[i]))
  // A new chat starts with Claude, which does not load this computer. A local model you chose stays, and so does an open chat's own AI.
  fix(picks[0], !current && !picks[0].who?.startsWith('local:') ? 'claude' : undefined); fix(picks[1], choices.find(c => c !== picks[0].who))
  // Side by side should compare two different set-ups.
  const differ = () => {
    if (!['who', 'model', 'effort'].every(k => picks[1][k] === picks[0][k])) return
    const first = picks[0], other = choices.find(c => c !== first.who)
    const model = modelList(first.who).find(m => m.id !== first.model)
    const levels = modelList(first.who)[0]?.efforts
    if (other) set(picks[1], fix({ who: other }))
    else if (model) set(picks[1], fix({ who: first.who, model: model.id }))
    else if (levels?.length > 1) picks[1].effort = levels.at(-1) === first.effort ? levels[0] : levels.at(-1)
  }
  if (!project || !projects.includes(project)) project = current?.project || projects[0] || ''
  const modelName = (who, id) => (cloud[who] || []).find(m => m.id === id)?.name || id
  const label = p => p.who.startsWith('local:') ? p.who.slice(6) : p.model ? modelName(p.who, p.model) : online[p.who] || ''
  // Older replies carry raw model ids in their label; show the friendly name.
  const replyLabel = (c, text) => { let t = String(text || 'Assistant'); for (const m of cloud[c.agent] || []) t = t.replace(m.id, m.name); return t.replace(/(?<= · )[a-z]+$/, e => effortNames[e] || e) }
  const friendly = text => { let t = String(text || 'Helper'); for (const m of Object.values(cloud).flat()) t = t.replace(m.id, m.name); return t }

  if (!pinsMoved && chats.length) {
    pinsMoved = true
    ;(async () => {
      // Forget the old list only once every pin is saved (an older server does not know chatFlag yet).
      let ok = true
      for (const k of oldPins) { const c = chats.find(x => x.pair === k || x.id === k); if (c && !c.pinned && !await sync({ type: 'chatFlag', id: c.id, pinned: true })) { ok = false; break } }
      if (ok) { try { localStorage.removeItem('chat-pins') } catch {} }
    })()
  }
  // Looking at a chat takes its "new" mark away.
  // It goes by itself, not through `sync`: that takes one request at a time and would turn away a message you send now.
  if (sides?.some(c => c.unread && c.status !== 'running') && document.visibilityState === 'visible' && !lookedAt.has(selected)) {
    const id = selected
    for (const c of sides) delete c.unread
    lookedAt.add(id)
    fetch('/api/workspace', { method: 'POST', headers: { 'X-Plaindesk': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'chatFlag', id, unread: false }) }).catch(() => {}).finally(() => lookedAt.delete(id))
  }
  recents(chats, esc, () => chat(root, latest(), helpers))

  const shape = () => JSON.stringify([selected, picks, head, menu, more, project, (sides || []).map(c => [c.id, c.title, c.status, c.error, c.messages?.length, Boolean(c.messages?.at(-1)?.content), c.messages?.map(m => m.changes?.status || (m.changeError ? 'x' : '')).join(), Boolean(c.messages?.at(-1)?.steps?.length), c.messages?.at(-1)?.helpers?.map(h => h.status).join(), c.messages?.map(m => (m.asks || []).map(a => a.status).join('') + (m.work?.status || '')).join(), Boolean(c.allowAll), Boolean(c.pinned), Boolean(c.archived), c.next, c.todos, Boolean(c.messages?.at(-1)?.stopped)]), rewriting && [rewriting.id, rewriting.at], state.agentModels, allowAllNew, editing, web, helperPick, agentMode, pictures, uploads, pictureError, models, projects, providers, cloud])
  const struct = shape()
  drawHome(root, state, helpers, open => { open(); shapes.delete(root); chat(root, latest(), helpers) })
  // Same layout as before: only a reply grew, so update just that text.
  if (shapes.get(root) === struct && root.querySelector('.chat-layout')) {
    sides?.forEach((c, i) => {
      const box = root.querySelectorAll('.chat-messages')[i], msg = [...(box?.querySelectorAll('.msg.assistant') || [])].at(-1), last = msg?.querySelector(':scope > .chat-content'), m = c.messages.at(-1)
      if (!box || !msg || m?.role !== 'assistant') return
      const atBottom = following(box)
      // New thinking steps: update the open box in place, and follow the newest step only if you were already at its end.
      const body = msg.querySelector('.thinking-body'), steps = stepsHtml(m, esc)
      if (body && drawnSteps.get(body) !== steps) {
        const near = body.scrollHeight - body.clientHeight - body.scrollTop < 40
        body.innerHTML = steps; drawnSteps.set(body, steps)
        if (near) body.scrollTop = body.scrollHeight
      }
      const summary = msg.querySelector('.thinking > summary'), n = (m.steps || []).filter(x => x.kind === 'step').length
      if (summary) summary.textContent = (summary.parentElement.open ? 'Hide' : 'Show') + ' thinking' + (n ? ` · ${n} step${n === 1 ? '' : 's'}` : '')
      const now = (m.steps || []).filter(x => x.kind === 'step').at(-1)?.text, hint = msg.querySelector(':scope > .now-hint')
      if (hint && hint.textContent !== (now || '')) hint.textContent = now || ''
      if (last && drawn.get(last) !== m.content) {
        const incoming = document.createElement('template')
        incoming.innerHTML = format(m.content, esc)
        updateReply(last, incoming.content)
        drawn.set(last, m.content)
      }
      if (atBottom) box.scrollTop = box.scrollHeight
    })
    return
  }
  // A redraw would take the effort slider out of your hand, so it waits until you let go.
  if (sliding?.isConnected) { waiting = true; return }
  closeMenu?.()
  closeSuggestions?.()
  reader?.disconnect()
  shapes.set(root, struct)
  const active = document.activeElement, focus = root.contains(active) ? active.id : '', start = active?.selectionStart, end = active?.selectionEnd
  const oldScroll = new Map([...root.querySelectorAll('.chat-messages')].map(el => [el.dataset.conversation, [el.scrollTop, following(el)]]))

  const controls = (p, i) => {
    const provider = p.who.startsWith('local:') ? 'ollama' : p.who
    const tab = (menu === i && browsing) || (provider === 'ollama' ? 'local' : isOther(provider) || provider === 'service' ? 'others' : provider)
    const list = cloud[tab] || [], efforts = levelsOf(p)
    const name = label(p), providerName = online[provider] || 'Ollama'
    const effortName = effortNames[p.effort] || p.effort, effortKey = 'effort-' + i
    const trigger = (key, css, title, content) => `<button type="button" class="${css} ${menu === key ? 'open' : ''}" data-menu="${key}" aria-haspopup="dialog" aria-expanded="${menu === key}" aria-label="${esc(title)}" title="${esc(title)}">${content}${icons.down}</button>`
    const model = trigger(i, 'model-button', 'Model · ' + providerName + ' · ' + name,
      logo(provider) + `<span class="model-name">${esc(name)}</span>`)
    const effort = efforts.length && p.effort ? trigger(effortKey, 'effort-button', 'Thinking effort · ' + effortName,
      effortMeter(p.effort, efforts) + `<span>${esc(effortName)}</span>`) : ''
    let popup = ''
    if (menu === i) {
      const row = (attr, value, title, note, on, off) => `<button type="button" class="menu-row ${on ? 'on' : ''}" ${attr}="${esc(value)}" aria-pressed="${on}" ${off ? 'disabled' : ''}><span><b>${esc(title)}</b>${note ? `<small>${esc(note)}</small>` : ''}</span>${on ? icons.check : ''}</button>`
      const open = more || list.findIndex(m => m.id === p.model) >= 3
      const tabs = [['claude', 'Claude', providers.claude], ['codex', 'Codex', providers.codex], ['gemini', 'Gemini', providers.gemini], ['local', 'Ollama', models.length], ['others', 'More', true]]
      const hint = id => id === 'local' ? 'Runs on this computer with Ollama.' : id === 'others' ? 'Your own service, and other agents on this computer.' : id === 'gemini' && state.geminiKey ? 'Uses your Gemini key. Only gets what you type.' : notes[id]
      const serviceRows = () => providers.service ? `<p class="menu-note">Your service</p>` + modelList('service').map(m => `<div data-other="service">${row('data-model', m.id, m.name, m.note || '', p.who === 'service' && m.id === p.model)}</div>`).join('') + '<p class="menu-note">Other agents. They can read the folder but not change it.</p>'
        : '<a class="menu-row absent" href="#settings"><span><b>Add a service with your own key</b><small>OpenAI, Anthropic, OpenRouter, DeepSeek, LM Studio and more</small></span></a>'
      const otherRows = () => serviceRows() + [...otherAgents].sort((a, b) => Boolean(providers[b.id]) - Boolean(providers[a.id])).map(a => !providers[a.id]
        ? `<a class="menu-row absent" href="${esc(a.site)}" target="_blank" rel="noopener noreferrer"><span><b>${esc(a.name)}</b><small>Not installed. Open its website</small></span></a>`
        : idle(a.id) ? row('data-who', a.id, a.name, 'Needs a model. Open Ollama, or set it up in Terminal first.', false, true)
        : modelList(a.id).length ? modelList(a.id).map(m => `<div data-other="${a.id}">${row('data-model', m.id, m.name, m.note || '', p.who === a.id && m.id === p.model)}</div>`).join('')
          : row('data-who', a.id, a.name, a.note || 'Uses the model you set up in it', p.who === a.id)).join('')
      popup = `<div class="model-menu model-list" role="dialog" aria-label="Choose a model" data-index="${i}">
        <div class="menu-tabs" role="group" aria-label="Provider">${tabs.map(([id, title, ok]) => `<button type="button" class="${tab === id ? 'on' : ''}" aria-pressed="${tab === id}" data-tab="${id}" ${ok ? '' : 'disabled'} title="${esc(ok ? hint(id) : 'Connect ' + title + ' in Settings')}">${id === 'others' ? '' : logo(id === 'local' ? 'ollama' : id)}${title}</button>`).join('')}</div>
        <p class="menu-note">${esc(hint(tab) || 'Connect an AI in Settings.')}</p>
        ${tab === 'others' ? otherRows() : tab === 'local' ? models.map(m => row('data-who', 'local:' + m, m, '', p.who === 'local:' + m)).join('')
          : list.length ? list.slice(0, open ? list.length : 3).map(m => row('data-model', m.id, m.name || m.id, m.note || '', p.who === tab && m.id === p.model, m.off)).join('') +
            (list.length > 3 && !open ? `<button type="button" class="menu-row more" data-more="1"><span><b>More models</b></span>${icons.right}</button>` : '')
          : row('data-who', tab, online[tab], 'Default model', p.who === tab)}
        ${tabs.some(([, , ok]) => !ok) ? '<a class="menu-foot" href="#settings">Connect another provider</a>' : ''}
      </div>`
    } else if (menu === effortKey && effort) {
      popup = `<div class="model-menu effort-list" role="dialog" aria-label="Thinking effort" data-index="${i}">
        <b class="effort-title">Thinking effort</b>
        ${effortSlider(p.effort, efforts, esc)}
        <small class="effort-note">Higher levels use more time and more of your plan.</small>
      </div>`
    }
    return `<div class="model-controls">${model}${effort}${popup}</div>`
  }
  // Helper model: the main model may hand smaller jobs to it. Cloud helpers use low effort to save your plan.
  const helperChoices = [...models.map(m => ['ollama|' + m, 'This Mac · ' + m]),
    ...Object.keys(online).filter(id => providers[id]).flatMap(id => modelList(id).map(m => [id + '|' + m.id, online[id].replace(' Code', '') + ' · ' + (m.name || m.id)]))]
  if (helperPick && !helperChoices.some(([v]) => v === helperPick)) helperPick = ''
  const helperObject = () => {
    if (!helperPick) return null
    const [agent, id] = helperPick.split('|'), efforts = modelList(agent).find(m => m.id === id)?.efforts || []
    return agent === 'ollama' ? { agent, model: id } : { agent, cloudModel: id, ...(efforts.includes('low') ? { effort: 'low' } : efforts[0] ? { effort: efforts[0] } : {}) }
  }
  const helperParts = m => m.helpers?.length ? `<div class="helper-parts">${m.helpers.map(h => `<details class="helper-part s-${esc(h.status)}"><summary><b>Helper · ${esc(friendly(h.by))}</b> ${{ waiting: 'will do', running: 'is doing', done: 'did', failed: 'could not do' }[h.status] || ''}: ${esc(h.job.length > 90 ? h.job.slice(0, 89) + '…' : h.job)}</summary><p class="helper-job">Job: ${esc(h.job)}</p>${h.text ? `<div class="helper-text">${format(h.text, esc)}</div>` : ''}</details>`).join('')}</div>` : ''
  // "Show thinking": what the assistant reported while it worked. Closed unless you open it.
  const thinking = (m, key) => {
    if (!m.steps?.length) return ''
    const open = thoughts.has(key), n = m.steps.filter(x => x.kind === 'step').length
    return `<details class="thinking" data-key="${esc(key)}" ${open ? 'open' : ''}><summary>${open ? 'Hide' : 'Show'} thinking${n ? ` · ${n} step${n === 1 ? '' : 's'}` : ''}</summary><div class="thinking-body">${stepsHtml(m, esc)}</div></details>`
  }
  // Suggested file changes: the diff (worked out once per change), then Approve / Reject, or Undo for the latest saved one.
  const changePanel = (c, m) => {
    const ch = m.changes
    if (!diffs.has(ch.id)) diffs.set(ch.id, ch.files.map(f => renderDiff(f, esc)).join(''))
    const latest = c.messages.findLast(x => x.changes?.status === 'applied') === m
    const title = { pending: 'Suggested changes · not saved yet', applied: 'Saved', rejected: 'Rejected · nothing was changed', undone: 'Undone · the old files are back' }[ch.status] || ch.status
    // Open while waiting for a decision; afterwards it stays however the user left it.
    const open = shown.get(ch.id + ch.status) ?? ch.status === 'pending'
    return `<div class="chat-changes s-${esc(ch.status)}" data-chat="${esc(c.id)}" data-change="${esc(ch.id)}">
      <p class="changes-head"><b>${esc(title)}</b> · ${ch.files.length} file${ch.files.length === 1 ? '' : 's'}: ${esc(ch.files.map(f => f.target).join(', '))}</p>
      <details class="changes-diff" ${open ? 'open' : ''}><summary>${open ? 'Hide' : 'Show'} the changes</summary>${diffs.get(ch.id)}</details>
      ${ch.status === 'pending' ? `<div class="changes-actions"><button type="button" data-change-act="chatReject">Reject</button><button type="button" class="primary" data-change-act="chatApprove">Approve and save</button></div>` : ''}
      ${ch.status === 'applied' && latest ? `<div class="changes-actions"><button type="button" data-change-act="chatUndo">Undo this change</button></div>` : ''}
      ${ch.status === 'applied' ? `<small>${ch.git ? 'The old versions are kept in git, so Undo can put them back.' : 'This folder has no git, so Undo uses the copy Plaindesk saved.'}</small>` : ''}
    </div>`
  }
  // Agent mode: questions the agent is waiting on (Allow / Don't allow), and what it changed in the folder.
  const asksHtml = (c, m) => (m.asks || []).map(a => a.status !== 'waiting'
    // Answered: one quiet line; open it to see the whole command.
    ? `<details class="agent-ask done s-${esc(a.status)}"><summary>${a.status === 'allowed' ? (a.auto ? 'Ran' : 'Allowed') : 'Not allowed'} · ${esc(a.title || a.tool || 'Tool request')}${a.detail ? ` · <code>${esc(a.detail.split('\n')[0].slice(0, 90))}</code>` : ''}</summary>${a.detail ? `<pre class="chat-code"><code>${esc(a.detail)}</code></pre>` : ''}</details>`
    : `<div class="agent-ask s-${esc(a.status)}" data-chat="${esc(c.id)}" data-ask="${esc(a.id)}">
      <p><b>${esc(a.title || a.tool || 'Tool request')}</b>${a.status === 'waiting' ? ' · waiting for you' : a.status === 'allowed' ? (a.auto ? ' · allowed (Allow everything is on)' : ' · allowed') : ' · not allowed'}</p>
      ${a.detail ? `<pre class="chat-code"><code>${esc(a.detail)}</code></pre>` : ''}${a.note ? `<small>${esc(a.note)}</small>` : ''}
      ${a.status === 'waiting' ? `<div class="changes-actions"><button type="button" data-answer="no">Don't allow</button>${c.agent === 'claude' && !a.connected ? '<button type="button" data-answer="all">Allow everything in this chat</button>' : ''}<button type="button" class="primary" data-answer="yes">Allow once</button></div>` : ''}
    </div>`).join('')
  // A stopped reply says what was already done, and can pick up where it left off.
  const stoppedHtml = (c, m) => {
    if (!m.stopped || c.messages.at(-1) !== m || c.status === 'running' || c.pair) return ''
    const files = m.work?.status === 'done' ? m.work.files.length : 0, ran = (m.asks || []).filter(a => a.status === 'allowed').length, steps = (m.steps || []).filter(x => x.kind === 'step').length
    const did = [files && `changed ${files} file${files === 1 ? '' : 's'}`, ran && `ran ${ran} command${ran === 1 ? '' : 's'}`, !files && !ran && steps && `took ${steps} step${steps === 1 ? '' : 's'}`].filter(Boolean)
    const why = { restart: 'Plaindesk restarted during this reply.', failed: 'This reply ended early.' }[m.cut] || 'You stopped it.'
    return `<div class="stopped-note"><p>${why} ${did.length ? 'Before that it ' + did.join(' and ') + '.' : ['done', 'unknown', 'nogit'].includes(m.work?.status) || c.mode !== 'agent' ? '' : 'Nothing was changed yet.'}</p><button type="button" class="tool" data-continue="${esc(c.id)}">Continue</button></div>`
  }
  const workHtml = (c, m) => {
    const w = m.work
    if (!w || w.status === 'working') return ''
    if (w.status === 'none') return '<p class="chat-hint">No files changed.</p>'
    if (w.status === 'nogit') return '<p class="chat-hint">Plaindesk could not keep a copy of this folder, so it cannot show or undo what changed.</p>'
    if (w.status === 'unknown') return `<p class="chat-hint">Could not list what changed: ${esc(w.error || '')}</p>`
    const latest = c.messages.findLast(x => x.work?.status === 'done') === m
    const names = { A: 'new', M: 'changed', D: 'deleted' }
    const open = shown.get(w.id + w.status) ?? false
    return `<div class="chat-changes s-${w.status === 'undone' ? 'undone' : 'applied'}" data-chat="${esc(c.id)}" data-work="${esc(w.id)}">
      <p class="changes-head"><b>${w.status === 'undone' ? 'Undone · the old files are back' : 'Changed in the folder'}</b> · ${w.files.length} file${w.files.length === 1 ? '' : 's'}</p>
      <ul class="work-files">${w.files.slice(0, 40).map(f => `<li><span>${esc(names[f.status] || f.status)}</span> ${esc(f.path)}</li>`).join('')}${w.files.length > 40 ? `<li>and ${w.files.length - 40} more</li>` : ''}</ul>
      ${w.diff ? `<details class="changes-diff work-diff" ${open ? 'open' : ''}><summary>${open ? 'Hide' : 'Show'} the changes</summary>${unified(w.diff, esc)}</details>` : ''}
      ${w.status === 'done' && latest && c.status !== 'running' ? '<div class="changes-actions"><button type="button" data-undo-work="1">Undo these changes</button></div>' : ''}
      ${w.status === 'done' ? '<small>Hidden, secret and ignored files (like .env) are not covered by Undo.</small>' : ''}
    </div>`
  }
  // Every file changed in this chat, newest action per file, so you can see the whole job at a glance.
  const touched = new Map()
  for (const c of sides || []) c.messages?.forEach(m => {
    const words = { A: 'new', M: 'changed', D: 'deleted' }
    if (m.work && ['done', 'undone'].includes(m.work.status)) m.work.files.forEach(f => touched.set(f.path, { what: m.work.status === 'undone' ? 'undone' : words[f.status] || 'changed', box: `[data-work="${m.work.id}"]` }))
    if (m.changes && m.changes.status !== 'rejected') m.changes.files.forEach(f => touched.set(f.target, { what: { pending: 'suggested', applied: 'changed', undone: 'undone' }[m.changes.status] || m.changes.status, box: `[data-change="${m.changes.id}"]` }))
  })
  const filesMenu = touched.size ? `<div class="column-head opts-wrap"><button type="button" class="tool ${menu === 'files' ? 'open' : ''}" data-menu="files" aria-haspopup="dialog" aria-expanded="${menu === 'files'}" title="Files changed in this chat">Files · ${touched.size}</button>
    ${menu === 'files' ? `<div class="model-menu files-menu" role="dialog" aria-label="Changed files" data-index="files"><p class="menu-note">Changed in this chat. Click one to see it.</p>${[...touched].sort((a, b) => a[0].localeCompare(b[0])).map(([path, t]) => `<button type="button" class="menu-row" data-jump="${esc(t.box)}"><span><b>${esc(path.split('/').pop())}</b><small>${esc(t.what)} · ${esc(path)}</small></span></button>`).join('')}</div>` : ''}</div>` : ''
  // Refresh saved results after a change or undo, without reloading on each streamed token.
  const pages = head ? [] : pagesOf(current)
  const revision = pages.length ? resultRevision(current) : ''
  followPreview(current && pages.length ? { chat: current.id, pages, revision } : null)
  followFiles(current?.project)
  const folderButton = !head && current?.project ? `<button type="button" class="tool ${filesOpen() ? 'open' : ''}" id="chat-files" aria-pressed="${filesOpen()}" title="Look at and change the files of this chat's folder">Folder</button>` : ''
  const previewButton = pages.length ? `<button type="button" class="tool ${previewing() ? 'open' : ''}" id="chat-preview" aria-pressed="${previewing()}" title="See the files this chat saved">Preview</button>` : ''
  const isPinned = Boolean(current?.pinned)
  const chatMenu = current ? `<div class="column-head opts-wrap"><button type="button" class="tool icon-only ${menu === 'chat' ? 'open' : ''}" data-menu="chat" aria-haspopup="dialog" aria-expanded="${menu === 'chat'}" aria-label="Chat options" title="Chat options">${icons.more}</button>
    ${menu === 'chat' ? `<div class="model-menu chat-menu" role="dialog" aria-label="Chat options" data-index="chat">
      <button type="button" class="menu-row" id="chat-rename"><span><b>Rename</b></span></button>
      <button type="button" class="menu-row" id="pin-chat"><span><b>${isPinned ? 'Unpin' : 'Pin to the top'}</b></span></button>
      <button type="button" class="menu-row" id="chat-unread"><span><b>Mark as unread</b></span></button>
      <button type="button" class="menu-row" id="chat-archive"><span><b>${current.archived ? 'Move out of Archived' : 'Archive'}</b><small>${current.archived ? '' : 'Hides it under Archived. Nothing is deleted.'}</small></span></button>
      <button type="button" class="menu-row" id="chat-save"><span><b>Save as text file</b><small>A Markdown file in Downloads.</small></span></button>
      ${!current.pair && ['ollama', 'claude', 'codex', 'service'].includes(current.agent || 'ollama') ? '<button type="button" class="menu-row" id="chat-repeat"><span><b>Repeat on a schedule</b><small>Asks your last message again at the times you choose.</small></span></button>' : ''}
      <button type="button" class="menu-row" id="chat-project"><span><b>Turn into a project</b><small>Use this exchange as the goal for a new plan.</small></span></button>
      <button type="button" class="menu-row danger" id="chat-delete"><span><b>Delete chat</b></span></button>
    </div>` : ''}</div>` : ''
  // A message without an answer can go out again, to the AI picked now: the first one may be out of usage.
  const retryButton = c => c.pair || c.messages?.at(-1)?.role !== 'user' ? '' : ` <button type="button" class="link-button" id="chat-retry">Try again${['who', 'model'].every(k => picks[0][k] === pickFromChat(c)[k]) ? '' : ' with ' + esc(label(picks[0]))}</button>`
  const columns = !sides ? '' : (head ? [0, 1] : [0]).map(i => {
    const c = sides?.[i], running = c?.status === 'running'
    const body = c?.messages?.map((m, n) => {
      if (!m.content && m.role !== 'user' && (!m.work || m.work.status === 'working') && (!m.asks?.length || running) && !m.stopped) return ''
      const id = c.id + ':' + n, fresh = !seen.has(id) && n >= c.messages.length - 2
      if (fresh) seen.add(id)
      return m.role === 'user'
        ? `<div class="msg user ${fresh ? 'enter' : ''}"><div class="bubble">${m.web || m.edit || m.mode ? `<small>${[m.mode === 'agent' && 'Agent mode', m.web && 'Web search', m.edit && 'Can edit files'].filter(Boolean).join(' · ')}</small>` : ''}${m.images?.length ? `<div class="chat-pictures">${m.images.map(n => `<img src="/api/upload?name=${encodeURIComponent(n)}" alt="Picture">`).join('')}</div>` : ''}${rewriting?.id === c.id && rewriting.at === n
          ? `<textarea id="rewrite" aria-label="Edit your message" rows="3" maxlength="8000">${esc(rewriting.text)}</textarea><small>${c.messages.slice(n + 1).some(x => x.role === 'user' || x.work?.status === 'done' || x.changes) ? 'This goes into a new chat, so nothing here is lost.' : 'This takes the place of the last message and its answer.'}</small><span class="queued-actions"><button type="button" class="link-button" id="rewrite-send">Send to ${esc(label(picks[0]))}</button><button type="button" class="link-button" id="rewrite-cancel">Cancel</button></span>`
          : esc(m.content)}</div>${!c.pair && rewriting?.at !== n ? `<div class="msg-tools"><button type="button" data-rewrite="${n}" ${running ? 'disabled' : ''}>Edit</button></div>` : ''}</div>`
        : m.note ? `<div class="msg assistant note"><p class="chat-hint">${esc(m.content)}</p></div>`
        : `<div class="msg assistant ${fresh ? 'enter' : ''}" data-chat="${esc(c.id)}" data-at="${n}"><small class="answered-by">${logo(c.agent)}${esc(replyLabel(c, m.model))}</small>${thinking(m, id)}${helperParts(m)}${asksHtml(c, m)}${m.helpers?.length ? `<p class="answer-by">Answer by ${esc(replyLabel(c, m.model))}</p>` : ''}<div class="chat-content${running && m === c.messages.at(-1) ? ' streaming' : ''}">${format(m.content, esc)}</div><div class="msg-tools"><button type="button" class="copy-msg">Copy reply</button>${!c.pair && !(running && m === c.messages.at(-1)) ? `<button type="button" data-branch="${n}" title="Start a new chat with everything up to here">Branch</button>` : ''}</div>${stoppedHtml(c, m)}${workHtml(c, m)}${m.changes ? changePanel(c, m) : ''}${m.changeError ? `<p class="chat-error">The suggested file change could not be used: ${esc(m.changeError)}</p>` : ''}</div>`
    }).join('') || ''
    const working = c?.messages.at(-1), now = working?.steps?.filter(x => x.kind === 'step').at(-1)?.text
    const waiting = working?.asks?.some(a => a.status === 'waiting')
    const tone = waiting ? 'Waiting for approval' : now || c?.mode === 'agent' ? 'Working' : 'Thinking'
    const wait = running && (working?.role !== 'assistant' || !working?.content) ? `<div class="msg assistant working">
      <div class="typing ${waiting ? 'needs-input' : ''}" role="status"><span class="pulse" aria-hidden="true"><i></i><i></i><i></i></span><span class="typing-label">${tone}</span></div>
      <p class="chat-hint now-hint">${esc(now || '')}</p>
      ${working?.role === 'assistant' ? thinking(working, c.id + ':' + (c.messages.length - 1)) + helperParts(working) + asksHtml(c, working) : ''}
    </div>` : ''
    const nextSettings = c.next?.agent ? [
      label(pickFromChat(c.next)), effortNames[c.next.effort], c.next.mode === 'agent' && 'Agent mode',
      c.next.edit && 'Suggest edits', c.next.web && 'Web search'
    ].filter(Boolean).join(' · ') : ''
    const jump = `<button type="button" class="jump-latest" title="Jump to latest" aria-label="Jump to latest" hidden>${icons.up}</button>`
    return `<div class="chat-column">${head ? `<div class="column-head">${controls(picks[i], i)}</div>` : ''}
      <div class="chat-messages" tabindex="0" role="log" aria-label="${esc(label(picks[i]))} conversation" data-conversation="${esc(c?.id || i)}" aria-live="polite"><div class="thread">${body}${wait}${c?.next ? `<div class="msg user queued" data-chat="${esc(c.id)}"><div class="bubble"><small>${running ? 'Sends when this reply finishes' : 'Not sent yet'}${nextSettings ? ' · ' + esc(nextSettings) : ''}</small>${esc(c.next.prompt)}${c.next.images?.length ? `<small>With ${c.next.images.length} picture${c.next.images.length === 1 ? '' : 's'}</small>` : ''}<span class="queued-actions">${running ? '' : '<button type="button" class="link-button" data-next="send">Send now</button>'}<button type="button" class="link-button" data-next="remove">Remove</button></span></div></div>` : ''}${c?.error ? `<p class="chat-error">${esc(c.error)}${c.status === 'failed' ? retryButton(c) + ' <a href="#settings">Check your AIs</a>' : ''}</p>` : c?.status === 'ready' && retryButton(c) ? `<p class="chat-hint unanswered">You stopped this before it answered.${retryButton(c)}</p>` : ''}</div></div>${jump}</div>`
  }).join('')
  const anyRunning = sides?.some(c => c.status === 'running')
  const canSearch = (head ? picks : [picks[0]]).some(p => ['claude', 'codex'].includes(p.who))
  if (!canSearch) web = false
  const agentModels = state.agentModels || [], first = picks[0].who || '', localPick = first.startsWith('local:')
  const hasSession = !head && ['claude', 'codex'].includes(first)
  const usesFolder = editing || (agentMode && !head) || (head ? picks : [picks[0]]).some(p => ['claude', 'codex'].includes(p.who) || (p.who === 'gemini' && !state.geminiKey) || isOther(p.who))
  // Agent mode, in a single chat: Claude Code and Codex by themselves; a local model that can use tools, or your own
  // service, through Plaindesk's agent. Pictures: Claude Code and Codex.
  const canPicture = hasSession
  const canAgent = hasSession || (!head && (first === 'service' || (localPick && agentModels.includes(first.slice(6)))))
  if (!canAgent) agentMode = false
  const agentOn = () => canAgent && (agentMode || picks[0].effort === 'ultracode'), agentDrawn = agentOn()
  const agentOff = () => { agentMode = false; if (picks[0].effort === 'ultracode') { picks[0].effort = 'xhigh'; keep() } }
  // Everything you switch less often lives behind "+"; what is switched on shows as a small chip you can remove.
  const helperName = helperChoices.find(([v]) => v === helperPick)?.[1]
  const allOn = Boolean(current ? current.allowAll : allowAllNew)
  const optRow = (id, title, note, on, attrs = '') => `<button type="button" class="menu-row ${on ? 'on' : ''}" id="${id}" ${attrs}><span><b>${esc(title)}</b><small>${esc(note)}</small></span>${on ? icons.check : ''}</button>`
  const folderName = p => state.folderLabels?.[p] || p.split('/').pop() || p
  const who = p => p.who.startsWith('local:') ? 'Ollama' : online[p.who]?.replace(' Code', '')
  const folderTitle = current?.project || project
  const folderControl = usesFolder && folderTitle ? `<label class="folder-control ${current ? 'locked' : ''}" title="${esc((current ? 'Chat folder · ' : 'Choose a folder · ') + folderTitle)}">
    ${icons.folder}<span>${esc(folderName(folderTitle))}</span>${current ? `<small class="visually-hidden">Chat folder · ${esc(folderTitle)}</small>` : ''}${!current ? icons.down : ''}
    ${!current ? `<select id="chat-folder" aria-label="Folder the AI can access">${projects.map(p => `<option value="${esc(p)}" ${p === project ? 'selected' : ''}>${esc(folderName(p))}</option>`).join('')}</select>` : ''}
  </label>` : ''
  const optsMenu = `<div class="column-head opts-wrap"><button type="button" class="tool more-options ${menu === 'opts' ? 'open' : ''}" data-menu="opts" aria-haspopup="dialog" aria-expanded="${menu === 'opts'}" title="More options" aria-label="More options">${icons.plus}</button>
    ${menu === 'opts' ? `<div class="model-menu opts-menu" role="dialog" aria-label="More options" data-index="opts">
      ${usesFolder && folderTitle ? `<p class="menu-note folder-location">${current ? 'Chat folder' : 'Folder access'} · ${esc(folderTitle)}</p>` : ''}
      ${usesFolder && !current && state.canPickFolder ? optRow('add-folder', 'Add a folder', 'Pick another folder on this computer.', false) : ''}
      ${canAgent ? optRow('chat-agent', 'Agent mode', picks[0].who !== 'codex' ? 'Changes files by itself. Asks before running commands.' : 'Changes files and runs commands by itself, only in this folder.', agentDrawn, 'role="switch" aria-checked="' + agentDrawn + '"') : ''}
      ${agentDrawn && picks[0].who === 'claude' ? optRow('chat-allow-all', 'Allow everything', 'Runs commands without asking. MCP requests still need approval.', allOn, 'role="switch" aria-checked="' + allOn + '"') : ''}
      ${canPicture ? optRow('chat-picture', 'Add a picture', 'Or paste or drop one into the message.', false) : ''}
      ${canSearch ? optRow('chat-web', 'Web search', 'Look things up online.', web, 'aria-pressed="' + web + '"') : ''}
      ${agentDrawn ? '' : optRow('chat-edit', 'Can edit files', 'Suggests changes. You say yes before they are saved.', editing, 'role="switch" aria-checked="' + editing + '"')}
      ${optRow('chat-documents', 'Documents', 'Open a file or save a copy in Downloads.', false)}
      ${optRow('chat-connected', 'Connected chat', 'Separate conversation with a service saved in Settings.', false)}
      ${!sides ? optRow('chat-side', 'Side by side', 'Ask two AIs the same thing.', sideBySide, 'aria-pressed="' + sideBySide + '"') : ''}
      ${!head && helperChoices.length ? `<label class="menu-row helper-row"><span><b>Helper</b><small>Another AI does the smaller jobs.</small></span><select id="chat-helper" aria-label="Helper model"><option value="">None</option>${helperChoices.map(([v, n]) => `<option value="${esc(v)}" ${v === helperPick ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}
    </div>` : ''}</div>${canPicture ? '<input type="file" id="chat-picture-file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>' : ''}`
  const chip = (key, text) => `<button type="button" class="tool chip" data-off="${key}" title="Turn off">${esc(text)}<span aria-hidden="true">×</span></button>`
  const chips = [agentDrawn && chip('agent', 'Agent mode'), agentDrawn && allOn && picks[0].who === 'claude' && chip('all', 'Allow everything'),
    web && chip('web', 'Web search'), editing && !agentDrawn && chip('edit', 'Can edit files'), !sides && sideBySide && chip('side', 'Side by side'),
    !head && helperName && chip('helper', 'Helper: ' + helperName.replace('This Mac · ', ''))].filter(Boolean).join('')
  const whoLine = !choices.length ? 'No AI is ready. <a href="#settings">Set one up in Settings</a>.'
    : head ? (picks.every(p => p.who.startsWith('local:')) ? 'Local models reply one at a time.' : 'Both models receive the same message.')
    : `${esc(who(picks[0]))} answers${picks[0].who.startsWith('local:') ? ' on this computer' : ''}${usesFolder && project ? ` and can ${editing ? 'suggest changes in' : 'read'} your “${esc(folderName(current?.project || project))}” folder${editing ? '. You say yes before anything is saved' : ''}` : ''}.`
  // The assistant's own to-do list, above the message box while there is something left on it.
  const todos = !head && current?.todos?.length && (anyRunning || current.todos.some(t => t.status !== 'done')) ? current.todos : null
  const todoBar = todos ? `<details class="todo-bar" ${todosOpen ? 'open' : ''}><summary><b>${todos.filter(t => t.status === 'done').length} of ${todos.length} done</b><span>${esc((todos.find(t => t.status === 'doing') || todos.find(t => t.status !== 'done') || todos.at(-1)).text)}</span></summary>
    <ul>${todos.map(t => `<li class="${esc(t.status)}">${t.status === 'done' ? icons.check : '<i></i>'}<span>${esc(t.text)}<small class="visually-hidden">${{ done: ' done', doing: ' in progress' }[t.status] || ' to do'}</small></span></li>`).join('')}</ul></details>` : ''
  const composer = `${todoBar}<form class="chat-compose"><div class="composer">
      ${chips ? `<div class="chat-chips">${chips}</div>` : ''}
      ${uploads ? `<p class="uploading" role="status">Adding ${uploads === 1 ? 'picture' : 'pictures'}…</p>` : ''}
      ${pictureError ? `<p class="chat-error" role="alert">${esc(pictureError)}</p>` : ''}
      ${pictures.length && !canPicture ? '<p class="chat-error">Pictures need a single Claude or Codex chat. Switch models or remove the pictures to send.</p>' : ''}
      ${pictures.length ? `<div class="chat-pictures pending">${pictures.map((n, i) => `<span><img src="/api/upload?name=${encodeURIComponent(n)}" alt="Picture to send"><button type="button" data-unpick="${i}" aria-label="Remove picture" title="Remove">×</button></span>`).join('')}</div>` : ''}
      <textarea id="chat-draft" placeholder="${esc(anyRunning && !head ? current?.next ? 'Write a replacement for the queued message' : 'Queue a follow-up…' : head ? (picks.every(p => p.who.startsWith('local:')) ? 'Message both. They answer one after the other' : 'Message both') : sides ? 'Write a reply' : 'Ask anything, or type / for skills')}" aria-label="Message" rows="1">${esc(draft)}</textarea>
      <div class="composer-row">
        ${optsMenu}${folderControl}
        <span class="spacer"></span>
        ${!head && choices.length ? controls(picks[0], 0) : ''}
        ${anyRunning && !head ? `<button type="submit" class="queue-next" ${draft.trim() ? '' : 'hidden'} ${pending ? 'disabled' : ''}>${current?.next ? 'Replace' : 'Queue'}</button>` : ''}
        ${anyRunning ? `<button type="button" id="chat-stop" class="send-button stop" aria-label="Stop" title="Stop">${icons.stop}</button>` : `<button class="send-button" type="submit" aria-label="Send" title="Send" ${pending || !choices.length || !draft.trim() || pictures.length && !canPicture ? 'disabled' : ''}>${icons.up}</button>`}
      </div></div>${agentDrawn ? `<p class="chat-hint agent-note">${esc(picks[0].who === 'claude' ? ((current ? current.allowAll : allowAllNew) ? 'Claude runs commands without asking in this chat. File changes can be undone; commands cannot.' : picks[0].effort === 'ultracode' ? 'Claude and its helpers change files here and ask before running commands. This uses much more of your plan.' : 'Claude changes files here and asks before running commands.') : picks[0].who === 'codex' ? 'Codex changes files and runs commands in this folder, without internet.' : localPick ? 'The local model reads and changes files here and asks before every command. Nothing leaves this computer. It can take a few minutes.' : 'Your service changes files here and asks before every command. Files it reads are sent to ' + (modelList('service').find(m => m.id === picks[0].model)?.note.split('. ')[0] || 'your service') + '.')}</p>` : `<p class="chat-hint who-answers ${choices.length && !editing && !head ? 'visually-hidden' : ''}">${whoLine}</p>`}<div id="notice" role="alert"></div></form>`

  root.innerHTML = `<div class="chat-layout ${sides ? '' : 'empty'} ${head ? 'two' : ''}">
    ${sides ? `<div class="chat-top"><span class="chat-title" title="Double-click to rename">${current.archived ? '<small class="archived-tag">Archived</small> ' : ''}${esc(chatName(sides[0]).slice(0, 80))}</span>${current.project ? `<span class="chat-where" title="${esc(current.project)}">${icons.folder}${esc(folderName(current.project))}</span>` : ''}<div class="chat-actions">${folderButton}${previewButton}${filesMenu}${chatMenu}</div></div>` : ''}
    ${sides ? `<div class="chat-columns">${columns}</div>${composer}`
    : head ? `<div class="chat-welcome compare-welcome"><h2>Compare replies</h2>
      <div class="compare-models">${picks.map((p, i) => `<div role="group" aria-label="Model ${i + 1}">${controls(p,i)}</div>`).join('')}</div>
      ${composer}</div>`
    : !choices.length ? `<div class="chat-welcome chat-setup"><h2>Connect an AI to start</h2>
      <p>Choose a provider below to get started.</p><button id="service-first" type="button">Open connected chat</button>${setupHtml(state, esc)}</div>`
    : `<div class="chat-welcome"><h2>What can I help with?</h2>
      ${composer}
      <div class="starters"><button type="button" id="assistants">Assistants</button>${starters.map(([name, icon], i) => `<button type="button" data-starter="${i}">${svg(icon,17)}${name}</button>`).join('')}</div><div id="home-work"></div></div>`}
  </div>`
  drawHome(root, state, helpers, open => { open(); shapes.delete(root); chat(root, latest(), helpers) })

  if (!sides && !choices.length && !head) { root.querySelector('#service-first').onclick = connectedChat; menu = null; focusAfter = null; bindSetup(root, async () => await sync() && latest()); return }
  reader = new ResizeObserver(entries => {
    for (const entry of entries) {
      const box = entry.target.closest('.chat-messages')
      if (box && box.parentElement.querySelector('.jump-latest').hidden) box.scrollTop = box.scrollHeight
    }
  })
  root.querySelectorAll('.chat-messages').forEach(box => bindReader(box, oldScroll.get(box.dataset.conversation)))
  const text = root.querySelector('#chat-draft')
  const grow = () => {
    const submit = root.querySelector('.chat-compose [type=submit]')
    if (submit) {
      submit.setAttribute('aria-busy', String(pending))
      submit.disabled = pending || uploads > 0 || !choices.length || !text.value.trim() || Boolean(pictures.length && !canPicture)
      if (anyRunning) submit.hidden = !text.value.trim()
    }
    text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight, 240) + 'px'
  }
  refreshControls = grow
  grow()
  if (focus) { const el = root.querySelector('#' + focus); if (el) { el.focus({preventScroll:true}); if (start != null && el.setSelectionRange) el.setSelectionRange(start, end) } }
  // Never draw Chat over another page: an answer can arrive after you left.
  const render = () => { if (document.body.dataset.page !== 'chat') return; shapes.delete(root); chat(root, latest(), helpers) }
  const preview = root.querySelector('#chat-preview')
  if (preview) preview.onclick = () => {
    if (previewing()) closePreview()
    else { closeFiles(); showPreview({ chat: current.id, project: current.project, pages, revision, esc, onClose: render }) }
    render()
  }
  const folderView = root.querySelector('#chat-files')
  if (folderView) folderView.onclick = () => {
    if (filesOpen()) closeFiles()
    else { closePreview(); showFiles({ project: current.project, esc, onClose: render }) }
    render()
  }
  const connected = root.querySelector('#chat-connected')
  if (connected) connected.onclick = connectedChat
  const docs = root.querySelector('#chat-documents')
  if (docs) docs.onclick = () => documents(esc, current?.project || project, current?.messages?.findLast(m => m.role === 'assistant')?.content || '', value => {
    if (!isHere()) return
    draft = [draft, value].filter(Boolean).join('\n\n')
    drafts.set(draftKey, draft)
    focusAfter = '#chat-draft'
    render()
  })
  const assistants = root.querySelector('#assistants')
  if (assistants) assistants.onclick = () => chooseAssistant(choices, choice => online[choice] || 'Ollama · ' + choice.slice(6), esc, draft, result => {
    if (!isHere()) return
    if (result.who && result.who !== picks[0].who) {
      agentOff()
      allowAllNew = false
      web = false
      set(picks[0], fix({ who: result.who }))
      keep()
    }
    draft = result.prompt
    drafts.set(draftKey, draft)
    focusAfter = '#chat-draft'
    render()
  })
  root.querySelectorAll('[data-starter]').forEach(b => b.onclick = () => {
    const [, , words, files] = starters[b.dataset.starter], old = starters.find(s => draft.startsWith(s[2].trim()))
    // Another example replaces the first one; your own words stay.
    draft = words + (old ? draft.slice(old[2].trim().length).trimStart() : draft)
    drafts.set(draftKey, draft)
    editing = Boolean(files) || (editing && !old?.[3])
    render()
    const box = root.querySelector('#chat-draft')
    box.focus(); box.setSelectionRange(draft.length, draft.length)
  })
  root.querySelectorAll('.copy-msg').forEach(b => b.onclick = async () => {
    // The reply as it was written, so lists and code keep their form when pasted.
    const { chat: id, at } = b.closest('[data-at]').dataset, text = latest().chats?.find(c => c.id === id)?.messages[at]?.content || ''
    b.textContent = await copyText(text) ? 'Copied' : 'Copy failed'
    setTimeout(() => { b.textContent = 'Copy reply' }, 1800)
  })
  const pin = root.querySelector('#pin-chat')
  if (pin) pin.onclick = async () => { menu = null; if (await sync({ type: 'chatFlag', id: current.id, pinned: !isPinned })) render() }
  root.querySelector('.todo-bar')?.addEventListener('toggle', e => { todosOpen = e.target.open })
  const unread = root.querySelector('#chat-unread')
  if (unread) unread.onclick = async () => {
    menu = null
    const id = current.id
    // Leave the chat first, or looking at it would take the mark away again.
    selectChat(null, chats)
    await sync({ type: 'chatFlag', id, unread: true })
    if (document.body.dataset.page === 'chat') render()
  }
  root.querySelectorAll('[data-branch]').forEach(b => b.onclick = async () => {
    b.disabled = true
    const before = new Set(chats.map(c => c.id)), got = await sync({ type: 'chatBranch', id: current.id, at: +b.dataset.branch })
    if (!got) { b.disabled = false; return }
    openNew(before, got)
  })
  // The answer of the server names the new chat; an older one is found by what was not there before.
  const openNew = (before, got) => {
    if (!isHere()) return
    const now = latest().chats || [], id = got.chatId || now.find(c => !before.has(c.id))?.id
    if (id) { selectChat(id, now); focusAfter = '#chat-draft' }
    render()
  }
  root.querySelectorAll('[data-rewrite]').forEach(b => b.onclick = () => {
    const at = +b.dataset.rewrite
    rewriting = { id: current.id, at, text: current.messages[at].content }
    render()
    const box = root.querySelector('#rewrite')
    box.focus({ preventScroll: true }); box.setSelectionRange(box.value.length, box.value.length)
  })
  const rewrite = root.querySelector('#rewrite')
  if (rewrite) {
    const send = root.querySelector('#rewrite-send'), fit = () => { rewrite.style.height = 'auto'; rewrite.style.height = Math.min(rewrite.scrollHeight + 2, 320) + 'px'; send.disabled = !rewrite.value.trim() }
    rewrite.oninput = () => { rewriting.text = rewrite.value; fit() }
    fit()
    const cancel = () => { rewriting = null; render() }
    root.querySelector('#rewrite-cancel').onclick = cancel
    send.onclick = async () => {
      if (!rewrite.value.trim() || send.disabled) return
      send.disabled = true; keep()
      const { id, at } = rewriting, before = new Set(chats.map(c => c.id))
      const got = await sync({ type: 'chatEdit', id, at, prompt: rewrite.value, ...settings(picks[0], web || current.messages[at].web) })
      if (!got) { send.disabled = false; return }
      rewriting = null
      openNew(before, got)
    }
    rewrite.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); cancel() } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send.click() } }
  }
  const archive = root.querySelector('#chat-archive')
  if (archive) archive.onclick = async () => {
    menu = null
    const on = !current.archived
    if (await sync({ type: 'chatFlag', id: current.id, archived: on })) { if (on && isHere()) { selectChat(null, chats); location.hash = 'chat' } render() }
    else render()
  }
  // Save as text file: the server writes it to Downloads and shows it in Finder.
  const saveBtn = root.querySelector('#chat-save')
  if (saveBtn) saveBtn.onclick = async () => {
    menu = null; render()
    const say = t => { if (!isHere()) return; const n = root.querySelector('#notice'); if (n) n.textContent = t }
    try {
      const r = await fetch('/api/export-chat', { method: 'POST', headers: { 'X-Plaindesk': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: current.id }) })
      const body = await r.json()
      say(r.ok ? 'Saved to Downloads: ' + body.path.split('/').pop() : body.error || 'Could not save the chat.')
    } catch { say('Could not save the chat.') }
  }
  // Files: jump to the reply that changed the file and open its changes.
  root.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => {
    const sel = b.dataset.jump
    menu = null
    afterRender = () => {
      const el = root.querySelector(sel); if (!el) return
      const d = el.querySelector('details.changes-diff'); if (d && !d.open) d.open = true
      el.scrollIntoView({ block: 'center' })
    }
    render()
  })
  text.oninput = () => { draft = text.value; drafts.set(draftKey, draft); grow() }
  closeSuggestions = bindSuggestions(text, current?.project || project, esc)
  text.onkeydown = e => {
    // 229: Safari and the Mac app say this for the Enter that ends typing in, for example, Japanese.
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); root.querySelector('.chat-compose').requestSubmit() }
    if (e.key === 'Escape' && menu === null && anyRunning) { e.preventDefault(); root.querySelector('#chat-stop')?.click() }
  }
  const dismiss = (focus = false) => {
    const trigger = root.querySelector(`[data-menu="${menu}"]`)
    menu = null
    closeMenu?.()
    root.querySelector('.model-menu')?.remove()
    trigger?.classList.remove('open')
    trigger?.setAttribute('aria-expanded', 'false')
    shapes.delete(root)
    if (focus) trigger?.focus({ preventScroll: true })
  }
  root.querySelectorAll('[data-menu]').forEach(b => b.onclick = e => {
    e.stopPropagation()
    const value = isNaN(b.dataset.menu) ? b.dataset.menu : +b.dataset.menu
    if (menu === value) return dismiss(true)
    menu = value
    browsing = null
    more = false
    focusAfter = '.model-menu .menu-row.on:not(:disabled), .model-menu :is(.menu-row,select,[data-tab],.effort-range):not(:disabled)'
    render()
  })
  const popup = root.querySelector('.model-menu')
  const trigger = root.querySelector(`[data-menu="${menu}"]`)
  if (menu !== null && popup && trigger) {
    const sheet = matchMedia('(max-width: 640px)')
    const shade = document.createElement('div')
    shade.className = 'sheet-shade'
    shade.onmousedown = e => e.preventDefault()
    shade.onclick = () => dismiss(true)
    popup.before(shade)
    const sheetHeader = document.createElement('div')
    sheetHeader.className = 'sheet-heading'
    sheetHeader.innerHTML = `<b>${esc(popup.getAttribute('aria-label'))}</b><button type="button" aria-label="Close menu">${icons.plus}</button>`
    sheetHeader.querySelector('button').onclick = () => dismiss(true)
    popup.prepend(sheetHeader)
    const place = () => {
      if (sheet.matches) {
        popup.setAttribute('aria-modal', 'true')
        popup.style.removeProperty('left')
        popup.style.removeProperty('top')
        popup.style.removeProperty('max-height')
        return
      }
      popup.removeAttribute('aria-modal')
      const at = trigger.getBoundingClientRect()
      const margin = 12, gap = 8
      const above = at.top - gap - margin, below = innerHeight - at.bottom - gap - margin
      const up = above > below
      const space = Math.max(above, below)
      const max = Math.max(96, Math.min(innerHeight - margin * 2, Math.max(space, 208), 490))
      popup.style.maxHeight = max + 'px'
      const left = trigger.closest('.chat-actions') || menu === 'effort-0' || menu === 'effort-1'
        ? at.right - popup.offsetWidth
        : Math.min(at.left, (trigger.closest('.composer')?.getBoundingClientRect().right ?? innerWidth) - popup.offsetWidth)
      const top = up ? at.top - gap - popup.offsetHeight : at.bottom + gap
      popup.style.left = Math.max(margin, Math.min(left, innerWidth - margin - popup.offsetWidth)) + 'px'
      popup.style.top = Math.max(margin, Math.min(top, innerHeight - margin - popup.offsetHeight)) + 'px'
      popup.classList.toggle('above', up)
    }
    place()
    const close = e => {
      if (e.type === 'keydown') {
        if (e.key !== 'Escape') return
        e.preventDefault()
        dismiss(true)
      } else if (!popup.contains(e.target) && !trigger.contains(e.target)) dismiss()
    }
    // Closes when you tab out of it. Pressing a button in Safari and the Mac app takes the focus from the menu to nothing
    // (the page itself): the menu must still be there when you let go. A press outside it closes it too, above.
    const watchFocus = () => requestAnimationFrame(() => {
      const now = document.activeElement
      if (popup.isConnected && now && now !== document.body && now !== trigger && !popup.contains(now)) dismiss()
    })
    popup.addEventListener('focusout', watchFocus) // popup.onfocusout works in Safari only, so tests in Chrome never saw it
    popup.onclick = e => e.stopPropagation()
    popup.onkeydown = e => {
      if (sheet.matches && e.key === 'Tab') {
        const items = [...popup.querySelectorAll('button:enabled, select:enabled, input:enabled, a[href]')]
        if (e.target === (e.shiftKey ? items[0] : items.at(-1))) {
          e.preventDefault()
          ;(e.shiftKey ? items.at(-1) : items[0]).focus()
        }
        return
      }
      if (e.target.matches('select, input') || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return
      const horizontal = ['ArrowLeft','ArrowRight'].includes(e.key)
      if (horizontal && !e.target.matches('[data-tab]')) return
      e.preventDefault()
      const items = [...popup.querySelectorAll(horizontal ? '[data-tab]:enabled' : 'button:enabled, select:enabled, a[href]')].filter(b => b.getClientRects().length)
      const idx = items.indexOf(document.activeElement), step = ['ArrowUp','ArrowLeft'].includes(e.key) ? -1 : 1
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (items.length + idx + step) % items.length
      items[next]?.focus()
    }
    const p = picks[+popup.dataset.index]
    const choose = () => {
      save()
      focusAfter = `[data-menu="${menu}"]`
      menu = null
      render()
    }
    popup.querySelectorAll('[data-who]').forEach(b => b.onclick = () => { set(p, fix({ who: b.dataset.who })); choose() })
    popup.querySelectorAll('[data-model]').forEach(b => b.onclick = () => {
      const from = b.closest('[data-other]')?.dataset.other || browsing
      if (from && from !== p.who) set(p, { who: from })
      p.model = b.dataset.model
      fix(p)
      choose()
    })
    popup.querySelectorAll('[data-more]').forEach(b => b.onclick = () => {
      more = true
      focusAfter = '.model-menu [data-model]:nth-of-type(n+4):enabled'
      render()
    })
    popup.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
      const id = b.dataset.tab
      if (b.getAttribute('aria-pressed') === 'true') return
      // Browsing providers never changes the next recipient. Commit only a model choice.
      browsing = id
      more = false
      focusAfter = `[data-tab="${id}"]`
      render()
    })
    const range = popup.querySelector('.effort-range')
    if (range) {
      layEffort(popup)
      const levels = levelsOf(p)
      range.oninput = () => {
        const level = levels[range.value]
        if (!level || level === p.effort) return
        p.effort = level
        save()
        moveEffort(popup, trigger, level, levels, esc)
        // The page already shows this choice, so the next refresh has nothing to redraw.
        shapes.set(root, shape())
        if (agentOn() !== agentDrawn) { if (sliding) waiting = true; else { focusAfter = '.effort-range'; render() } }
      }
      range.onpointerdown = () => {
        sliding = range
        const release = () => {
          removeEventListener('pointerup', release); removeEventListener('pointercancel', release); removeEventListener('blur', release)
          sliding = null
          // Safari takes the focus away on a click; give it back so the arrow keys carry on from here.
          if (range.isConnected) range.focus({ preventScroll: true })
          if (waiting) { waiting = false; render() }
        }
        addEventListener('pointerup', release); addEventListener('pointercancel', release); addEventListener('blur', release)
      }
      // The menu sits inside the message form, where Enter would send the message.
      range.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); dismiss(true) } }
    }
    closeMenu = () => {
      shade.remove()
      document.removeEventListener('click', close)
      document.removeEventListener('keydown', close)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      closeMenu = null
    }
    document.addEventListener('click', close)
    document.addEventListener('keydown', close)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
  } else menu = null
  if (focusAfter) {
    const element = popup?.querySelector('.menu-row.on:enabled') && focusAfter.includes('.menu-row.on')
      ? popup.querySelector('.menu-row.on:enabled') : root.querySelector(focusAfter)
    focusAfter = null
    element?.focus({ preventScroll: true })
    if (popup && element) element.scrollIntoView({ block: 'nearest' })
  } else if (popup && !popup.contains(document.activeElement)) {
    popup.querySelector('.menu-row.on:enabled, .menu-row:enabled, select:enabled, .effort-range, [data-tab]:enabled')?.focus({preventScroll:true})
  }
  const add = root.querySelector('#add-folder')
  if (add) add.onclick = async () => {
    if (await sync({type:'pickFolder'}, isHere) && isHere() && latest().picked) { project = latest().picked; render() }
  }
  root.querySelectorAll('details.thinking').forEach(d => d.ontoggle = () => {
    if (d.open) thoughts.add(d.dataset.key); else thoughts.delete(d.dataset.key)
    const n = d.querySelector('summary'); n.textContent = n.textContent.replace(/^(Show|Hide)/, d.open ? 'Hide' : 'Show')
  })
  const helperSelect = root.querySelector('#chat-helper')
  if (helperSelect) helperSelect.onchange = e => { helperPick = e.target.value; render() }
  const editSwitch = root.querySelector('#chat-edit')
  if (editSwitch) editSwitch.onclick = () => { editing = !editing; render() }
  root.querySelectorAll('.changes-diff').forEach(d => d.ontoggle = () => {
    const box = d.closest('[data-change]')
    shown.set(box.dataset.change + box.className.match(/s-(\w+)/)[1], d.open)
    d.querySelector('summary').textContent = (d.open ? 'Hide' : 'Show') + ' the changes'
  })
  root.querySelectorAll('[data-change-act]').forEach(b => b.onclick = async () => {
    const box = b.closest('[data-change]'), type = b.dataset.changeAct
    if (type === 'chatUndo' && !confirm('Put the old versions of these files back? This is blocked if a file was changed again since.')) return
    box.querySelectorAll('button').forEach(x => x.disabled = true)
    if (await sync({ type, id: box.dataset.chat, changeId: box.dataset.change })) render()
    else box.querySelectorAll('button').forEach(x => x.disabled = false)
  })
  const warnAll = 'Allow everything: Claude may run any command in this chat without asking, including sending messages or deploying code. MCP requests sent to Plaindesk still need approval. Commands cannot be undone. Turn it on for this chat?'
  const allowAll = root.querySelector('#chat-allow-all')
  if (allowAll) allowAll.onclick = async () => {
    const on = !(current ? current.allowAll : allowAllNew)
    if (on && !confirm(warnAll)) return
    if (!current) { allowAllNew = on; return render() }
    if (await sync({ type: 'chatAllowAll', id: current.id, on })) render()
  }
  // Rename: the title turns into a text box. Enter saves, Escape cancels, an empty name goes back to the first message.
  const titleEl = root.querySelector('.chat-title'), renameBtn = root.querySelector('#chat-rename')
  const startRename = () => {
    if (!titleEl || !current || titleEl.querySelector('input')) return
    const input = document.createElement('input')
    input.className = 'chat-title-input'; input.maxLength = 100; input.value = current.title || chatName(current).slice(0, 100); input.setAttribute('aria-label', 'Chat name')
    titleEl.replaceChildren(input); input.focus(); input.select()
    let done = false
    const finish = async save => {
      if (done) return; done = true
      if (save && input.value.trim() !== (current.title || '')) await sync({ type: 'chatRename', id: current.id, title: input.value })
      shapes.delete(root); render()
    }
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); finish(true) } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false) } }
    input.onblur = () => finish(true)
  }
  if (renameBtn) renameBtn.onclick = () => { menu = null; afterRender = () => root.querySelector('.chat-title')?.dispatchEvent(new MouseEvent('dblclick')); render() }
  if (titleEl) titleEl.ondblclick = startRename
  const retry = root.querySelector('#chat-retry')
  if (retry) retry.onclick = async () => {
    retry.disabled = true; keep()
    if (!await sync({ type: 'chatRetry', id: current.id, ...settings(picks[0], web || current.messages.at(-1).web) }) && retry.isConnected) retry.disabled = false
  }
  // Who answers and with what: the same for a new message, one that waits and one that is tried again.
  const settings = (p, search = web) => ({ ...(p.who.startsWith('local:') ? { agent: 'ollama', model: p.who.slice(6) } : { agent: p.who, ...(p.model ? { cloudModel: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}) }),
    ...(search && ['claude','codex'].includes(p.who) ? { web: true } : {}), ...(editing && !agentOn() ? { edit: true } : {}), ...(agentOn() ? { mode: 'agent' } : {}), ...(!head && helperObject() ? { helper: helperObject() } : {}) })
  // A chip's × turns that option off.
  root.querySelectorAll('[data-off]').forEach(b => b.onclick = async () => {
    const k = b.dataset.off
    if (k === 'agent') agentOff()
    else if (k === 'all') { if (current) { if (!await sync({ type: 'chatAllowAll', id: current.id, on: false })) return } else allowAllNew = false }
    else if (k === 'web') web = false
    else if (k === 'edit') editing = false
    else if (k === 'side') { sideBySide = false; save() }
    else if (k === 'helper') helperPick = ''
    render()
  })
  const agentSwitch = root.querySelector('#chat-agent')
  if (agentSwitch) agentSwitch.onclick = () => { if (agentOn()) agentOff(); else agentMode = true; render() }
  // Pictures: from the button, by pasting, or by dropping onto the message box.
  const addPictures = async list => {
    const items = [...list], group = pictures, room = 8 - pictures.length - uploads
    const images = items.filter(f => /^image\/(png|jpeg|gif|webp)$/.test(f.type))
    const accepted = images.slice(0, Math.max(0, room))
    pictureError = !images.length ? 'Choose a PNG, JPEG, GIF or WebP image.' : images.length > room ? 'You can attach up to 8 pictures.' : ''
    uploads += accepted.length
    render()
    for (const file of accepted) {
      if (group !== pictures) return
      try {
        if (file.size > 10 * 1024 * 1024) throw Error('Pictures can be up to 10 MB.')
        const r = await fetch('/api/upload', { method: 'POST', headers: { 'X-Plaindesk': '1', 'Content-Type': file.type }, body: file, signal: AbortSignal.timeout(30000) })
        const body = await r.json()
        if (!r.ok || !body.name) throw Error(body.error || 'Could not add the picture.')
        if (group === pictures) pictures.push(body.name)
      } catch (err) { if (group === pictures) pictureError = err.message }
      if (group === pictures) { uploads--; render() }
    }
  }
  const pick = root.querySelector('#chat-picture'), pickFile = root.querySelector('#chat-picture-file')
  if (pick) pick.onclick = () => { dismiss(); pickFile.click() }
  if (pickFile) pickFile.onchange = () => { if (isHere() && pickFile.files.length) addPictures(pickFile.files) }
  if (canPicture) {
    text.onpaste = e => { const files = [...(e.clipboardData?.files || [])]; if (files.length) { e.preventDefault(); addPictures(files) } }
    text.ondragover = e => e.preventDefault()
    text.ondrop = e => { const files = [...(e.dataTransfer?.files || [])]; if (files.length) { e.preventDefault(); addPictures(files) } }
  }
  root.querySelectorAll('[data-unpick]').forEach(b => b.onclick = () => { pictures.splice(+b.dataset.unpick, 1); pictureError = ''; render() })
  root.querySelectorAll('[data-answer]').forEach(b => b.onclick = async () => {
    const box = b.closest('[data-ask]')
    box.querySelectorAll('button').forEach(x => x.disabled = true)
    if (b.dataset.answer === 'all' && !confirm(warnAll)) { box.querySelectorAll('button').forEach(x => x.disabled = false); return }
    const ok = b.dataset.answer === 'all' ? await sync({ type: 'chatAllowAll', id: box.dataset.chat, on: true }) : await sync({ type: 'chatAnswer', id: box.dataset.chat, askId: box.dataset.ask, allow: b.dataset.answer === 'yes' })
    if (!ok) box.querySelectorAll('button').forEach(x => x.disabled = false)
    else render()
  })
  root.querySelectorAll('[data-undo-work]').forEach(b => b.onclick = async () => {
    const box = b.closest('[data-work]')
    if (!confirm('Put these files back the way they were before this reply? This covers every change made in the folder during the reply, including any made outside Plaindesk (for example by Codex in Terminal). It is blocked if a file was changed again since.')) return
    b.disabled = true
    if (await sync({ type: 'chatUndoWork', id: box.dataset.chat, workId: box.dataset.work })) render(); else b.disabled = false
  })
  root.querySelectorAll('.work-diff').forEach(d => d.ontoggle = () => {
    const box = d.closest('[data-work]')
    shown.set(box.dataset.work + (box.classList.contains('s-undone') ? 'undone' : 'done'), d.open)
    d.querySelector('summary').textContent = (d.open ? 'Hide' : 'Show') + ' the changes'
  })
  const search = root.querySelector('#chat-web')
  if (search) search.onclick = () => { web = !web; render() }
  const folder = root.querySelector('#chat-folder'); if (folder) folder.onchange = e => { project = e.target.value; menu = null; render() }
  const side = root.querySelector('#chat-side'); if (side) side.onclick = () => { menu = null; sideBySide = !sideBySide; if (sideBySide) differ(); save(); render() }
  root.querySelector('.chat-compose').onsubmit = async e => {
    e.preventDefault()
    const raw = draft, prompt = raw.trim(), origin = draftKey
    if (!prompt || pending || uploads || !picks[0].who || (anyRunning && head) || (pictures.length && !canPicture)) return
    pending = true; menu = null; grow()
    const sentImages = [...pictures], sentWeb = web
    const before = new Set(chats.map(c => c.id))
    const pair = !sides && head ? crypto.randomUUID() : undefined
    keep()
    const sends = (sides || (head ? [null, null] : [null])).map((c, i) => ({ type: 'chat', ...(c ? { id: c.id } : { project }), ...(pair ? { pair } : {}), ...settings(picks[i]), ...(agentOn() && !c && allowAllNew && picks[0].who === 'claude' ? { allowAll: true } : {}), ...(pictures.length && canPicture ? { images: [...pictures] } : {}), prompt }))
    const action = anyRunning ? { ...sends[0], type: 'chatQueue', replace: true }
      : sends.length === 2 ? { type: 'chatPair', sends } : sends[0]
    const ok = await sync(action, isHere)
    pending = false
    refreshControls?.()
    if (!ok) {
      const notice = isHere() && root.querySelector('#notice')
      if (notice && !notice.textContent) notice.textContent = 'Could not send your message. Please try again.'
      return
    }
    // A late response belongs only to the submitted draft. You can change pages,
    // open a different chat, or keep typing while it is on its way.
    if (drafts.get(origin) === raw) drafts.delete(origin)
    if (draftKey !== origin) return
    const unchanged = draft === raw
    if (unchanged) draft = ''
    if (selection === version || document.body.dataset.page !== 'chat') {
      if (web === sentWeb) web = false
      pictures = pictures.filter(name => !sentImages.includes(name))
      pictureError = ''
    }
    if (!sides && unchanged && isHere()) {
      const { chats: updated = [], chatId } = latest()
      const created = updated.find(c => c.id === chatId) || updated.find(c => !before.has(c.id) &&
        (pair ? c.pair === pair : c.messages?.[0]?.content === prompt))
      if (created) { select(created.id); draftKey = key(created); selection++ }
    }
    if (document.body.dataset.page === 'chat') render()
  }
  const stop = root.querySelector('#chat-stop'); if (stop) stop.onclick = () => sync({ type: 'stopChat', id: selected })
  const del = root.querySelector('#chat-delete')
  if (del) del.onclick = async () => {
    dismiss()
    if (!confirm(sides.length > 1 ? 'Delete both sides of this chat?' : 'Delete this chat?')) return
    if (!await sync({ type: 'deleteChat', id: current.id }, isHere)) return
    drafts.delete(key(current))
    if (draftKey === key(current)) { draft = ''; selectChat(null, latest().chats || []); render() }
  }
  const again = root.querySelector('#chat-repeat')
  if (again) again.onclick = () => {
    menu = null
    const agent = current.agent || 'ollama'
    document.dispatchEvent(new CustomEvent('plaindesk:repeat', { detail: { project: current.project, provider: agent, model: agent === 'ollama' ? current.model : current.cloudModel, effort: ['low', 'medium', 'high'].includes(current.effort) && ['claude', 'codex'].includes(agent) ? current.effort : '',
      ...(current.mode === 'agent' || current.archived ? {} : { chatId: current.id }), prompt: (current.messages.findLast(m => m.role === 'user')?.content || '').slice(0, 4000), repeat: 'daily', next: Date.now() + 86400000 } }))
  }
  const use = root.querySelector('#chat-project'); if (use) use.onclick = () => {
    menu = null
    const last = (current.messages || []).slice(-2).map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n').slice(0, 4000)
    const cloudChoices = current.cloudModel ? { [current.agent]: { cloudModel: current.cloudModel, effort: current.effort } } : {}
    startProject({ project: current.project, agent: current.agent, model: current.agent === 'ollama' || !current.agent ? current.model : undefined, cloudChoices, goal: last })
  }
  root.querySelectorAll('[data-next]').forEach(b => b.onclick = async () => {
    b.disabled = true
    const id = b.closest('[data-chat]').dataset.chat
    if (!await sync(b.dataset.next === 'send' ? { type: 'chatSendNext', id } : { type: 'chatQueue', id, prompt: '' })) b.disabled = false
  })
  root.querySelectorAll('[data-continue]').forEach(b => b.onclick = async () => { b.disabled = true; if (!await sync({ type: 'chatContinue', id: b.dataset.continue })) b.disabled = false })
  if (!copyBound.has(root)) {
    copyBound.add(root)
    // Copy one code block. The buttons are drawn inside replies that update while streaming, so one listener serves them all.
    root.addEventListener('click', async e => {
      const b = e.target.closest?.('.copy-code'); if (!b) return
      b.textContent = await copyText(b.parentElement.querySelector('code').textContent) ? 'Copied' : 'Copy failed'
      setTimeout(() => { b.textContent = 'Copy' }, 1500)
    })
  }
  if (afterRender) { const f = afterRender; afterRender = null; f() }
}

// A git diff, coloured by line: added, removed, file and hunk headers.
function unified(text, esc) {
  return `<pre class="unified">${String(text).split('\n').map(l => `<span class="${l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') || l.startsWith('index ') ? 'h' : l.startsWith('@@') ? 'at' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : ''}">${esc(l)}</span>`).join('\n')}</pre>`
}

function stepsHtml(m, esc) {
  return (m.steps || []).map(x => x.kind === 'step' ? `<p class="step">${esc(x.text)}</p>` : `<p class="thought">${esc(x.text.trim())}</p>`).join('')
}

// Navigation stays live across pages. Filtering never rebuilds the composer.
export function resultRevision(chat) {
  return JSON.stringify(chat.messages.flatMap(m => [m.work, m.changes]
    .filter(item => ['applied', 'done'].includes(item?.status)).map(item => item.id)))
}

export function chatState(sides) {
  if (sides.some(c => c.messages?.some(m => m.asks?.some(a => a.status === 'waiting')))) return 'Waiting for you'
  if (sides.some(c => c.messages?.some(m => m.changes?.status === 'pending'))) return 'Review edits'
  if (sides.some(c => c.next)) return sides.some(c => c.next && c.status !== 'running') ? 'Follow-up paused' : 'Follow-up queued'
  if (sides.some(c => c.status === 'running')) return 'Replying…'
  if (sides.some(c => c.status === 'failed')) return 'No answer'
  if (sides.some(c => c.messages?.at(-1)?.stopped)) return 'Stopped'
  return sides.some(c => c.pair) ? 'Side by side' : ''
}

// How a chat without an answer can go on: send your message again, or pick up a reply that was cut off.
export function canFix(c) {
  const last = c.messages?.at(-1)
  return c.status !== 'failed' || c.pair || c.next ? '' : last?.role === 'user' ? 'retry' : last?.stopped ? 'continue' : ''
}

// Colour only where it means something: waiting for you, went wrong, or busy.
const stateTone = s => ['Waiting for you', 'Review edits', 'Follow-up paused'].includes(s) ? 'needs' : s === 'No answer' ? 'failed' : s === 'Replying…' ? 'busy' : ''
// The first words of the last answer, without the marks of its layout.
export const plainWords = text => String(text || '').slice(0, 600)
  .replace(/```[\s\S]*?(```|$)/g, ' ').replace(/\$\$[\s\S]*?(\$\$|$)/g, ' ')
  .replace(/^\s*\|?[\s|:-]+\|?\s*$/gm, ' ').replace(/^\s*(?:#{1,6}|>|[-*+]|\d{1,3}[.)])\s+/gm, '').replace(/^\s*\||\|\s*$/gm, '').replace(/\s\|\s/g, ' ')
  .replace(/!?\[([^\]\n]*)\]\([^)\s]*\)/g, '$1').replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '$1').replace(/(^|[^\w*])\*(\S(?:[^*\n]*\S)?)\*(?![\w*])/g, '$1$2').replace(/`([^`\n]+)`/g, '$1')
  // A formula, not two prices: nothing but a letter, a bracket or a backslash starts one.
  .replace(/\$([A-Za-z\\({][^$\n]*?)(?<!\s)\$(?!\d)/g, '$1')
  .replace(/\s+/g, ' ').trim().slice(0, 140)
const gist = c => plainWords(c.messages?.findLast(m => m.role === 'assistant' && !m.note && m.content)?.content)
const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return !t ? '' : m < 1 ? 'now' : m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) }
// Home: what waits for you, then the chats you can go on with. Drawn apart from the page, so your typing stays put.
function drawHome(root, state, { esc, pickTask, latest, sync }, go) {
  const box = root.querySelector('#home-work')
  if (!box) return
  const chats = state.chats || [], folder = p => state.folderLabels?.[p] || p?.split('/').pop() || '', byKey = new Map()
  for (const c of chats) byKey.set(key(c), [...(byKey.get(key(c)) || []), c])
  const all = [...byKey.values()].map(sides => ({ c: sides[0], sides, state: chatState(sides), at: Math.max(...sides.map(c => c.updated || c.created || 0)) })).filter(x => !x.c.archived).sort((a, b) => b.at - a.at)
  const row = (kind, id, mark, title, text, where, side, tone = '') => `<li><button type="button" class="work-row" data-kind="${kind}" data-open="${esc(id)}">${mark}<span class="work-text"><b>${esc(title.slice(0, 120))}</b>${text ? `<small>${esc(text)}</small>` : ''}</span><span class="work-where">${esc(where)}</span><span class="work-side ${tone}">${esc(side)}</span></button></li>`
  // The AI in the message box, to try a failed chat with instead of its own.
  const pick = lasting(picks[0]), pickName = !pick.who ? '' : pick.who.startsWith('local:') ? pick.who.slice(6) : (state.cloud?.[pick.who] || []).find(m => m.id === pick.model)?.name || online[pick.who] || ''
  const fixes = c => {
    const how = canFix(c)
    if (!how) return ''
    const own = pickFromChat(c), other = pickName && (own.who !== pick.who || own.model !== pick.model) && (c.mode !== 'agent' || ['claude', 'codex'].includes(pick.who))
    return `<div class="work-fix"><button type="button" class="secondary" data-fix="${esc(c.id)}">${how === 'retry' ? 'Try again' : 'Continue'}</button>${other ? `<button type="button" class="secondary" data-fix="${esc(c.id)}" data-other>${how === 'retry' ? 'Try' : 'Continue'} with ${esc(pickName)}</button>` : ''}</div>`
  }
  const chatRow = x => {
    const failed = x.state === 'No answer' && x.sides.find(c => c.status === 'failed')
    const html = row('chat', x.c.id, logo(x.c.agent || 'ollama'), chatName(x.c), failed && failed.error || gist(x.c), folder(x.c.project), x.state || ago(x.at), stateTone(x.state))
    return failed ? html.replace('<li>', '<li class="work-failed">').replace(/<\/li>$/, () => fixes(failed) + '</li>') : html
  }
  const needs = all.filter(x => stateTone(x.state) === 'needs')
  const plans = (state.plans || []).filter(p => ['ready', 'paused'].includes(p.status) || p.status === 'working' && p.steps?.some(s => s.status === 'review'))
  const inPlan = new Set((state.plans || []).flatMap(p => (p.steps || []).map(s => s.taskId)))
  const tasks = (state.tasks || []).filter(t => t.status === 'review' && !inPlan.has(t.id))
  const waiting = [...needs.map(chatRow),
    ...plans.map(p => row('plan', p.id, logo(p.agent || 'ollama'), p.goal || '', 'Project', folder(p.project), p.status === 'ready' ? 'Plan to read' : p.status === 'paused' ? 'Paused' : 'Review edits', 'needs')),
    ...tasks.map(t => row('task', t.id, logo(t.agent || 'ollama'), t.title || t.prompt || '', 'Quick job', folder(t.project), 'Review edits', 'needs'))]
  const go5 = all.filter(x => !needs.includes(x)).slice(0, 5)
  const part = (name, rows) => rows.length ? `<section class="work" aria-label="${name}"><h3>${name}</h3><ul>${rows.join('')}</ul></section>` : ''
  const html = part('Needs you', waiting) + part('Continue', go5.map(chatRow))
  root.querySelector('.chat-layout').classList.toggle('has-work', Boolean(html))
  if (drawn.get(box) === html) return
  const held = box.contains(document.activeElement) && (document.activeElement.dataset.open || document.activeElement.dataset.fix)
  box.innerHTML = html; drawn.set(box, html)
  if (held) box.querySelector(`[data-open="${CSS.escape(held)}"]`)?.focus({ preventScroll: true })
  box.querySelectorAll('[data-open]').forEach(b => b.onclick = () => {
    const { kind, open } = b.dataset
    if (kind === 'chat') go(() => selectChat(open, latest()?.chats || chats))
    else if (kind === 'plan') { selectPlan(open); location.hash = 'project-mode' }
    else { pickTask(open); location.hash = 'tasks' }
  })
  box.querySelectorAll('[data-fix]').forEach(b => b.onclick = async () => {
    const id = b.dataset.fix, c = (latest()?.chats || chats).find(x => x.id === id), how = c && canFix(c)
    if (!how) return
    const buttons = [...b.parentElement.children], from = selection
    buttons.forEach(x => x.disabled = true)
    // With its own AI the server repeats what the chat used. With another one, only the AI changes.
    const p = lasting(picks[0]), who = !('other' in b.dataset) ? {} : {
      ...(p.who.startsWith('local:') ? { agent: 'ollama', model: p.who.slice(6) } : { agent: p.who, ...(p.model ? { cloudModel: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}) }),
      ...(c.web && ['claude', 'codex'].includes(p.who) ? { web: true } : {}), ...(c.edit ? { edit: true } : {}), ...(c.mode === 'agent' ? { mode: 'agent' } : {}) }
    const ok = await sync(how === 'retry' ? { type: 'chatRetry', id, ...who } : who.agent ? { type: 'chat', id, prompt: 'Continue where you stopped. Do not redo what is already done.', ...who } : { type: 'chatContinue', id })
    if (!ok) buttons.forEach(x => x.disabled = false)
    else if (from === selection && box.isConnected && document.body.dataset.page === 'chat') go(() => selectChat(id, latest()?.chats || chats))
  })
}

export function recents(chats, esc, refresh) {
  const box = document.getElementById('recents')
  if (!box) return
  const redraw = () => recents(chats, esc, refresh)
  const today = new Date().toDateString()
  const when = t => !t ? '' : new Date(t).toDateString() === today ? new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const q = query.trim().toLowerCase()
  const matches = new Set(chats.filter(c => !q || chatName(c).toLowerCase().includes(q) || c.messages?.some(m => m.content?.toLowerCase().includes(q))).map(key))
  const listed = chats.filter(c => matches.delete(key(c))).sort((a,b) => (b.updated || b.created || 0) - (a.updated || a.created || 0))
  const active = document.body.dataset.page === 'chat' && chats.find(c => c.id === selected)
  const groups = new Map()
  for (const c of chats) {
    if (!groups.has(key(c))) groups.set(key(c), [])
    groups.get(key(c)).push(c)
  }
  const row = c => {
    const on = active && key(c) === key(active)
    const state = chatState(groups.get(key(c)))
    const fresh = !state && !(on && document.visibilityState === 'visible') && groups.get(key(c)).some(x => x.unread)
    return `<button type="button" class="recent ${on ? 'selected' : ''} ${fresh ? 'unread' : ''} ${c.archived ? 'archived' : ''}" data-id="${esc(c.id)}" ${on ? 'aria-current="true"' : ''} title="${esc(chatName(c).slice(0, 200))}">
      ${logo(c.agent || 'ollama')}<span>${esc(chatName(c).slice(0, 120))}</span>${fresh ? '<i class="new-dot" role="img" aria-label="New reply"></i>' : ''}<small class="${state ? 'state ' + stateTone(state) : ''}">${esc(state || when(c.updated || c.created))}</small></button>`
  }
  const pinned = listed.filter(c => c.pinned && !c.archived), live = listed.filter(c => !c.pinned && !c.archived), old = listed.filter(c => c.archived)
  const open = showArchived || Boolean(q)
  const group = (name, items) => items.length ? `<p class="nav-label">${name}</p>${items.map(row).join('')}` : ''
  // Midnight today, yesterday and a week back; the clock changing in spring or autumn does not matter here.
  const midnight = new Date().setHours(0, 0, 0, 0), age = c => { const t = c.updated || c.created || 0; return t >= midnight ? 0 : t >= midnight - 864e5 ? 1 : t >= midnight - 6 * 864e5 ? 2 : 3 }
  const list = group('Pinned', pinned) + ['Today', 'Yesterday', 'Previous 7 days', 'Older'].map((name, i) => group(name, live.filter(c => age(c) === i))).join('') +
    (listed.length ? '' : `<p class="nav-label">Chats</p><p class="recent-empty">${q ? 'No matching chats.' : 'Your chats will appear here.'}</p>`) +
    (old.length ? `<button type="button" class="archived-toggle" aria-expanded="${open}">${icons.right} Archived · ${old.length}</button>${open ? old.map(row).join('') : ''}` : '')
  if (!box.querySelector('.recents-list')) {
    box.innerHTML = `<label class="recent-search">${icons.search}<input type="search" placeholder="Filter chats" aria-label="Filter chats"></label><div class="recents-list"></div>`
  }
  const filter = box.querySelector('input')
  filter.oninput = () => { query = filter.value; redraw() }
  if (query !== filter.value) filter.value = query
  box.querySelector('.recent-search').hidden = !query && chats.length < 8
  const holder = box.querySelector('.recents-list')
  if (drawn.get(holder) !== list) {
    const focused = holder.contains(document.activeElement) && document.activeElement.dataset.id
    holder.innerHTML = list; drawn.set(holder, list)
    if (focused) holder.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({preventScroll: true})
  }
  const toggle = holder.querySelector('.archived-toggle')
  if (toggle) toggle.onclick = () => { showArchived = !showArchived; redraw(); holder.querySelector('.archived-toggle')?.focus() }
  holder.querySelectorAll('.recent').forEach(b => b.onclick = () => {
    selectChat(b.dataset.id, chats)
    if (document.body.dataset.page !== 'chat') location.hash = 'chat'
    else refresh?.()
  })
}

export function leaveChat() {
  selection++
  reader?.disconnect()
  refreshControls = null
  menu = null
  closeMenu?.()
  closeSuggestions?.()
  closeSuggestions = null
}

function restoreDraft(next) {
    rewriting = null
    selection++
    uploads = 0
    pictureError = ''
    web = false
    editing = Boolean(next?.edit)
    pictures = []
    allowAllNew = false
    agentMode = next?.mode === 'agent'
    if (!next) helperPick = ''
    drafts.set(draftKey, draft)
    draftKey = key(next)
    draft = drafts.get(draftKey)
    menu = null
    document.body.classList.remove('history-open')
    document.getElementById('history-toggle')?.setAttribute('aria-expanded','false')
  }

export function selectChat(id, chats) {
  const c = chats.find(x => x.id === id)
  if (id === null) { query = ''; restoreDraft(null); select(null); wanted.forEach((p, i) => set(p, usual[i])); return }
  if (!c) return
  restoreDraft(c)
  select(id)
  project = c.project || ''
  query = ''
  const group = c.pair ? chats.filter(x => x.pair === c.pair).sort((a,b) => a.created - b.created) : [c]
  wanted.forEach((p,i) => set(p, group[i] ? pickFromChat(group[i]) : usual[i]))
  helperPick = c.helper ? c.helper.agent + '|' + (c.helper.model || c.helper.cloudModel || '') : ''
}
