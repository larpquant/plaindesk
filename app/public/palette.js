// Append new dialog.palette to body, remove on close before callbacks. routes is a string array, navigate takes route label, open functions take id.
let seq = 0
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
const attr = (n, o) => { for (const k in o) n.setAttribute(k, o[k]); return n }
const clip = (v, n = 100) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
const list = v => Array.isArray(v) ? v : []
const recent = a => list(a).slice().sort((x, y) => (Number(y?.updated || y?.created) || 0) - (Number(x?.updated || x?.created) || 0))
const day = v => { const d = new Date(v); return v && !isNaN(d) ? d.toLocaleDateString() : '' }
const join = (...a) => a.filter(Boolean).join(' · ')
const base = p => typeof p === 'string' ? p.split('/').pop() : ''
import { otherAgents } from './agents.js'
const names = {codex: 'Codex', claude: 'Claude', gemini: 'Gemini', ollama: 'Ollama', service: 'Your service', ...Object.fromEntries(otherAgents.map(a => [a.id, a.name]))}
// Only a state worth knowing; "ready" and "completed" say nothing new.
const stateName = s => ({running: 'Replying', failed: 'No answer', review: 'Needs your yes', waiting: 'Waiting for you', queued: 'Waiting', paused: 'Paused', planning: 'Planning', working: 'Working', stopped: 'Stopped'})[s] || ''
const agentName = a => names[a] || a
const noteFor = id => { try { return localStorage.getItem('note:' + id) || '' } catch { return '' } }

export function openPalette({icon, routes, routeName, sessions, workspace, navigate, openFolder, openTask, openPlan, openChat, openSession}) {
  const old = document.querySelector('dialog.palette')
  if (old) { old.querySelector('input')?.focus(); return }
  const ws = workspace || {}, id = 'palette-' + (++seq), back = document.activeElement
  const call = (fn, ...a) => () => { if (typeof fn === 'function') fn(...a) }
  const item = (label, detail, run, ...extra) => {
    const l = clip(label) || 'Untitled', d = clip(detail, 80)
    return {label: l, detail: d, run, text: [label, detail, ...extra].map(v => String(v ?? '')).join(' ').toLowerCase()}
  }
  // The full text of a chat or task is searched too; a match there shows the words around it.
  const withBody = (it, body) => { it.body = String(body ?? ''); it.lower = it.body.toLowerCase(); return it }
  const around = (it, q) => {
    const at = it.lower.indexOf(q)
    if (at < 0) return it.detail
    const start = Math.max(0, at - 40)
    return (start ? '…' : '') + clip(it.body.slice(start, at + q.length + 60), 110)
  }
  const route = list(routes).map(String), pairs = new Set()
  const groups = [
    ['Pages', [
      ...route.map(r => ({...item(routeName?.(r) || r, '', call(navigate, r), r), icon:r})),
      ...(route.includes('Chat') ? [item('New chat', 'Start a conversation', call(openChat, null))] : [])]],
    ['Project folders', list(ws.projects).map(path => {
      const label = ws.folderLabels?.[path] || base(path)
      return item(label, 'New plan · ' + path, call(openFolder, path), label.replace(/\s/g,''), path)
    })],
    ['Tasks', recent(ws.tasks).filter(t => t?.id != null).map(t =>
      withBody(item(t.title || t.prompt || t.id, join(base(t.project), agentName(t.agent), stateName(t.status)), call(openTask, t.id), t.project, t.agent, t.id), [t.prompt, t.output].filter(Boolean).join('\n')))],
    ['Plans', recent(ws.plans).filter(p => p?.id != null).map(p =>
      item(p.goal || p.title || p.id, join(base(p.project), stateName(p.status)), call(openPlan, p.id), p.project, p.id))],
    ['Chats', recent(ws.chats).filter(c => c?.id != null && (!c.pair || (!pairs.has(c.pair) && pairs.add(c.pair)))).map(c => {
      const m = list(c.messages), first = m.find(x => x?.role === 'user') || m[0]
      return withBody(item(c.title || first?.content || 'Chat', join(base(c.project), agentName(c.agent), stateName(c.status)), call(openChat, c.id), c.project, c.agent, c.model),
        m.map(x => x?.content).filter(x => typeof x === 'string').join('\n'))
    })],
    ['Sessions', recent(sessions).filter(s => s?.id != null).map(s =>
      item(s.project || s.id, join(agentName(s.agent), s.model, day(s.updated)), call(openSession, s.id), s.id, s.agent, s.path, s.cwd, noteFor(s.id)))],
    ['Said in past sessions', []]
  ]
  // What was said in Claude Code, Codex and Gemini sessions is searched on this Mac by the server.
  const past = groups.at(-1)
  const project = id => list(sessions).find(s => s?.id === id)?.project
  const iconFor = ['Chat', 'Projects', 'Tasks', 'Project mode', 'Sessions', 'Sessions', 'Sessions']
  const glyph = name => {
    const svg = el('span', 'palette-symbol')
    if (icon) svg.innerHTML = icon(name)
    return svg
  }
  let asked = '', timer, request, searching = false, partial = false
  const searchPast = q => {
    if (q === asked) return
    asked = q
    clearTimeout(timer)
    request?.abort()
    past[1] = []
    partial = false
    searching = q.length >= 3
    if (!searching) return
    timer = setTimeout(async () => {
      const controller = request = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 10000)
      try {
        const res = await fetch('/api/workspace', {method: 'POST', signal: controller.signal, headers: {'X-Plaindesk': '1', 'Content-Type': 'application/json'}, body: JSON.stringify({type: 'searchSessions', query: q})})
        const body = await res.json()
        if (!res.ok) throw Error()
        if (done || controller.signal.aborted || asked !== q) return
        past[1] = list(body.results).map(r => {
          const it = item(join(project(r.id) || 'Session', agentName(r.agent), day(r.updated)), (r.role === 'user' ? 'You: ' : 'Reply: ') + r.snippet, call(openSession, r.id, r.snippet))
          it.text = q
          return it
        })
      } catch {
        if (request === controller && asked === q) partial = true
      } finally {
        clearTimeout(timeout)
        if (!done && request === controller && asked === q) {
          searching = false
          render(true)
        }
      }
    }, 250)
  }

  const dlg = el('dialog', 'palette'), title = el('h2', 'palette-title visually-hidden', 'Search Plaindesk')
  title.id = id + '-title'
  attr(dlg, {'aria-labelledby': title.id})
  const label = el('label', 'palette-label visually-hidden', 'Search pages, tasks, plans, chats and what was said in past sessions')
  const input = el('input', 'palette-input')
  input.type = 'text'; input.id = id + '-input'; label.htmlFor = input.id
  input.placeholder = 'Search chats, projects, sessions…'; input.autocomplete = 'off'; input.spellcheck = false
  const box = el('div', 'palette-list')
  box.id = id + '-list'
  attr(box, {role: 'listbox', 'aria-label': 'Results'})
  attr(input, {role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': box.id, 'aria-expanded': 'false'})
  const status = attr(el('p', 'palette-status'), {role: 'status', 'aria-live': 'polite'})
  const empty = el('p', 'palette-empty')
  empty.hidden = true
  const field = el('div', 'palette-field'), footer = el('div', 'palette-footer')
  const hint = el('p', 'palette-hint')
  for (const [key, action] of [['↑ ↓','Move'],['↵','Open'],['Esc','Close']]) hint.append(el('kbd','',key), action)
  field.append(glyph('search'), input)
  footer.append(hint, status)
  dlg.append(title, label, field, box, empty, footer)

  let shown = [], index = 0, done = false
  const finish = () => {
    if (done) return false
    done = true
    clearTimeout(timer)
    request?.abort()
    if (dlg.open) dlg.close()
    dlg.remove()
    return true
  }
  const dismiss = () => { if (finish() && back?.isConnected) back.focus?.() }
  const activate = i => { const s = shown[i]; if (s && finish()) s.it.run() }
  const select = (i, scroll) => {
    shown[index]?.opt.setAttribute('aria-selected', 'false')
    if (!shown.length) { index = 0; input.removeAttribute('aria-activedescendant'); return }
    index = i
    const {opt} = shown[i]
    opt.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', opt.id)
    if (scroll) opt.scrollIntoView?.({block: 'nearest'})
  }
  const render = (keepSelection = false) => {
    const selected = keepSelection && shown[index]?.it
    const q = input.value.trim().toLowerCase()
    box.replaceChildren()
    shown = []
    searchPast(q)
    const order = q ? [4, 0, 1, 3, 2, 5, 6] : [4, 0, 1, 3, 2, 5]
    for (const g of order) {
      let [name, items] = groups[g]
      if (!q && name === 'Chats') { name = 'Recent chats'; items = items.slice(0, 5) }
      const hits = items.filter(i => !q || i.text.includes(q) || i.lower?.includes(q))
      if (!hits.length) continue
      const group = el('div', 'palette-group'), head = el('div', 'palette-heading', name)
      head.id = `${id}-g${g}`
      attr(head, {role: 'presentation'})
      attr(group, {role: 'group', 'aria-labelledby': head.id})
      group.append(head)
      for (const it of hits) {
        const n = shown.length, opt = el('div', 'palette-option')
        opt.id = `${id}-o${n}`
        attr(opt, {role: 'option', 'aria-selected': 'false'})
        opt.append(glyph(it.icon || iconFor[g]), el('span', 'palette-name', it.label))
        const detail = q && it.lower && !it.text.includes(q) ? around(it, q) : it.detail
        if (detail) opt.append(el('span', 'palette-detail', detail))
        opt.addEventListener('mousedown', e => e.preventDefault())
        opt.addEventListener('mousemove', () => { if (n !== index) select(n, false) })
        opt.addEventListener('click', () => activate(n))
        group.append(opt)
        shown.push({it, opt})
      }
      box.append(group)
    }
    empty.textContent = searching ? 'Searching past sessions…' : 'No matches. Try a different name or phrase.'
    empty.hidden = shown.length > 0
    box.hidden = !shown.length
    input.setAttribute('aria-expanded', String(shown.length > 0))
    status.textContent = searching ? 'Searching sessions…' : partial ? 'Past messages unavailable' : !q ? '' : shown.length ? `${shown.length} result${shown.length === 1 ? '' : 's'}` : 'No matches'
    select(Math.max(0, shown.findIndex(row => row.it === selected)), true)
  }

  input.addEventListener('input', () => render())
  input.addEventListener('keydown', e => {
    if (e.isComposing) return
    const move = {ArrowDown: 1, ArrowUp: -1}[e.key], n = shown.length
    if (move) { e.preventDefault(); if (n) select((index + move + n) % n, true) }
    else if (e.key === 'Enter') { e.preventDefault(); activate(index) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss() }
  })
  dlg.addEventListener('cancel', e => { e.preventDefault(); dismiss() })
  dlg.addEventListener('close', dismiss)
  const outside = e => {
    if (e.target !== dlg) return false
    const r = dlg.getBoundingClientRect()
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
  }
  let downOut = false
  dlg.addEventListener('pointerdown', e => { downOut = outside(e) })
  dlg.addEventListener('click', e => { if (downOut && outside(e)) dismiss(); downOut = false })

  const close = attr(el('button', 'palette-close', '×'), {'aria-label': 'Close search', type: 'button'})
  close.onclick = dismiss
  field.append(close)
  document.body.append(dlg)
  render()
  if (typeof dlg.showModal === 'function') dlg.showModal()
  else dlg.setAttribute('open', '')
  input.focus()
}
