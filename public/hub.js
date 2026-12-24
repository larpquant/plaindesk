// Fill dedicated root on Overview. navigate takes route label, opens take id. Re-rendered on data refresh.
const HOUR = 36e5, DAY = 24 * HOUR, SHOW = 6, URGENT = 8
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
const list = v => Array.isArray(v) ? v : []
const clip = (v, n = 90) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
const when = v => Number(v?.updated || v?.created) || 0
const base = p => String(p || '').split('/').filter(Boolean).pop() || ''
const join = (...a) => a.filter(Boolean).join(' · ')
const ago = (t, now) => {
  if (!t) return ''
  const m = Math.max(0, Math.round((now - t) / 6e4))
  return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'
}

export function renderHub(root, {workspace, sessions, openTask, openPlan, openChat, openSession, navigate} = {}) {
  if (!root) return
  const ws = workspace || {}, now = Date.now()
  const fn = f => typeof f === 'function' ? f : null
  const ok = x => x && x.id != null
  const rec = (kind, item, label, meta, open) => ({
    kind, item, id: item.id, label: clip(label) || 'Untitled', meta,
    time: when(item), status: String(item.status || ''), open: fn(open)
  })

  const tasks = list(ws.tasks).filter(ok).map(t => rec('Task', t, t.title || t.prompt || t.id, join(base(t.project), t.agent), openTask))
  const plans = list(ws.plans).filter(ok).map(p => rec('Plan', p, p.goal || p.title || p.id, join(base(p.project), p.agent), openPlan))
  const pairs = new Set()
  const chats = list(ws.chats).filter(ok).sort((a, b) => when(b) - when(a))
    .filter(c => !c.pair || (!pairs.has(c.pair) && pairs.add(c.pair)))
    .map(c => {
      const m = list(c.messages), first = m.find(x => x?.role === 'user') || m[0]
      return rec('Chat', c, c.title || first?.content || 'Chat', join(base(c.project), c.agent), openChat)
    })
  const sess = list(sessions).filter(ok).map(s => rec('Session', s, base(s.project) || s.id, join(s.agent, s.model), openSession))

  const recent = [...tasks, ...plans, ...chats, ...sess].sort((a, b) => b.time - a.time).slice(0, SHOW)

  const stepTasks = new Set(list(ws.plans).flatMap(p => list(p?.steps).map(s => s?.taskId)).filter(x => x != null))
  const why = r => {
    const s = r.status, it = r.item, age = r.time ? now - r.time : 0, idle = 'Started or updated ' + ago(r.time, now)
    if (r.kind === 'Plan') {
      if (s === 'paused') return [0, 'Blocked: ' + (clip(it.error, 70) || 'needs your input')]
      if (s === 'failed') return [1, 'Failed: ' + (clip(it.error, 70) || 'plan stopped')]
      if (s === 'ready') return [2, 'Plan ready to start']
      if (['planning', 'working'].includes(s) && age > DAY) return [3, idle]
    } else {
      if (s === 'waiting') return [0, 'Waiting for your handoff']
      if (s === 'review') return [0, 'Changes ready for review']
      if (s === 'failed' && !stepTasks.has(r.id) && age < 7 * DAY) return [1, 'Failed: ' + (clip(it.output, 70) || 'task did not finish')]
      if (['running', 'queued'].includes(s) && age > 2 * HOUR) return [3, idle]
    }
    return null
  }
  const urgent = [...tasks, ...plans]
    .map(r => { const w = why(r); return w ? {...r, rank: w[0], reason: w[1]} : null })
    .filter(Boolean)
    .sort((a, b) => a.rank - b.rank || a.time - b.time)

  const section = (key, title, hint) => {
    const s = el('section', 'hub-section hub-' + key), h = el('h2', 'hub-title', title)
    h.id = 'hub-' + key + '-title'
    s.setAttribute('aria-labelledby', h.id)
    s.append(h)
    if (hint) s.append(el('p', 'hub-hint', hint))
    return s
  }
  const rows = items => {
    const ul = el('ul', 'hub-list')
    for (const r of items) {
      const li = el('li', 'hub-item'), b = el('button', 'hub-row')
      b.type = 'button'
      b.dataset.kind = r.kind.toLowerCase()
      if (r.status) b.dataset.status = r.status
      if (r.rank != null) b.dataset.rank = String(r.rank)
      b.append(el('span', 'hub-kind', r.kind), el('span', 'hub-label', r.label))
      if (r.reason) b.append(el('span', 'hub-reason', r.reason))
      const meta = join(r.reason ? '' : r.status, r.meta, ago(r.time, now))
      if (meta) b.append(el('span', 'hub-meta', meta))
      if (r.open) b.addEventListener('click', () => r.open(r.id))
      else b.disabled = true
      li.append(b)
      ul.append(li)
    }
    return ul
  }
  const empty = (text, links) => {
    const d = el('div', 'hub-empty')
    d.append(el('p', 'hub-empty-text', text))
    const nav = fn(navigate)
    if (nav) for (const [label, route] of links) {
      const b = el('button', 'hub-link', label)
      b.type = 'button'
      b.addEventListener('click', () => nav(route))
      d.append(b)
    }
    return d
  }

  const resume = section('resume', 'Continue where you left off', 'Your most recently updated work')
  resume.append(recent.length ? rows(recent) : empty('Nothing to resume yet.', [['Start a chat', 'Chat'], ['Create a task', 'Tasks']]))

  const attention = section('attention', 'Needs attention', 'Reviews, handoffs and work that needs a follow-up')
  if (urgent.length) {
    attention.append(rows(urgent.slice(0, URGENT)))
    if (urgent.length > URGENT) attention.append(el('p', 'hub-more', `+${urgent.length - URGENT} more`))
  } else {
    attention.append(empty('All clear. Nothing is blocked, failed or stalled.', [['Quick job', 'Tasks'], ['Start a project', 'Project mode']]))
  }

  const wrap = el('div', 'hub')
  wrap.append(attention, resume)
  root.replaceChildren(wrap)
}
