// Preview: the web page a chat made, next to the chat. It sits outside the part of the page that Chat redraws, so a
// game or a half-filled form in it is only started again when the page's files change.
import { format } from './format.js'
let open = null, timer

const isWeb = path => /\.html?$/i.test(path)
const isPage = path => isWeb(path) || /\.(svg|bmp|odt|ods|odp|docx|xlsx|pptx|txt|md|markdown|csv|pdf|png|jpe?g|gif|webp|avif|ico|diff|patch|json|xml|ya?ml|js|mjs|ts|tsx|jsx|css|py|sh|rb|go|rs|java|c|cpp|h|swift|sql|toml|php|kt|scala|lua|dart|vue|svelte|cs|pl|r|scss|ini|log)$/i.test(path)
// The saved pages of a chat, the newest first; "index.html" is what you most likely want to see.
export function pagesOf(chat) {
  const pages = new Set()
  for (const m of chat?.messages || []) {
    if (m.work?.status === 'done') for (const f of m.work.files) { pages.delete(f.path); if (f.status !== 'D' && isPage(f.path)) pages.add(f.path) }
    if (m.changes?.status === 'applied') for (const f of m.changes.files) { pages.delete(f.target); if (f.after !== null && isPage(f.target)) pages.add(f.target) }
  }
  const main = p => /(^|\/)index\.html?$/i.test(p)
  return [...pages].reverse().sort((a, b) => main(b) - main(a) || isWeb(b) - isWeb(a))
}
export const previewing = () => Boolean(open)

export function closePreview() {
  if (!open) return
  clearTimeout(timer)
  if (open.pdf) URL.revokeObjectURL(open.pdf)
  open.el.remove(); open = null
  document.body.classList.remove('previewing', 'preview-wide')
}
// Chat calls this each time it draws: another chat closes the preview, a new page joins its list.
export function followPreview(now) {
  if (!open) return
  if (!now || now.chat !== open.chat) return closePreview()
  const changed = open.revision !== now.revision
  open.revision = now.revision
  if (changed && !isWeb(open.page) && now.pages.includes(open.page)) display()
  if (JSON.stringify(now.pages) === JSON.stringify(open.pages)) return
  if (!now.pages.length) return closePreview()
  open.pages = now.pages
  open.tabs = open.tabs.filter(path => now.pages.includes(path))
  drawPages()
}
const address = () => open.url + open.page.split('/').map(encodeURIComponent).join('/')
export function csvTable(text, esc) {
  const rows = []
  let quoted = false, value = '', row = [], cells = 0
  const source = text.replace(/\r\n?/g, '\n')
  for (let index = 0; index <= source.length; index++) {
    const char = source[index]
    if (char === '"' && quoted && source[index + 1] === '"') { value += '"'; index++ }
    else if (char === '"' && (quoted || !value)) quoted = !quoted
    else if (!quoted && (char === ',' || char === '\n' || char === undefined)) {
      if (char === undefined && !row.length && !value) break
      if (++cells > 20000) return '<pre>' + esc(text) + '</pre>'
      row.push('<td>' + esc(value) + '</td>')
      value = ''
      if (char !== ',') { rows.push('<tr>' + row.join('') + '</tr>'); row = [] }
    } else value += char
  }
  return quoted ? '<pre>' + esc(text) + '</pre>' : '<table>' + rows.join('') + '</table>'
}

async function display() {
  clearTimeout(timer)
  const mine = open, { el, page, chat, esc } = mine
  drawTabs()
  const frame = el.querySelector('iframe'), browser = el.querySelector('#preview-browser')
  const view = document.createElement('article')
  view.className = 'file-result'
  el.querySelector('.file-result')?.remove()
  if (mine.pdf) { URL.revokeObjectURL(mine.pdf); mine.pdf = null }
  frame.hidden = browser.hidden = !isWeb(page)
  browser.removeAttribute('href')
  say('')
  if (isWeb(page)) { mine.url = null; return check() }
  frame.removeAttribute('src')
  el.append(view)
  view.textContent = 'Opening file…'
  try {
    const response = await fetch('/api/result?' + new URLSearchParams({ chat, file: page }), { headers: { 'X-Plaindesk': '1' } })
    if (!response.ok) throw Error()
    const version = response.headers.get('X-File-Version')
    const blob = await response.blob()
    if (version && view.isConnected) watch(view, version)
    if (!view.isConnected) return
    view.replaceChildren()
    if (blob.type === 'application/pdf') {
      const native = window.webkit?.messageHandlers?.previewPDF
      if (native) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = 'Open PDF'
        button.onclick = () => {
          const reader = new FileReader()
          button.disabled = true
          reader.onload = () => {
            if (view.isConnected) native.postMessage(reader.result.split(',')[1])
          }
          reader.onerror = () => { view.textContent = 'Could not read this PDF.' }
          reader.onloadend = () => { button.disabled = false }
          reader.readAsDataURL(blob)
        }
        view.append(button)
        return
      }
      const link = document.createElement('a')
      link.href = mine.pdf = URL.createObjectURL(blob)
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = 'Open PDF in browser'
      view.append(link)
    } else if (blob.type.startsWith('image/')) {
      const bitmap = await createImageBitmap(blob), canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      canvas.setAttribute('aria-label', page)
      canvas.getContext('2d').drawImage(bitmap, 0, 0)
      bitmap.close()
      view.append(canvas)
    } else {
      const text = await blob.text()
      if (/\.svg$/i.test(page)) {
        const svg = new DOMParser().parseFromString(safeDrawing(text), 'image/svg+xml').documentElement
        if (svg.localName !== 'svg') throw Error()
        view.append(document.importNode(svg, true))
      }
      else if (/\.(md|markdown)$/i.test(page)) view.innerHTML = format(text, esc)
      else if (/\.(csv|xlsx|ods)$/i.test(page)) view.innerHTML = csvTable(text, esc)
      else { const pre = document.createElement('pre'); pre.textContent = text; view.append(pre) }
    }
  } catch { view.textContent = 'Cannot preview this file. It may be missing, private, too large or unsupported.' }
}
function load() {
  const { el } = open
  el.querySelector('iframe').src = address()
  el.querySelector('#preview-browser').href = address()
}
function drawPages() {
  const { el, pages, esc } = open, pick = el.querySelector('select'), name = el.querySelector('.preview-name')
  if (!pages.includes(open.page)) { open.page = pages[0]; display() }
  pick.innerHTML = pages.map(p => `<option value="${esc(p)}" ${p === open.page ? 'selected' : ''}>${esc(p)}</option>`).join('')
  drawTabs()
  name.textContent = open.page
  pick.hidden = pages.length < 2; name.hidden = pages.length > 1
}
async function check() {
  const mine = open
  clearTimeout(timer)
  try {
    const res = await fetch('/api/preview?project=' + encodeURIComponent(mine.project), { headers: { 'X-Plaindesk': '1' } })
    if (!res.ok) throw Error()
    const { url, version } = await res.json()
    if (open !== mine || !isWeb(mine.page)) return
    // While an agent is still writing, wait until the files are quiet, so a half-written page is not shown.
    if (!mine.url || mine.url !== url || (version !== mine.version && version === mine.seen)) { mine.url = url; mine.version = version; load() }
    mine.seen = version
    say('')
  } catch { if (open === mine && isWeb(mine.page)) say('Preview is not answering. Trying again…') }
  if (open === mine && isWeb(mine.page)) timer = setTimeout(check, 1000)
}
const say = text => { const note = open.el.querySelector('[role=status]'); if (note.textContent !== text) note.textContent = text; note.hidden = !text }

export function showPreview({ chat, project, pages, revision, esc, onClose }) {
  closePreview()
  const el = document.createElement('div')
  el.id = 'preview-pane'
  el.setAttribute('role', 'region')
  el.setAttribute('aria-label', 'Preview')
  // The page runs at its own address (another port), so it cannot reach Plaindesk. The sandbox also keeps it from
  // moving the whole window to another page.
  el.innerHTML = `<div class="preview-top"><span class="preview-name"></span><select aria-label="Page"></select><span class="spacer"></span>
    <button type="button" class="tool" id="preview-wide" aria-pressed="false">Full width</button><button type="button" class="tool" id="preview-reload">Reload</button><a class="tool" id="preview-browser" target="_blank" rel="noopener noreferrer">Open in browser</a><button type="button" class="tool" id="preview-close">Close</button></div>
    <div class="preview-tabs" aria-label="Open files"></div>
    <p class="chat-hint" role="status" hidden></p>
    <iframe title="Preview of the page" sandbox="allow-scripts allow-same-origin allow-forms" referrerpolicy="no-referrer"></iframe>`
  document.querySelector('main').append(el)
  document.body.classList.add('previewing')
  open = { el, chat, project, pages, revision, tabs: [], page: pages[0], esc }
  drawPages()
  el.querySelector('select').onchange = e => { open.page = e.target.value; display() }
  el.querySelector('#preview-wide').onclick = e => { const on = document.body.classList.toggle('preview-wide'); e.target.setAttribute('aria-pressed', String(on)) }
  el.querySelector('#preview-reload').onclick = display
  el.querySelector('#preview-close').onclick = () => { closePreview(); onClose() }
  display()
}

// Rebuild only static geometry. Reject unknown attributes, URLs, entities, CSS and animation.
export function safeDrawing(source) {
  if (source.length > 524288 || /[&!]|<\?(?!xml )/i.test(source)) throw Error()
  const stack = []
  let result = '', count = 0
  const input = source.trim().replace(/^<\?xml [^<>]*\?>/, '').trim()
  for (const match of input.matchAll(/<[^<>]+>|[^<>]+/g)) {
    const tag = match[0]
    if (!tag.trim()) { result += tag; continue }
    const parsed = /^<(\/?)(svg|g|path|rect|circle|ellipse|polygon|polyline|line)(\s[^<>]*?)?(\/?)>$/.exec(tag)
    if (!parsed || ++count > 3000 || match.index !== result.length) throw Error()
    const [, closing, name, attrs = '', single] = parsed
    if (closing) {
      if (attrs || single || stack.pop() !== name) throw Error()
    } else {
      if (stack.length > 40 || (!stack.length && (name !== 'svg' || result))) throw Error()
      let rest = attrs
      while (rest.trim()) {
        const attr = /^\s+(xmlns|viewBox|width|height|x|y|rx|ry|x1|x2|y1|y2|cx|cy|r|d|points|fill|stroke|stroke-width|fill-rule|opacity|stroke-linecap|stroke-linejoin)\s*=\s*(["'])([^"']*)\2/.exec(rest)
        if (!attr) throw Error()
        if (attr[1] === 'xmlns' ? attr[3] !== 'http://www.w3.org/2000/svg' : !/^[\w\s#.,%+-]*$/.test(attr[3])) throw Error()
        rest = rest.slice(attr[0].length)
      }
      if (!single) stack.push(name)
    }
    result += tag
  }
  if (!count || stack.length || result !== input) throw Error()
  return result.replace(/^<svg(?=[\s/>])(?![^>]*\sxmlns\s*=)/, '<svg xmlns="http://www.w3.org/2000/svg"')
}

export function fileTabs(tabs, page) {
  return tabs.includes(page) ? tabs : [...tabs.slice(-5), page]
}
function drawTabs() {
  const bar = open.el.querySelector('.preview-tabs')
  open.tabs = fileTabs(open.tabs, open.page)
  bar.hidden = open.tabs.length < 2
  bar.replaceChildren()
  for (const path of open.tabs) {
    const tab = document.createElement('button')
    tab.textContent = path
    tab.title = path
    tab.setAttribute('aria-pressed', String(path === open.page))
    tab.onclick = () => {
      if (open.page === path) return
      open.page = path
      open.el.querySelector('select').value = path
      display()
    }
    bar.append(tab)
  }
}
function watch(view, version) {
  const { chat, page } = open
  timer = setTimeout(async () => {
    if (!view.isConnected) return
    try {
      const response = await fetch('/api/result?' + new URLSearchParams({ chat, file: page, info: '1' }), { headers: { 'X-Plaindesk': '1' } })
      if (!view.isConnected) return
      if (!response.ok || response.headers.get('X-File-Version') !== version) return display()
    } catch {}
    if (view.isConnected) watch(view, version)
  }, 2000)
}
