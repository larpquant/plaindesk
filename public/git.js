// Git page: what is not committed yet in a folder, each file's changes, and a commit of the files you tick.
// It never pushes: putting code on GitHub stays a step you take yourself.
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const kinds = {'??':'new','A':'new','M':'changed','D':'deleted','R':'renamed','U':'conflict'}
const kind = code => kinds[code] || kinds[code.trim()[0]] || kinds[code[1]] || code.trim()
let folder = '', status = null, open = '', diff = '', ticked = new Set(), message = '', note = '', busy = false

async function post(body){
  const res = await fetch('/api/workspace', {method:'POST', headers:{'X-Plaindesk':'1','Content-Type':'application/json'}, body:JSON.stringify(body)})
  const out = await res.json().catch(() => ({}))
  if(!res.ok) throw Error(out.error || 'Something went wrong.')
  return out
}
async function folders(){
  const res = await fetch('/api/workspace', {headers:{'X-Plaindesk':'1'}})
  const body = await res.json()
  return {list: body.projects || [], labels: body.folderLabels || {}}
}

// The page refreshes on a timer; the Git page is drawn again only when you act, so typing is never interrupted.
export async function renderGit(root, force = false){
  if(busy || (!force && status && root.querySelector('.git-page'))) return
  busy = true
  try{
    const {list, labels} = await folders()
    if(!list.includes(folder)) { folder = list[0] || ''; status = null }
    if(folder && !status) { status = await post({type:'gitStatus', project:folder}); ticked = new Set([...ticked].filter(p => status.files?.some(f => f.path === p))) }
    draw(root, list, labels)
  }catch(err){ note = err.message; draw(root, [], {}) }
  finally{ busy = false }
}

function draw(root, list, labels){
  const files = status?.files || []
  root.innerHTML = `<section class="git-page">
    <div class="row"><span>Folder</span>
      <select id="git-folder" aria-label="Folder">${list.map(p => `<option value="${esc(p)}" ${p===folder?'selected':''}>${esc(labels[p] || p.split('/').pop() || p)}</option>`).join('')}</select>
      <span class="spacer"></span><button id="git-refresh">Refresh</button></div>
    ${!status ? '' : !status.repo ? '<p>This folder is not a git repository, so there is nothing to commit.</p>' : `
      <p class="git-info">Branch <b>${esc(status.branch)}</b>${status.last ? ` · last commit ${esc(status.last)}` : ' · no commits yet'}${status.prefix ? ` · folder ${esc(status.prefix)} inside ${esc(status.root.split('/').pop())}` : ''}</p>
      ${files.length ? `<div class="git-files">
        <label class="git-all"><input type="checkbox" id="git-all" ${files.every(f => ticked.has(f.path)) ? 'checked' : ''}> ${files.length} file${files.length===1?'':'s'} not committed</label>
        ${files.map(f => `<div class="git-file ${open===f.path?'open':''}"><label><input type="checkbox" data-tick="${esc(f.path)}" ${ticked.has(f.path)?'checked':''}><span class="git-kind">${esc(kind(f.code))}</span></label><button type="button" data-open="${esc(f.path)}">${esc(f.path)}</button></div>
          ${open===f.path ? `<div class="git-diff">${diff ? unified(diff) : '<p class="chat-hint">No text changes to show (a binary file, or only the file mode changed).</p>'}</div>` : ''}`).join('')}
      </div>
      <div class="git-commit">
        <textarea id="git-message" rows="3" placeholder="What changed and why" aria-label="Commit message">${esc(message)}</textarea>
        <div class="row"><small>Commits only the ticked files, after a secret scan. Nothing is pushed to GitHub.</small><span class="spacer"></span><button class="primary" id="git-commit" ${ticked.size && message.trim() ? '' : 'disabled'}>Commit ${ticked.size || ''} file${ticked.size===1?'':'s'}</button></div>
      </div>` : '<p>Everything is committed.</p>'}`}
    <p class="git-note" role="status">${esc(note)}</p>
  </section>`
  const $ = s => root.querySelector(s)
  $('#git-folder') && ($('#git-folder').onchange = e => { folder = e.target.value; status = null; open = ''; ticked.clear(); note = ''; renderGit(root, true) })
  $('#git-refresh').onclick = () => { status = null; note = ''; renderGit(root, true) }
  root.querySelectorAll('[data-tick]').forEach(b => b.onchange = () => { b.checked ? ticked.add(b.dataset.tick) : ticked.delete(b.dataset.tick); draw(root, list, labels) })
  $('#git-all') && ($('#git-all').onchange = e => { files.forEach(f => e.target.checked ? ticked.add(f.path) : ticked.delete(f.path)); draw(root, list, labels) })
  root.querySelectorAll('[data-open]').forEach(b => b.onclick = async () => {
    const path = b.dataset.open
    if(open === path){ open = ''; return draw(root, list, labels) }
    try{ diff = (await post({type:'gitDiff', project:folder, path})).diff; open = path }catch(err){ note = err.message }
    draw(root, list, labels)
  })
  const text = $('#git-message')
  if(text) text.oninput = e => { message = e.target.value; const b = $('#git-commit'); b.disabled = !(ticked.size && message.trim()) }
  const commit = $('#git-commit')
  if(commit) commit.onclick = async () => {
    commit.disabled = true; note = 'Checking for secrets and committing…'; $('.git-note').textContent = note
    try{
      const r = await post({type:'gitCommit', project:folder, paths:[...ticked], message})
      note = `Committed ${r.files} file${r.files===1?'':'s'} as ${r.commit}. Not pushed.`
      status = r.status; ticked.clear(); message = ''; open = ''
    }catch(err){ note = err.message }
    draw(root, list, labels)
  }
}

function unified(text){
  return `<pre class="unified">${String(text).split('\n').map(l => `<span class="${l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') || l.startsWith('index ') ? 'h' : l.startsWith('@@') ? 'at' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : ''}">${esc(l)}</span>`).join('\n')}</pre>`
}
