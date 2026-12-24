// Preview: the web page a chat made, next to the chat. It sits outside the part of the page that Chat redraws, so a
// game or a half-filled form in it is only started again when the page's files change.
let open = null, timer

const isPage = path => /\.html?$/i.test(path)
// The saved pages of a chat, the newest first; "index.html" is what you most likely want to see.
export function pagesOf(chat) {
  const pages = new Set()
  for (const m of chat?.messages || []) {
    if (m.work?.status === 'done') for (const f of m.work.files) { pages.delete(f.path); if (f.status !== 'D' && isPage(f.path)) pages.add(f.path) }
    if (m.changes?.status === 'applied') for (const f of m.changes.files) { pages.delete(f.target); if (f.after !== null && isPage(f.target)) pages.add(f.target) }
  }
  const main = p => /(^|\/)index\.html?$/i.test(p)
  return [...pages].reverse().sort((a, b) => main(b) - main(a))
}
export const previewing = () => Boolean(open)

export function closePreview() {
  if (!open) return
  clearTimeout(timer)
  open.el.remove(); open = null
  document.body.classList.remove('previewing')
}
// Chat calls this each time it draws: another chat closes the preview, a new page joins its list.
export function followPreview(now) {
  if (!open) return
  if (!now || now.chat !== open.chat) return closePreview()
  if (JSON.stringify(now.pages) === JSON.stringify(open.pages)) return
  open.pages = now.pages
  drawPages()
}
const address = () => open.url + open.page.split('/').map(encodeURIComponent).join('/')
function load() {
  const { el } = open
  el.querySelector('iframe').src = address()
  el.querySelector('#preview-browser').href = address()
}
function drawPages() {
  const { el, pages, esc } = open, pick = el.querySelector('select'), name = el.querySelector('.preview-name')
  if (!pages.includes(open.page)) { open.page = pages[0]; if (open.url) load() }
  pick.innerHTML = pages.map(p => `<option value="${esc(p)}" ${p === open.page ? 'selected' : ''}>${esc(p)}</option>`).join('')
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
    if (open !== mine) return
    // While an agent is still writing, wait until the files are quiet, so a half-written page is not shown.
    if (!mine.url || mine.url !== url || (version !== mine.version && version === mine.seen)) { mine.url = url; mine.version = version; load() }
    mine.seen = version
    say('')
  } catch { if (open === mine) say('Preview is not answering. Trying again…') }
  if (open === mine) timer = setTimeout(check, 1000)
}
const say = text => { const note = open.el.querySelector('[role=status]'); if (note.textContent !== text) note.textContent = text; note.hidden = !text }

export function showPreview({ chat, project, pages, esc, onClose }) {
  closePreview()
  const el = document.createElement('div')
  el.id = 'preview-pane'
  el.setAttribute('role', 'region')
  el.setAttribute('aria-label', 'Preview')
  // The page runs at its own address (another port), so it cannot reach Plaindesk. The sandbox also keeps it from
  // moving the whole window to another page.
  el.innerHTML = `<div class="preview-top"><span class="preview-name"></span><select aria-label="Page"></select><span class="spacer"></span>
    <button type="button" class="tool" id="preview-reload">Reload</button><a class="tool" id="preview-browser" target="_blank" rel="noopener noreferrer">Open in browser</a><button type="button" class="tool" id="preview-close">Close</button></div>
    <p class="chat-hint" role="status" hidden></p>
    <iframe title="Preview of the page" sandbox="allow-scripts allow-same-origin allow-forms" referrerpolicy="no-referrer"></iframe>`
  document.querySelector('main').append(el)
  document.body.classList.add('previewing')
  open = { el, chat, project, pages, page: pages[0], esc }
  drawPages()
  el.querySelector('select').onchange = e => { open.page = e.target.value; if (open.url) load() }
  el.querySelector('#preview-reload').onclick = () => { if (open.url) load() }
  el.querySelector('#preview-close').onclick = () => { closePreview(); onClose() }
  check()
}
