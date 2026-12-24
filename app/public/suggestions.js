// Autocomplete stays attached to the draft, including above the software keyboard.
const cache = new Map()
async function suggestions(folder, skills) {
  const url = '/api/' + (skills ? 'skills' : 'sources') + '?project=' + encodeURIComponent(folder)
  const hit = cache.get(url)
  if (hit && Date.now() - hit.at < 60000) return hit.items
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  const items = fetch(url, { headers: { 'X-Plaindesk': '1' }, signal: controller.signal })
    .then(async res => {
      if (!res.ok) throw Error('Could not load suggestions')
      const body = await res.json()
      return skills ? body.filter(s => typeof s?.name === 'string' && s.name)
        : body.files.filter(path => typeof path === 'string' && path)
    })
    .catch(() => { cache.delete(url); return [] })
    .finally(() => clearTimeout(timer))
  cache.set(url, { at: Date.now(), items })
  return items
}

export function bindSuggestions(text, folder, esc) {
  const box = text.closest('.composer')
  let generation = 0, menu, items = [], at = 0, pending = false
  const viewport = window.visualViewport
  function place() {
    if (!menu) return
    const anchor = box.getBoundingClientRect()
    const min = (viewport?.offsetTop || 0) + 8, max = min + (viewport?.height || innerHeight) - 16
    const left = (viewport?.offsetLeft || 0) + 8, right = left + (viewport?.width || innerWidth) - 16
    const above = anchor.top - min - 7, below = max - anchor.bottom - 7
    const up = above >= below
    menu.style.maxHeight = Math.max(64, Math.min(322, Math.max(above, below))) + 'px'
    menu.style.left = Math.max(left, Math.min(anchor.left, right - menu.offsetWidth)) + 'px'
    menu.style.top = Math.max(min, Math.min(max - menu.offsetHeight, up ? anchor.top - 7 - menu.offsetHeight : anchor.bottom + 7)) + 'px'
    menu.classList.toggle('above', up)
  }
  function close() {
    generation++
    pending = false
    if (!menu) return
    menu.remove()
    menu = null
    items = []
    for (const attr of ['aria-controls', 'aria-activedescendant', 'aria-autocomplete', 'aria-haspopup']) text.removeAttribute(attr)
    window.removeEventListener('resize', place)
    window.removeEventListener('scroll', place, true)
    viewport?.removeEventListener('resize', place)
    viewport?.removeEventListener('scroll', place)
  }
  function highlight(i) {
    at = i
    const prev = menu.querySelector('.on')
    prev?.classList.remove('on')
    prev?.setAttribute('aria-selected', 'false')
    const option = menu.children[at]
    option.classList.add('on')
    option.setAttribute('aria-selected', 'true')
    text.setAttribute('aria-activedescendant', option.id)
    option.scrollIntoView({ block: 'nearest' })
  }
  function choose(i) {
    const { start, end, token } = items[i]
    close()
    text.focus({ preventScroll: true })
    const space = text.value[end] === ' '
    text.setRangeText(token + (space ? '' : ' '), start, end, 'end')
    if (space) text.setSelectionRange(text.selectionEnd + 1, text.selectionEnd + 1)
    text.dispatchEvent(new Event('input', { bubbles: true }))
  }
  async function find() {
    const value = text.value, caret = text.selectionStart
    const slash = caret === value.length && /^\/([\w.:-]*)$/.exec(value)
    const mention = /(^|\s)@([^\s,;]*)$/.exec(value.slice(0, caret))
    if (!folder || text.selectionEnd !== caret || (!slash && !mention)) return close()
    if (menu && menu.getAttribute('aria-label') !== (slash ? 'Skills' : 'Files')) close()
    const ticket = ++generation
    pending = true
    const all = await suggestions(folder, Boolean(slash))
    if (ticket !== generation) return
    pending = false
    if (!text.isConnected || document.activeElement !== text || text.value !== value || text.selectionStart !== caret || text.selectionEnd !== caret) return close()
    const q = (slash ? slash[1] : mention[2]).toLowerCase()
    const base = path => path.split('/').pop().toLowerCase()
    items = slash ? all.filter(s => s.name.toLowerCase().includes(q))
      .sort((a,b) => b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)).slice(0, 40)
      .map(s => ({ label: '/' + s.name, note: [s.from, s.description].filter(Boolean).join(' · '), token: '/' + s.name, start: 0, end: caret }))
      : all.filter(f => f.toLowerCase().includes(q))
        .sort((a,b) => base(b).startsWith(q) - base(a).startsWith(q) || a.length - b.length).slice(0, 40)
        .map(f => ({ label: f.split('/').pop(), note: f.includes('/') ? f : 'Project root', token: '@' + f, start: caret - mention[2].length - 1, end: caret }))
    if (!items.length) return close()
    if (!menu) {
      menu = document.createElement('div')
      menu.className = 'model-menu skill-menu'
      menu.id = 'draft-suggestions'
      menu.setAttribute('role', 'listbox')
      menu.onmousedown = e => e.preventDefault()
      menu.onclick = e => {
        const row = e.target.closest('[data-skill]')
        if (row) choose(+row.dataset.skill)
      }
      box.append(menu)
      text.setAttribute('aria-autocomplete','list')
      text.setAttribute('aria-haspopup','listbox')
      text.setAttribute('aria-controls', menu.id)
      window.addEventListener('resize', place)
      window.addEventListener('scroll', place, true)
      viewport?.addEventListener('resize', place)
      viewport?.addEventListener('scroll', place)
    }
    menu.setAttribute('aria-label', slash ? 'Skills' : 'Files')
    menu.innerHTML = items.map((s,i) => `<button type="button" tabindex="-1" class="menu-row" id="suggestion-${i}" role="option" aria-selected="false" data-skill="${i}"><span><b>${esc(s.label)}</b><small>${esc(s.note)}</small></span></button>`).join('')
    place()
    highlight(0)
  }
  text.addEventListener('input', e => e.isComposing ? close() : find())
  text.addEventListener('blur', close)
  text.addEventListener('click', () => { if (menu || pending) find() })
  text.addEventListener('keydown', e => {
    if (e.isComposing || (!menu && !pending)) return
    if (e.key === 'Escape') close()
    else if (menu && ['ArrowDown','ArrowUp'].includes(e.key)) highlight((at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
    else if (menu && !e.shiftKey && ['Enter','Tab'].includes(e.key)) choose(at)
    else {
      if (['ArrowLeft','ArrowRight','Home','End','Enter','Tab'].includes(e.key)) close()
      return
    }
    e.preventDefault()
    e.stopPropagation()
  })
  return close
}

