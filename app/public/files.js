// Files: the folder of a chat, next to the chat. Look around, open a file, change it and save it. Like the preview, it
// sits outside the part of the page that Chat redraws, so what you type stays.
import { format } from './format.js'
import { highlight } from './highlight.js'
import { savedDrafts } from './drafts.js'
let open = null, timer
// Text you changed and have not saved yet, by folder and path. It is still there after you close the window.
const kept = savedDrafts('plaindesk:files')
const drafts = {
  get(k) { try { return JSON.parse(kept.get(k)) } catch { return undefined } },
  set: (k, draft) => kept.set(k, JSON.stringify(draft)), delete: k => kept.delete(k), rename: kept.rename
}
// A text box only knows one kind of line end. Files from Windows keep theirs.
const plain = text => text.replace(/\r\n?/g, '\n')
const key = (path = open.path) => open.project + '\n' + path
export const browsing = () => Boolean(open)

export function closeFiles() {
  if (!open) return
  clearTimeout(timer)
  open.el.remove(); open = null
  document.body.classList.remove('previewing', 'preview-wide')
}
export function followFiles(project) { if (open && open.project !== project) closeFiles() }

async function ask(body) {
  const mine = open
  try {
    const res = await fetch('/api/files', { method: 'POST', headers: { 'X-Plaindesk': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ project: open.project, ...body }), signal: AbortSignal.timeout(20000) })
    const out = await res.json()
    if (open !== mine) return null
    if (!res.ok) { say(out.error || 'That did not work.'); return { failed: true, conflict: out.conflict } }
    if (body.op !== 'read') { open.undo = out.undo; const b = $('#files-undo'); b.hidden = !out.undo; b.title = out.undo ? 'Undo ' + out.undo : '' }
    return out
  } catch { if (open === mine) say('Plaindesk is not answering. Try again.'); return { failed: true } }
}
const $ = s => open.el.querySelector(s)
const say = (text = '', buttons = []) => {
  const note = $('[role=status]')
  note.textContent = text; note.hidden = !text
  for (const [label, run] of buttons) { const b = document.createElement('button'); b.type = 'button'; b.className = 'link-button'; b.textContent = label; b.onclick = run; note.append(' ', b) }
}
const parent = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
const size = n => n < 1000 ? n + ' bytes' : n < 1e6 ? Math.round(n / 100) / 10 + ' KB' : Math.round(n / 1e5) / 10 + ' MB'

function crumbs(path, isFile) {
  const parts = path ? path.split('/') : [], bar = $('.files-crumbs')
  bar.replaceChildren()
  const add = (label, to, last) => { const b = document.createElement(last ? 'b' : 'button'); b.textContent = label; if (!last) { b.type = 'button'; b.onclick = () => folder(to) } if (bar.childNodes.length) bar.append(' / '); bar.append(b) }
  add(open.project.split('/').filter(Boolean).pop() || 'Folder', '', !parts.length)
  parts.forEach((p, i) => add(p, parts.slice(0, i + 1).join('/'), i === parts.length - 1))
  $('#files-new').hidden = $('#files-folder').hidden = isFile
}
async function folder(path = '') {
  clearTimeout(timer)
  const out = await ask({ op: 'list', folder: path })
  if (!out || out.failed) return
  open.folder = out.folder; open.path = null
  say(); crumbs(out.folder, false)
  const body = $('.files-body'), list = document.createElement('ul')
  list.className = 'files-list'
  for (const e of out.entries) {
    const li = document.createElement('li'), row = document.createElement('button'), full = (out.folder ? out.folder + '/' : '') + e.name
    row.type = 'button'
    row.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="${e.folder ? 'M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' : 'M6 3h8l4 4v14H6zM14 3v4h4'}"/></svg><span></span><small></small>`
    row.children[1].textContent = e.name
    row.children[2].textContent = e.folder ? '' : drafts.get(key(full)) ? 'Not saved' : size(e.size)
    row.onclick = () => e.folder ? folder(full) : file(full)
    const name = document.createElement('button')
    name.type = 'button'; name.className = 'files-rename'; name.textContent = 'Rename'; name.setAttribute('aria-label', 'Rename ' + e.name)
    name.onclick = () => question('New name', full, async to => { const out2 = await ask({ op: 'move', from: full, to }); if (out2 && !out2.failed) { drafts.rename(key(full), key(out2.path)); folder(parent(out2.path)) } })
    li.append(row, name); list.append(li)
  }
  body.replaceChildren(list)
  if (!out.entries.length) { const p = document.createElement('p'); p.className = 'chat-hint'; p.textContent = 'This folder is empty.'; body.replaceChildren(p) }
  if (out.more) { const p = document.createElement('p'); p.className = 'chat-hint'; p.textContent = 'And ' + out.more + ' more.'; body.append(p) }
}
// A name typed in the panel itself: some windows have no question boxes of their own.
function question(label, value, done) {
  const form = $('.files-question'), input = form.querySelector('input')
  form.hidden = false
  form.querySelector('span').textContent = label
  input.value = value; input.focus()
  const from = value.lastIndexOf('/') + 1, dot = value.lastIndexOf('.')
  input.setSelectionRange(from, dot > from ? dot : value.length)
  form.onsubmit = async e => { e.preventDefault(); if (!input.value.trim()) return; form.hidden = true; await done(input.value.trim()) }
  input.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); form.hidden = true } }
}
async function file(path) {
  clearTimeout(timer)
  const out = await ask({ op: 'read', path })
  if (!out || out.failed) return
  open.path = out.path
  say(); crumbs(out.path, true)
  const body = $('.files-body')
  if (out.kind === 'other') { const p = document.createElement('p'); p.className = 'chat-hint'; p.textContent = out.note; return body.replaceChildren(p) }
  if (out.kind === 'picture') {
    const bytes = Uint8Array.from(atob(out.data), c => c.charCodeAt(0)), canvas = document.createElement('canvas')
    canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', out.path)
    body.replaceChildren(canvas)
    try { const map = await createImageBitmap(new Blob([bytes], { type: out.type })); canvas.width = map.width; canvas.height = map.height; canvas.getContext('2d').drawImage(map, 0, 0); map.close() } catch { say('This picture cannot be shown.') }
    return
  }
  if (out.kind === 'document') { const pre = document.createElement('pre'); pre.textContent = out.text; body.replaceChildren(pre); return say('The text of this document. Open it in its own app to change it.') }
  const draft = drafts.get(key())
  editor(out, draft)
  if (draft && draft.version !== out.version) conflict()
}
function editor(now, draft) {
  const body = $('.files-body'), box = document.createElement('textarea'), foot = document.createElement('div'), mine = open.path, pretty = /\.(md|markdown)$/i.test(mine), view = document.createElement('article')
  const windows = /\r\n/.test(now.text), whole = () => windows ? box.value.replace(/\n/g, '\r\n') : box.value
  box.value = plain(draft?.text ?? now.text)
  box.spellcheck = pretty || /\.txt$/i.test(mine)
  box.setAttribute('aria-label', 'Text of ' + mine); box.maxLength = 131072
  let base = plain(now.text), version = draft?.version ?? now.version
  foot.className = 'files-foot'
  foot.innerHTML = '<small></small><span class="spacer"></span><button type="button" class="tool">Preview</button><button type="button" class="tool">Discard changes</button><button type="button" class="primary">Save</button>'
  const [note, , show, drop, save] = foot.children
  view.className = 'chat-content files-view'; view.hidden = true
  const mark = () => {
    const changed = box.value !== base
    if (changed) drafts.set(key(mine), { text: whole(), version }); else drafts.delete(key(mine))
    save.disabled = drop.hidden = !changed
    drop.hidden = !changed
    note.textContent = changed ? 'Not saved' : 'Saved'
  }
  box.oninput = mark
  show.onclick = () => {
    view.hidden = !view.hidden; box.hidden = !view.hidden
    show.textContent = view.hidden ? 'Preview' : 'Edit'
    // Your own file is shown as text and code only: nothing in it runs.
    if (!view.hidden) view.innerHTML = pretty ? format(box.value, open.esc) : `<pre class="chat-code"><code>${highlight(box.value, mine.split('.').pop(), open.esc)}</code></pre>`
  }
  drop.onclick = () => { drafts.delete(key(mine)); file(mine) }
  save.onclick = async () => {
    if (save.disabled) return
    const text = whole(), written = box.value
    save.disabled = true
    const out = await ask({ op: 'save', path: mine, text, version })
    if (!out || !box.isConnected) return
    if (out.failed) { save.disabled = false; if (out.conflict) conflict(); return }
    base = written; version = out.version; mark(); say()
  }
  box.onkeydown = e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save.click() }
  }
  body.replaceChildren(box, view, foot)
  mark()
  // While you have changed nothing, the file follows what an assistant writes into it.
  const follow = async () => {
    if (!box.isConnected) return
    if (!document.hidden && box.value === base) {
      const out = await ask({ op: 'read', path: mine })
      if (!box.isConnected) return
      if (out?.failed) return
      if (out?.version !== version && box.value === base) { const { scrollTop, selectionStart } = box; base = plain(out.text); version = out.version; box.value = base; box.scrollTop = scrollTop; box.setSelectionRange(selectionStart, selectionStart); mark() }
    }
    timer = setTimeout(follow, 3000)
  }
  timer = setTimeout(follow, 3000)
}
function conflict() {
  const path = open.path
  say('This file changed since you opened it. Your text is kept here.', [
    ['Show the new file', () => { drafts.delete(key(path)); file(path) }],
    ['Replace it with my text', async () => { const now = await ask({ op: 'read', path }), d = drafts.get(key(path)); if (!now || now.failed || !d) return; const out = await ask({ op: 'save', path, text: d.text, version: now.version }); if (out && !out.failed) { drafts.delete(key(path)); file(path) } }]
  ])
}
export function showFiles({ project, esc, onClose }) {
  closeFiles()
  const el = document.createElement('div')
  el.id = 'files-pane'; el.className = 'side-pane'
  el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'Files')
  el.innerHTML = `<div class="preview-top"><nav class="files-crumbs" aria-label="Folder"></nav><span class="spacer"></span>
    <button type="button" class="tool" id="files-undo" hidden>Undo</button><button type="button" class="tool" id="files-new">New file</button><button type="button" class="tool" id="files-folder">New folder</button><button type="button" class="tool" id="files-close">Close</button></div>
    <form class="files-question" hidden><label><span></span><input type="text" maxlength="400" autocomplete="off" spellcheck="false"></label><button class="primary">OK</button></form>
    <p class="chat-hint" role="status" hidden></p><div class="files-body"></div>`
  document.querySelector('main').append(el)
  document.body.classList.add('previewing')
  open = { el, project, esc, folder: '', path: null }
  const make = isFolder => question(isFolder ? 'Name of the new folder' : 'Name of the new file, such as notes.md', '', async name => {
    const out = await ask({ op: 'create', path: (open.folder ? open.folder + '/' : '') + name, ...(isFolder ? { folder: true } : {}) })
    if (out && !out.failed) isFolder ? folder(out.path) : file(out.path)
  })
  $('#files-new').onclick = () => make(false)
  $('#files-folder').onclick = () => make(true)
  $('#files-undo').onclick = async () => { const out = await ask({ op: 'undo' }); if (!out) return; if (!out.failed) { await folder(open.path ? parent(open.path) : open.folder); if (open) say('Undone: ' + out.undone + '.') } else ask({ op: 'list' }) }
  $('#files-close').onclick = () => { closeFiles(); onClose() }
  el.onkeydown = e => { if (e.key === 'Escape' && e.target.tagName !== 'TEXTAREA') { closeFiles(); onClose() } }
  folder('')
}
