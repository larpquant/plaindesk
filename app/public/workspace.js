import {renderDiff} from './diff.js'
import {chat} from './chat.js'
import {projects, prefillProject, checks, checkOptions, teamBoard, bindHelpers} from './projects.js'
import {anyReady, bestAssistant, setupHtml, bindSetup, copyText} from './setup.js'
import {savedDrafts} from './drafts.js'
import {closePreview} from './preview.js'
import { closeFiles } from './files.js'
import {choiceHtml, bindChoice, choiceValues, choiceButton} from './job-choice.js'
const root = document.querySelector('#workspace')
const connection = document.createElement('div')
connection.id = 'connection'
connection.hidden = true
root.before(connection)
const retry = () => {
  const button = connection.querySelector('button')
  button.disabled = true
  button.textContent = 'Retrying…'
  sync().finally(() => { if (button.isConnected) { button.disabled = false; button.textContent = 'Try again' } })
}
function showConnection(loading = false){
  connection.hidden = false
  connection.classList.toggle('initial', !state)
  if(loading){
    connection.innerHTML='<div class="opening" role="status">Opening workspace…</div>'
    return
  }
  if(connection.querySelector('button'))return
  const description = state ? 'Connection lost. Showing your last update.' : 'Can’t reach Plaindesk. Check that the app is running.'
  connection.innerHTML=`<span role="status">${description}</span><button type="button">Try again</button>`
  connection.querySelector('button').onclick=retry
}
function clearConnection(){
  connection.hidden=true
  connection.classList.remove('initial')
  connection.replaceChildren()
}
const find = s => root.querySelector(s)
const drafts = new Map()
// What you typed on Quick job and Rules & notes, per folder, kept over a reload.
const kept = savedDrafts('workspace-drafts')
const KEPT = ['prompt','text','previous','rulesText','rulesPrevious']
const recall = folder => { try { const v=JSON.parse(kept.get(folder)); return Object.fromEntries(KEPT.filter(k=>typeof v?.[k]==='string').map(k=>[k,v[k]])) } catch { return {} } }
function remember(folder=project){
  const d=drafts.get(folder)
  if(!d)return
  const v=Object.fromEntries(KEPT.filter(k=>typeof d[k]==='string').map(k=>[k,d[k]]))
  kept.set(folder, v.prompt||v.text!==undefined||v.rulesText!==undefined?JSON.stringify(v):'')
}
let page, project, state, ui, timer, revision=0, pending=false
const memory = () => state.memory[project] || ''
const rules = () => state.rules?.[project] || ''
const draft = () => drafts.get(project)
// The unsent task, notes and rules of one folder.
function draftFor(folder){
  if(!drafts.has(folder))drafts.set(folder,{prompt:'',text:null,rulesText:null,...recall(folder),agent:bestAssistant(state)||'freebuff',include:false,workers:[],write:false})
  return drafts.get(folder)
}
const active = t => ['running','queued','waiting','review'].includes(t.status)
const names = {codex:'Codex',claude:'Claude Code',ollama:'Ollama',gemini:'Gemini',freebuff:'Freebuff',terminal:'Terminal'}
const available = id => id === 'freebuff' || state.providers?.[id] === true
const options = (selected, worker=false) => Object.entries(names).filter(([id])=>id!=='terminal').map(([id,name])=>`<option value="${id}" ${id===selected?'selected':''} ${!available(id)||(worker&&id==='freebuff')?'disabled':''}>${name}${available(id)?'':' · unavailable'}</option>`).join('')

let requestedTask
export function selectTask(id) { requestedTask=id }

export function workspace(next, helpers) {
  ui=helpers
  clearTimeout(timer)
  page=next
  if(page!=='Tasks')requestedTask=null
  if(page!=='Chat'){closePreview();closeFiles()}
  root.hidden=!['Tasks','Memory','Chat','Project mode'].includes(page)
  delete root.dataset.key
  clearConnection()
  if(root.hidden) return false
  if(state) draw()
  else showConnection(true)
  sync()
  return true
}
async function sync(action, isHere = () => true){
  if(pending){
    if(action)message('Finishing your last request. Please try again in a moment.', true)
    return false
  }
  const current=++revision, actionPage=page
  if(action)pending=true
  clearTimeout(timer)
  try {
    const res=await fetch('/api/workspace',{
      method:action?'POST':'GET',
      headers:{'X-Plaindesk':'1','Content-Type':'application/json'},
      body:action?JSON.stringify(action):undefined,
      signal:AbortSignal.timeout(action?.type==='pickFolder'?300000:30000)
    })
    const body=await res.json()
    if(current!==revision)return
    if(!res.ok)throw Error(body.error||'Cannot open workspace')
    clearConnection()
    const changed=JSON.stringify([state?.providers,state?.models,state?.cloud])!==JSON.stringify([body.providers,body.models,body.cloud])
    if(action?.type==='pickFolder' && body.picked)project=body.picked
    state=body
    ui.onState?.(body)
    const target=requestedTask && state.tasks.find(t=>t.id===requestedTask)
    if(target)project=target.project
    if(!state.projects.includes(project))project=state.projects[0]
    if(action?.type==='save'){
      const d=drafts.get(action.project)
      d.previous=action.text
      if(d.text===action.text)d.text=null
    }
    if(action?.type==='rules'){
      const d=drafts.get(action.project)
      d.rulesPrevious=action.text
      if(d.rulesText===action.text)d.rulesText=null
    }
    if(action?.type==='run' && drafts.get(action.project)?.prompt===action.prompt)drafts.get(action.project).prompt=''
    if(action?.project)remember(action.project)
    // You went to another page meanwhile: what was sent is still done.
    if(root.hidden)return true
    if(requestedTask || action || changed || !find('#project')){root.classList.remove('error');draw()}
    else update()
    if(requestedTask){
      requestedTask=null
      if(target)openTask(target.id)
      else message('Task no longer available.',true)
    }
    if(page===actionPage && action?.type==='save')message('Project notes saved on this device.')
    if(page===actionPage && action?.type==='rules')message(action.text.trim()?'Rules saved. Every AI reads them before its next job in this folder.':'Rules removed.')
    if(page===actionPage && action?.type==='undo')message('File changes undone.')
    if(action?.type==='run' && page===actionPage && page==='Tasks'){
      if(action.agent==='freebuff'){const task=state.tasks.find(t=>t.agent==='freebuff' && t.project===action.project && t.status==='waiting');if(task)openTask(task.id)}
      else {
        message('Started. ')
        const link=document.createElement('button')
        link.textContent='See how it goes ↓'
        link.onclick=()=>find('#results').scrollIntoView({block:'start'})
        find('#notice').append(link)
      }
    }
    return true
  }catch(e){
    if(current===revision && !root.hidden && page===actionPage && isHere()){
      if(!action)showConnection()
      else if(e.name==='TimeoutError')message('The request timed out. Check its status before trying again.',true)
      else message(e instanceof TypeError?'Could not confirm your request. Check the connection and its status before trying again.':e.message,true)
    }
    return false
  }finally{
    if(action)pending=false
    if(current===revision&&!root.hidden)timer=setTimeout(()=>sync(),state?.tasks.some(t=>['running','queued'].includes(t.status))||state?.chats?.some(c=>c.status==='running')||state?.plans?.some(p=>p.status==='planning')?800:6000)
  }
}
function message(text,error=false){
  const el=find('#notice')
  if(!el)return
  el.textContent=text
  el.classList.toggle('error',error)
}
const paths = value => (value||'').split(',').map(s=>s.trim()).filter(Boolean)
function setTargets(d,targets){
  d.target=targets.join(', ')
  find('#target').value=d.target
}
async function chooseFiles(d){
  const {show,esc}=ui
  const selected=new Set(paths(d.target))
  show('Choose source files',`<div id="picker"><p>Choose up to four text or source files, up to 128 KB each. You can also type the path of a new file.</p>
    <input type="search" placeholder="Search by path" aria-label="Search by path" autofocus>
    <div id="matches">Reading project paths…</div>
    <small role="status"></small>
    <div class="row"><button id="clear-files">Clear selection</button><button class="primary" id="use-files">Use selection</button></div></div>`)
  const picker=document.querySelector('#picker')
  const search=picker.querySelector('input'), list=picker.querySelector('#matches')
  const use=picker.querySelector('#use-files')
  use.disabled=true
  try{
    const res=await fetch('/api/sources?project='+encodeURIComponent(project),{headers:{'X-Plaindesk':'1'}})
    if(!res.ok)throw Error('Unable to load project files.')
    const {files,truncated}=await res.json()
    const all=[...new Set([...selected,...files])]
    function refresh(){
      for(const input of list.querySelectorAll('input')){
        input.checked=selected.has(input.value)
        input.disabled=!input.checked&&selected.size>=4
      }
      picker.querySelector('small').textContent=selected.size+' of 4 selected'+(truncated?' · Partial listing. Enter other paths manually.':'')
      use.disabled=selected.size>4
    }
    search.oninput=()=>{
      list.innerHTML=all.filter(f=>f.toLowerCase().includes(search.value.toLowerCase())).map(f=>`<label><input type="checkbox" value="${esc(f)}">${esc(f)}</label>`).join('')||'<p>No matching paths. You can enter new paths manually.</p>'
      refresh()
    }
    list.onchange=({target})=>{if(target.checked)selected.add(target.value);else selected.delete(target.value);refresh()}
    picker.querySelector('#clear-files').onclick=()=>{selected.clear();refresh()}
    use.onclick=()=>{
      picker.closest('dialog').close()
      if(d===draft()&&page==='Tasks')setTargets(d,[...selected])
    }
    search.oninput()
  }catch(error){list.textContent=error.message}
}
function repositoryReport(report){
  const {esc}=ui
  const {matches,count,truncated}=report
  return `<div class="repo-report">
    <div class="row"><b>Repository context</b><small>${count} files scanned${truncated?' · Partial scan':''} · ${matches.length} selected</small></div>
    ${matches.length?matches.map(m=>`<details>
      <summary>${esc(m.path)}:${m.line}<small>${esc(m.reason)}</small></summary>
      ${m.imports.length?`<p>Imports ${esc(m.imports.join(', '))}</p>`:''}
      <pre>${esc(m.text)}</pre></details>`).join(''):'<p>No matching excerpts. Try a filename or function name.</p>'}
  </div>`
}
async function previewRepository(d){
  if(!d.prompt.trim()&&!(d.write&&paths(d.target).length))return message('Describe a task or select a target file first.',true)
  const body={type:'previewRepository',project,prompt:d.prompt,targets:d.write?paths(d.target):[]}
  ui.show('Search preview','<div id="repo-preview" role="status">Searching local sources…</div>')
  const panel=document.querySelector('#repo-preview')
  try {
    const res=await fetch('/api/workspace',{method:'POST',headers:{'X-Plaindesk':'1','Content-Type':'application/json'},body:JSON.stringify(body)})
    const report=await res.json()
    if(!res.ok)throw Error(report.error||'Search unavailable')
    panel.innerHTML=repositoryReport(report)+'<p>Preview only. Plaindesk searches again when the task starts. Only your selected edit targets can be changed.</p>'
  }catch(err){panel.textContent=err.message}
}
function pageHelpers(){
  return {pickTask:selectTask,esc:ui.esc,sync,latest:()=>state,openTask,renderLogs,startProject(values){if(prefillProject(values)!==false)location.hash='project-mode'}}
}
function draw(){
  const {esc}=ui
  if(page==='Chat')return chat(root,state,pageHelpers())
  if(page==='Project mode')return projects(root,state,pageHelpers())
  const d=draftFor(project)
  // An AI can appear after the page was opened: use it instead of the copy-and-paste one.
  if(d.agent==='freebuff'&&!d.paste)d.agent=bestAssistant(state)||'freebuff'
  const setup=page==='Tasks'&&!anyReady(state)&&!d.paste
  const folder=`<label>Folder<select id="project" title="${esc(project)}">${state.projects.map(p=>`<option value="${esc(p)}" title="${esc(p)}" ${p===project?'selected':''}>${esc(state.folderLabels?.[p]||p.split('/').pop()||p)}</option>`).join('')}</select></label>${state.canPickFolder?'<button type="button" class="secondary" id="add-folder">Add a folder</button>':''}`
  root.innerHTML=page==='Tasks'?`<div role="status" id="notice"></div>
  ${setup?`<section class="composer"><h2>First, add an AI</h2><p>It does the job for you. You only do this once.</p>${setupHtml(state,esc)}<div class="project-fields" hidden>${folder}</div><p class="aside-link"><button type="button" id="use-freebuff">Use Freebuff by copy and paste instead</button></p></section>`
  :`<section class="composer">
    <label class="big-box"><span>What do you need done?</span><textarea aria-label="Task instructions" id="prompt" maxlength="8000" placeholder="Describe a single task, like “Review the latest changes in this folder”…"></textarea></label>
    <div class="project-fields job-config">${folder}${choiceButton(state,d.agent,d.cloudChoices?.[d.agent],d.model||state.model,esc,'task')}</div>
    <div class="row send"><p id="privacy"></p><button class="primary" id="submit">Start</button></div>
    <details class="more-box" id="task-options" ${d.moreOpen?'open':''}><summary>More options</summary>
      <div class="project-fields"><label>AI<select id="assignee">${options(d.agent)}</select></label>
        ${choiceHtml(state,d.agent,(d.cloudChoices ||= {})[d.agent],esc,'task')}
        <label id="local-model-row">Ollama model<select id="local-model">${(state.models||[]).map(m=>`<option ${m===(d.model||state.model)?'selected':''}>${esc(m)}</option>`).join('')}</select></label></div><small id="model"></small>
      <div class="permissions">
        <label class="check"><input type="checkbox" id="write"><span id="permission"></span></label>
        <label class="check" title="Claude and Codex can send public search terms online"><input type="checkbox" id="task-web">Let it look things up online</label>
        <label class="check"><input type="checkbox" id="include">Use my notes about this folder</label>
        <span class="badge" id="mode"></span>
      </div>
      <details id="notes"><summary>Read saved notes</summary><pre id="preview"></pre></details>
      <div id="edit-options"><div class="row"><b>Files it may change</b><button type="button" id="pick">Browse files</button></div><input aria-label="Files it may change" id="target" placeholder="index.html, style.css"><small>Up to 4 text files, 128 KB each. New files are fine. Local models only fit small files.</small><div class="checks"><label>If the check fails, try again (0–2)<input id="retries" type="number" min="0" max="2" value="1"></label><label>After you say yes<select id="check">${checkOptions(d.check||'node-check')}</select></label></div></div>
      <div id="repo-options">
        <div class="row"><label class="check"><input id="search-repo" type="checkbox">Find the files that matter</label><button type="button" id="repo-preview-button">Show which</button></div>
        <small>Looks through this folder on your computer and shares the matching parts with the AI.</small>
      </div>
      <div class="row extras"><button id="attach" type="button">Add text from a file</button><input hidden id="source" type="file">
      <select id="starter" aria-label="Task template"><option value="">Start from a template…</option><option value="explain">Explain code</option><option value="fix">Fix a bug</option><option value="tests">Write tests</option><option value="refactor">Simplify code</option></select></div>
      <div class="quick-tools"><button type="button" id="store-prompt">Save as template</button><button type="button" id="templates">My templates</button><button type="button" id="to-plan">Turn into a project</button><small id="prompt-count"></small></div>
      <details class="advanced" ${d.workers.length||d.teamOpen?'open':''}><summary>Work with helpers</summary>
        <p>One AI plans and reviews. Up to three others help with smaller steps.</p>
        <div class="team-controls"><div id="workers">${d.workers.map((w,i)=>`<div class="worker"><select aria-label="Worker ${i+1}" data-worker="${i}">${options(w,true)}</select><button type="button" data-remove-worker="${i}">Remove</button></div>`).join('')}</div>
        <div class="quick-tools"><button id="add-worker" type="button">Add a helper</button><button type="button" id="localteam" ${available('ollama')?'':'disabled'}>Use 2 Ollama helpers</button></div></div></details>
      <details class="terminal"><summary>Run a command</summary><p>For people who code: look at files, see changes or run tests without an AI.</p><div class="row terminal-controls"><select id="command" aria-label="Terminal command"><option value="status">Git status</option><option value="diff">Git diff</option><option value="files">Files</option><option value="node-test">Node tests</option><option value="python-test">Python tests</option></select> <button type="button" id="run-command">Run command</button></div></details>
    </details>
  </section><section id="streams"><h2>Running now</h2><div id="live"></div></section>
  <div class="queue-strip" aria-label="Task counts for this folder">${[['all','All jobs'],['active','In progress'],['review','Needs your yes'],['completed','Finished']].map(([k,label])=>`<button data-queue="${k}"><span>${label}</span><b>0</b></button>`).join('')}</div>
  <section id="results"><div class="row"><h2>Your jobs</h2><input type="search" aria-label="Search tasks" id="history-filter" placeholder="Search jobs"></div><div class="task-filters"><label for="history-status">Show</label><select id="history-status"><option value="all">All jobs</option><option value="active">In progress</option><option value="review">Needs your yes</option><option value="completed">Finished</option><option value="other">Everything else</option></select><span id="history-count" aria-live="polite"></span></div><div id="history"></div></section>`}`:
  `<div class="project-fields">${folder}</div><div role="status" id="notice"></div>
  <section class="rules"><h2>Rules</h2><p>Every AI reads these before every job in this folder: chats, tasks and projects. Write the stack, code style and do's and don'ts. Keep them short. Leave out passwords and keys.</p>
    <div class="quick-tools"><button id="rules-outline">Insert outline</button><button id="rules-discard">Revert draft</button></div>
    <textarea aria-label="Project rules" id="rules" maxlength="4000" placeholder="Rules for every AI in this folder"></textarea>
    <div class="row"><small id="rules-counter"></small><button class="primary" id="save-rules">Save rules</button></div>
    <div id="rules-conflict" hidden><p>The rules changed elsewhere. Copy any edits you want to keep before reloading.</p><button id="rules-reload">Load saved version</button></div></section>
  <section><h2>Notes</h2><p>Write down anything you want your AI to remember, like how to run tests or where you left off. Pick “Use my notes about this folder” under More options in a quick job to share them. Leave out passwords and keys.</p>
    <div class="quick-tools"><button id="outline">Insert handoff outline</button><button id="copy-notes">Copy notes</button><button id="discard">Revert draft</button></div>
    <textarea aria-label="Project memory" id="brief" maxlength="12000" placeholder="What should the next agent know?"></textarea>
    <div class="row"><small id="counter"></small><button class="primary" id="save">Save notes</button></div>
    <div id="conflict" hidden><p>Your notes were changed in another window. Copy any edits you want to keep, then load the saved version.</p><button id="reload">Load saved version</button></div></section>`
  if(find('#add-folder'))find('#add-folder').onclick=()=>sync({type:'pickFolder'})
  find('#project').onchange=e=>{project=e.target.value;draw()}
  if(setup){
    bindSetup(root,async()=>await sync()&&state)
    find('#use-freebuff').onclick=()=>{d.paste=true;draw()}
    return
  }
  if(page==='Memory'){
    const box=find('#rules')
    box.defaultValue=d.rulesPrevious??rules()
    box.value=d.rulesText??rules()
    box.oninput=()=>{
      if(d.rulesText===null)d.rulesPrevious=box.defaultValue
      d.rulesText=box.value
      remember()
      message('')
      update()
    }
    find('#rules-outline').onclick=()=>{
      const outline=(box.value?'\n\n':'')+'Stack: \nCode style: \nDo: \nDon\'t: \n'
      if(box.value.length+outline.length>box.maxLength)return message('Shorten your rules to insert the outline.',true)
      const pos=box.value.length+outline.indexOf('Stack: ')+7
      box.value+=outline
      box.dispatchEvent(new Event('input'))
      box.focus()
      box.setSelectionRange(pos,pos)
    }
    find('#rules-discard').onclick=()=>{if(confirm('Discard your draft and load the saved rules?'))find('#rules-reload').click()}
    find('#rules-reload').onclick=()=>{d.rulesText=null;d.rulesPrevious=undefined;remember();draw()}
    find('#save-rules').onclick=()=>sync({type:'rules',project,text:box.value,previous:d.rulesPrevious??rules()})
    const edit=find('#brief')
    edit.defaultValue=d.previous??memory()
    edit.value=d.text??memory()
    edit.oninput=()=>{
      if(d.text===null)d.previous=edit.defaultValue
      d.text=edit.value
      remember()
      message('')
      update()
    }
    find('#outline').onclick=()=>{
      const outline=(edit.value?'\n\n':'')+'## Goal\n\n## Decisions\n\n## How to test\n\n## Next steps\n'
      if(edit.value.length+outline.length>edit.maxLength)return message('Shorten your notes to insert the outline.',true)
      const pos=edit.value.length+outline.indexOf('Goal')+5
      edit.value+=outline
      edit.dispatchEvent(new Event('input'))
      edit.focus()
      edit.setSelectionRange(pos,pos)
    }
    find('#copy-notes').onclick=async()=>{
      if(await copyText(edit.value))message('Notes copied.')
      else message('Clipboard unavailable.',true)
    }
    find('#discard').onclick=()=>{if(confirm('Discard your draft and load the saved notes?'))find('#reload').click()}
    find('#reload').onclick=()=>{d.text=null;remember();draw()}
    find('#save').onclick=()=>sync({type:'save',project,text:edit.value,previous:d.previous})
  }else{
    find('#to-plan').onclick=()=>{
      if(!d.prompt.trim())return message('Write a task to use as your project goal.',true)
      if(d.prompt.length>4000)return message('Shorten your instructions to 4,000 characters for a project goal.',true)
      pageHelpers().startProject({goal:d.prompt,project,agent:d.agent,workers:d.workers,model:d.model||state.model,cloudChoices:structuredClone(d.cloudChoices||{}),size:3,check:'node-check'})
    }
    const templateKey='plaindesk:templates'
    const templates=()=>{
      try{
        const items=JSON.parse(localStorage.getItem(templateKey)||'[]')
        if(Array.isArray(items)&&items.every(item=>typeof item?.name==='string'&&typeof item?.text==='string'))return items
      }catch{/* Keep saved data intact if storage is inaccessible. */}
      return null
    }
    const templateError=text=>{
      const box=document.querySelector('dialog #details')
      let error=box.querySelector('.template-error')
      if(!error){error=document.createElement('p');error.className='error template-error';error.setAttribute('role','alert');box.append(error)}
      error.textContent=text
    }
    find('#store-prompt').onclick=()=>{
      if(!d.prompt.trim())return message('Write instructions first.',true)
      ui.show('Save task template',`<p>Only the instructions are saved in this browser. Leave out secrets and private file contents.</p><label>Template name<input id="template-name" maxlength="64"></label><button class="primary" id="save-template">Save template</button>`)
      const name=document.querySelector('#template-name')
      name.focus()
      document.querySelector('#save-template').onclick=()=>{
        if(!name.value.trim())return name.focus()
        const items=templates()
        if(!items)return templateError('Could not read saved templates. Your existing data is unchanged.')
        try{localStorage.setItem(templateKey,JSON.stringify([{name:name.value.trim(),text:d.prompt},...items]))}
        catch{return templateError('Could not store template. Check your browser storage.')}
        document.querySelector('dialog').close()
        message('Template saved in this browser.')
      }
    }
    find('#templates').onclick=()=>{
      const items=templates()
      if(!items)return message('Could not read saved templates. Check your browser storage.',true)
      ui.show('My templates',items.length?items.map((t,i)=>`<div class="template-row"><button data-insert="${i}">${esc(t.name)}</button><button data-forget="${i}">Delete</button></div>`).join(''):'<p>Write task instructions and choose Save template to reuse them here.</p>')
      document.querySelectorAll('[data-insert]').forEach(b=>b.onclick=()=>{
        const p=find('#prompt'), next=[p.value,items[b.dataset.insert].text].filter(Boolean).join('\n\n')
        document.querySelector('dialog').close()
        if(next.length>p.maxLength)return message('Template exceeds the remaining prompt space.',true)
        p.value=next;p.dispatchEvent(new Event('input'));p.focus()
      })
      document.querySelectorAll('[data-forget]').forEach(b=>b.onclick=()=>{
        if(!confirm('Delete this template?'))return
        const next=items.filter((_,i)=>i!==Number(b.dataset.forget))
        try{localStorage.setItem(templateKey,JSON.stringify(next))}catch{return templateError('Could not delete the template. Please try again.')}
        find('#templates').click()
      })
    }
    root.querySelectorAll('[data-queue]').forEach(b=>b.onclick=()=>{
      d.filter=find('#history-filter').value=''
      find('#history-status').value=b.dataset.queue
      find('#history-status').dispatchEvent(new Event('change'))
      find('#results').scrollIntoView({block:'start'})
    })
    const more=find('.more-box')
    more.ontoggle=()=>{if(more.isConnected)d.moreOpen=more.open}
    const redrawOptions=()=>{
      const focus=document.activeElement?.id
      d.moreOpen=more.open
      draw()
      if(focus)document.getElementById(focus)?.focus({preventScroll:true})
    }
    const advanced=find('.advanced')
    advanced.ontoggle=()=>{d.teamOpen=advanced.open}
    find('#run-command').onclick=()=>{const command=find('#command').value;const trusted=command.endsWith('-test');if(trusted&&!confirm('Run '+command+' in '+project+'? Trusted project tests run as your user.'))return;sync({type:'terminal',project,command,trusted})}
    find('#search-repo').onchange=e=>{d.searchRepo=e.target.checked;update()}
    find('#repo-preview-button').onclick=()=>previewRepository(d)
    find('#pick').onclick=()=>chooseFiles(d)
    find('#attach').onclick=()=>find('#source').click()
    find('#starter').onchange=e=>{
      const text={explain:'Explain this code in plain English. What does it do, and how do the pieces fit together?\n',fix:'Fix the following bug while preserving unrelated behavior.\nExpected behavior: \nObserved behavior: \nSteps to reproduce: ',tests:'Write focused tests for the following behavior. Cover the normal case, edge cases and failures.\nBehavior: ',refactor:'Refactor for clarity without changing public APIs or behavior. Preserve existing tests.\nFocus on: '}[e.target.value]
      e.target.value=''
      if(!text)return
      const prompt=find('#prompt')
      if(text.length+prompt.value.length>8000)return message('Shorten your draft before inserting a template.',true)
      prompt.value=text+prompt.value
      prompt.dispatchEvent(new Event('input'))
      prompt.focus()
    }
    find('#target').value=d.target||'';find('#target').oninput=e=>d.target=e.target.value
    find('#retries').value=d.retries??1;find('#retries').oninput=e=>d.retries=Number(e.target.value)
    find('#check').onchange=e=>{d.check=e.target.value}
    find('#history-status').value=d.statusFilter||'all';find('#history-status').onchange=e=>{d.statusFilter=e.target.value;delete find('#history').dataset.key;update()}
    find('#history-filter').value=d.filter||'';find('#history-filter').oninput=e=>{d.filter=e.target.value;delete find('#history').dataset.key;update()}
    find('#localteam').onclick=()=>{d.agent='ollama';d.workers=['ollama','ollama'];d.write=false;draw()}
    bindChoice(root,state,d.agent,d.cloudChoices,'task',redrawOptions)
    find('#assignee').value=d.agent
    find('#local-model').onchange=e=>{d.model=e.target.value;update()}
    find('#assignee').onchange=e=>{d.agent=e.target.value;d.paste=d.agent==='freebuff';d.write=false;if(d.agent==='freebuff')d.workers=[];redrawOptions()}
    find('#add-worker').onclick=()=>{if(d.workers.length<3){d.workers.push(d.agent);draw()}}
    find('#workers').onchange=e=>{if(e.target.dataset.worker!==undefined)d.workers[Number(e.target.dataset.worker)]=e.target.value;update()}
    find('#workers').onclick=e=>{if(e.target.dataset.removeWorker!==undefined){d.workers.splice(Number(e.target.dataset.removeWorker),1);draw()}}
    find('#task-web').onchange=e=>{d.web=e.target.checked}
    find('#write').checked=d.write
    find('#write').onchange=e=>{d.write=e.target.checked;update()}
    find('#prompt').value=d.prompt
    find('#source').onchange=async e=>{
      const file=e.target.files[0]
      if(!file)return
      if(file.size>32000)return message('Choose a smaller file or paste a short excerpt.',true)
      const text=await file.text()
      if(d!==draft() || page!=='Tasks')return
      const next=d.prompt+'\n\nReference file '+file.name+'\n'+text
      if(text.includes('\0')||next.length>8000)return message('Paste a text excerpt that fits the 8,000 character prompt limit.',true)
      d.prompt=next
      find('#prompt').value=next
      remember()
      message('Review the inserted text before sending it to any provider.')
      update()
    }
    find('#prompt').oninput=e=>{d.prompt=e.target.value;remember();find('#prompt-count').textContent=d.prompt.length+' / 8,000';find('#submit').disabled=!d.prompt.trim()||![d.agent,...d.workers].every(available)}
    find('#include').onchange=e=>{d.include=e.target.checked;d.context=memory();update()}
    find('#submit').onclick=async()=>{
      const check=d.check||'node-check'
      const targets=(d.target||'').split(',').map(x=>x.trim()).filter(Boolean)
      if(d.write && d.agent==='ollama' && (targets.length<1||targets.length>4||!Number.isInteger(d.retries??1)||(d.retries??1)<0||(d.retries??1)>2))return message('Enter 1–4 paths and 0–2 retries.',true)
      if(d.write && d.agent==='ollama' && !d.target)return message('Enter a project-relative file path.',true)
      if(d.write && d.agent==='ollama' && !confirm('Let Ollama suggest changes to '+targets.join(', ')+' in '+project+'? Nothing is saved until you say yes.'+(check.endsWith('-test')?' After that, the tests in this folder run on your computer. Only do this in folders you trust.':'')))return
      if(d.write && d.agent==='codex' && !confirm('Allow Codex to run commands and edit files in '+project+' for this task? Changes are applied directly.'))return
      const submit=find('#submit')
      submit.disabled=true
      submit.textContent='Starting…'
      find('#prompt').readOnly=true
      const ok=await sync({type:'run',...choiceValues(state,d.agent,d.cloudChoices),web:!!d.web,searchRepo:!!d.searchRepo,agent:d.agent,project,prompt:d.prompt,context:d.include?d.context:'',workers:d.workers,write:d.write,targets,...([d.agent,...d.workers].includes('ollama')&&(d.model||state.model)?{model:d.model||state.model}:{}),retries:d.retries??1,check,trusted:d.write&&d.agent==='ollama'&&check.endsWith('-test')})
      if(ok){d.write=false;d.web=false}
      if(page==='Tasks' && draft()===d && find('#prompt')){find('#prompt').readOnly=false;find('#write').checked=!!d.write;update()}
    }
  }
  update()
}
function update(){
  if(page==='Chat'||page==='Project mode')return draw()
  const d=draft()
  if(page==='Tasks'&&!find('#prompt'))return
  if(page==='Memory'){
    const box=find('#rules')
    if(d.rulesText===null && (box.defaultValue!==rules() || box.value!==rules())){
      box.defaultValue=rules()
      box.value=rules()
    }
    const stale=d.rulesText!==null&&(d.rulesPrevious??'')!==rules()
    find('#rules-conflict').hidden=!stale
    find('#rules-discard').disabled=box.value===rules()
    find('#save-rules').disabled=stale||box.value===rules()
    find('#rules-counter').textContent=box.value.length.toLocaleString()+' / 4,000'+(box.value!==rules()?' · Unsaved changes':'')
    const edit=find('#brief')
    if(d.text===null && (edit.defaultValue!==memory() || edit.value!==memory())){
      edit.defaultValue=memory()
      edit.value=memory()
    }
    const conflict=d.text!==null&&d.previous!==memory()
    find('#conflict').hidden=!conflict
    find('#discard').disabled=edit.value===memory()
    find('#save').disabled=conflict||edit.value===memory()
    find('#counter').textContent=edit.value.length+' / 12,000'+(edit.value!==memory()?' · Unsaved changes':'')
    return
  }
  if(d.include&&d.context!==memory()){
    d.include=false
    message('Saved memory changed. Review and select it again to include it.',true)
  }
  find('#add-worker').disabled=d.agent==='freebuff'||d.workers.length>=3||!Object.keys(names).some(id=>id!=='freebuff'&&available(id))
  const canSearch=[d.agent,...d.workers].some(a=>a==='claude'||a==='codex')
  if(!canSearch)d.web=false
  find('#task-web').closest('label').hidden=!canSearch
  find('#task-web').checked=!!d.web
  const canWrite=d.agent==='codex'||(d.agent==='ollama'&&d.workers.every(w=>w==='ollama'))
  find('#write').closest('label').hidden=!canWrite
  find('#edit-options').hidden=!(canWrite&&d.write&&d.agent==='ollama')
  find('#mode').textContent=d.agent==='freebuff'?'Copy and paste':d.write&&canWrite?(d.agent==='codex'?'Changes files by itself':'You say yes first'):'Only answers'
  find('#submit').textContent=d.agent==='freebuff'?'Prepare prompt':'Start'
  if(!canWrite){d.write=false;find('#write').checked=false}
  const team=[d.agent,...d.workers]
  const local=team.every(a=>a==='ollama')
  find('#local-model-row').hidden=!team.includes('ollama')||!(state.models||[]).length
  if(d.model&&!(state.models||[]).includes(d.model))d.model=''
  if(!local)d.searchRepo=false
  find('#repo-options').hidden=!local
  find('#search-repo').checked=!!d.searchRepo
  find('#permission').textContent=d.agent==='codex'?'Let it change files by itself':'Let it suggest changes to files'
  const assistants=[...new Set(team)].map(id=>names[id]).join(' + ')
  find('#privacy').textContent=!team.every(available)
    ? 'That AI is not ready. Choose another under “More options”.'
    : d.agent==='freebuff'?'You copy this into Freebuff yourself.'
    : local
    ? d.write?'Ollama suggests changes. You say yes before they are saved.':d.searchRepo?'Ollama looks through this folder and answers. No files change.':'Ollama answers on this computer. No files change.'
    : d.write?'Codex can change files in this folder by itself.':assistants+(team.length>1?' answer':' answers')+', using your account. No files change.'
  find('#model').textContent=[
    team.includes('ollama')?'On this device · '+(d.model||state.model):'',
    team.includes('gemini')?'Gemini · text only':'',
    d.agent==='freebuff'?'Copy your brief to Freebuff and paste its response back here.':'',
    d.workers.length?d.workers.length+' helper'+(d.workers.length===1?'':'s'):''
  ].filter(Boolean).join('  /  ')
  find('#preview').textContent=memory()||'No saved brief for this project.'
  find('#include').closest('label').hidden=!memory()
  find('#notes').hidden=!memory()
  find('#include').disabled=!memory()
  find('#include').checked=d.include
  find('#submit').disabled=!d.prompt.trim()||![d.agent,...d.workers].every(available)
  find('#prompt-count').textContent=d.prompt.length+' / 8,000'
  const inFolder=state.tasks.filter(t=>t.project===project)
  for(const b of root.querySelectorAll('[data-queue]')){
    const k=b.dataset.queue
    b.querySelector('b').textContent=inFolder.filter(t=>k==='all'||(k==='active'?['running','queued','waiting'].includes(t.status):t.status===k)).length
    b.setAttribute('aria-pressed',k===(d.statusFilter||'all'))
  }
  // The list and its counts only appear once there is something in them.
  find('.queue-strip').hidden=inFolder.length<4
  find('#results').hidden=!inFolder.length
  const live=find('#live')
  live.closest('section').hidden=!state.tasks.some(t=>['running','queued'].includes(t.status))
  live.innerHTML=state.tasks.filter(t=>['running','queued'].includes(t.status)).map(t=>`<article class="console"><strong>${ui.esc(t.project)} · ${ui.esc(t.title||t.prompt||t.agent)} · ${ui.esc(t.status)}</strong>${renderLogs(t)}</article>`).join('')||'<p>No tasks running.</p>'
  const reviews=state.tasks.filter(t=>t.status==='review')
  let banner=find('#reviews');if(!banner){banner=document.createElement('section');banner.id='reviews';find('#notice').after(banner)}
  const reviewKey=reviews.map(t=>t.proposal.id).join()
  if(banner.dataset.key!==reviewKey)banner.innerHTML=reviews.length?'<h2>Waiting for your yes</h2>'+reviews.map(t=>`<button class="job" data-review="${ui.esc(t.id)}"><span><b>${ui.esc(t.title||t.prompt)}</b><small>${ui.esc(t.project)} · ${ui.esc(t.targets.join(', '))}</small></span><span class="badge s-review">See the changes</span></button>`).join(''):''
  banner.dataset.key=reviewKey
  banner.hidden=!reviews.length;banner.onclick=e=>{const id=e.target.closest('[data-review]')?.dataset.review;if(id)openTask(id)}
  const rows=state.tasks.filter(t=>t.project===project&&( !d.statusFilter || d.statusFilter==='all' || (d.statusFilter==='active'?['running','queued','waiting'].includes(t.status):d.statusFilter==='other'?!['running','queued','waiting','review','completed'].includes(t.status):t.status===d.statusFilter))&&[t.title,t.prompt,t.agent,t.status,t.id,...(t.repository?.matches||[]).map(m=>m.path)].some(v=>String(v||'').toLowerCase().includes((d.filter||'').toLowerCase())))
  find('#history-count').textContent=rows.length+' job'+(rows.length===1?'':'s')
  const list=find('#history')
  const key=rows.map(t=>t.id+t.status+(t.steps||[]).map(s=>s.status).join()).join()
  const dialogTask=document.querySelector('dialog[open] #task')
  if(dialogTask){
    const current=state.tasks.find(t=>t.id===dialogTask.dataset.id)
    if(current && (current.status!==dialogTask.dataset.status || (current.proposal?.id||'')!==dialogTask.dataset.proposal)){openTask(current.id);document.querySelector('dialog').scrollTop=0}
    else if(current){
      dialogTask.querySelector('.task-console').innerHTML=renderLogs(current)
      if(!current.lite)dialogTask.querySelector('.team-board').innerHTML=teamBoard(current.steps,ui.esc)
      if(!current.lite)bindHelpers(dialogTask,current.id,sync)
    }
  }
  for(const pre of document.querySelectorAll('#live pre,.task-console pre'))pre.scrollTop=pre.scrollHeight
  if(list.dataset.key===key)return
  list.dataset.key=key
  list.innerHTML=rows.map(t=>`<button class="job" data-id="${ui.esc(t.id)}"><span><b>${ui.esc(t.title||t.prompt)}</b><small>${ui.esc(names[t.agent]||t.agent)}${t.workers?.length?` · ${t.workers.length} worker${t.workers.length===1?"":"s"} · ${(t.steps||[]).filter(s=>s.status==="completed").length}/${t.workers.length+2} steps`:""}${t.write?" · Can edit files":""} · ${new Date(t.created).toLocaleString()} ${t.repository?' · '+t.repository.matches.length+' source matches':''}${t.context?' · With project notes':''}</small></span><span class="badge s-${ui.esc(t.status)}">${ui.esc(t.status)}</span></button>`).join('')||((d.filter||d.statusFilter&&d.statusFilter!=='all')?'<p>No matching tasks. Try another search or status.</p>':'<p>Your tasks will appear here. Select one to see its progress or read the answer.</p>')
  list.onclick=e=>{
    const id=e.target.closest('button')?.dataset.id
    if(id)openTask(id)
  }

}
function renderLogs(t){
  const lanes=new Map()
  for(const chunk of t.logs||[]){if(!lanes.has(chunk.lane))lanes.set(chunk.lane,'');lanes.set(chunk.lane,lanes.get(chunk.lane)+chunk.text)}
  return [...lanes].map(([lane,text])=>`<div class="lane"><b>${ui.esc(lane)}</b><pre>${ui.esc(text)}</pre></div>`).join('')||'<p>Waiting for output…</p>'
}
function reviewPanel(t){
  const {esc}=ui
  const files=t.proposal.files.map((file,index)=>renderDiff(file,esc,'diff-'+index))
  const reviewing=t.status==='review'
  return `<section class="review"><h3>${reviewing?'Review proposed changes':t.status==='undone'?'Reverted changes':'Applied changes'}</h3>
    <p>Attempt ${t.attempt} of ${t.retries+1} · ${esc(checks[t.check])}</p>
    ${t.failure?`<h4>Previous failure</h4><pre>${esc(t.failure)}</pre>`:''}
    <div class="file-links">${t.proposal.files.map((f,i)=>`<button data-diff="${i}">${esc(f.target)}</button>`).join('')}</div>
    ${files.join('')}
    ${reviewing?`<p>Review every file above before approving. Approval applies all proposed files, then runs the selected check. ${t.check.endsWith('-test')?'Tests may execute generated code with your user permissions. ':''}Any repair needs a new approval.</p>
    <div role="alert" class="error"></div>
    <div class="row"><button id="reject">Reject</button><button class="primary" id="approve">Save changes and check them</button></div>`:t.status==='completed'?`<div role="alert" class="error"></div><button id="undo">Undo file changes</button>`:''}</section>`
}
async function openTask(id){
  let t=state.tasks.find(t=>t.id===id)
  if(!t)return
  // Finished tasks come without their logs and changes; load them now.
  if(t.lite){
    try{const res=await fetch('/api/task?id='+encodeURIComponent(id),{headers:{'X-Plaindesk':'1'}});if(res.ok)t=await res.json()}catch{}
  }
  const {esc,show}=ui
  show(names[t.agent]+' · '+t.status,`<div id="task" data-status="${esc(t.status)}" data-proposal="${esc(t.proposal?.id||'')}" data-id="${esc(id)}"><p>${esc(t.project)}</p>${t.output?`<div class="row"><h3>Result</h3><button id="copy-result">Copy result</button></div><pre>${esc(t.output)}</pre>`:''}<details ${t.output?'':'open'}><summary>Your instructions</summary><pre>${esc(t.prompt)}</pre></details>
    ${['review','completed','undone'].includes(t.status)&&t.proposal?reviewPanel(t):''}
    ${t.repository?repositoryReport(t.repository):''}
    <div class="team-board">${teamBoard(t.steps,esc)}</div>
    ${t.context?`<details><summary>Project notes it was given</summary><pre>${esc(t.context)}</pre></details>`:''}
    ${t.steps?.length?`<h3>Progress</h3>${t.steps.map(s=>`<details><summary>${esc(s.role)} · ${esc(names[s.agent]||s.agent)} · ${esc(s.status)}${s.fallback?' · standard assignments used':''}</summary><strong>Instructions</strong><pre>${esc(s.prompt||'')}</pre>${s.output?`<strong>Output</strong><pre>${esc(s.output)}</pre>`:''}</details>`).join('')}`:''}
    <details ${t.status==='running'?'open':''}><summary>Terminal output</summary><div class="task-console">${renderLogs(t)}</div></details>

    ${t.status==='waiting'?`<h3>Hand this to Freebuff</h3><p>Copy the task and selected memory into Freebuff, then paste its result here.</p><button id="copy">Copy prompt</button> <a href="https://freebuff.com/app" target="_blank" rel="noreferrer">Open Freebuff ↗</a><textarea id="reply" aria-label="Freebuff result" maxlength="32000" placeholder="Paste the result here"></textarea><button class="primary" id="send-reply">Save result</button>`:''}
    <div class="row"><button id="remove">${active(t)?'Cancel task':'Delete task'}</button>
    ${!active(t)&&t.agent!=='terminal'&&!t.planId?'<button id="reuse">Reuse task</button>':''}
    ${t.status==='completed'?'<button class="primary" id="append">Copy to project notes</button>':''}</div></div>`)
  const dialog=document.querySelector('dialog')
  if(dialog.querySelector('#task'))bindHelpers(dialog,t.id,sync)
  const copyResult=dialog.querySelector('#copy-result')
  if(copyResult)copyResult.onclick=async()=>{
    copyResult.textContent=await copyText(t.output)?'Copied':'Copy failed'
  }
  document.querySelector('#remove').onclick=async()=>{
    if(!active(t)&&!confirm(t.status==='completed'&&t.proposal?'Delete this task and its Undo action? Applied files will stay in place.':'Delete this task and its saved result?'))return
    dialog.close()
    await sync({type:active(t)?'cancel':'delete',id})
  }
  const undo=dialog.querySelector('#undo')
  if(undo)undo.onclick=async()=>{
    const files=t.proposal.files.filter(f=>f.before!==f.after).map(f=>(f.before===null?'Remove ':'Restore ')+f.target)
    if(!confirm('Undo this edit? Later changes will block undo. Test side effects will remain.\n\n'+files.join('\n')))return
    undo.disabled=true
    if(!await sync({type:'undo',id,proposalId:t.proposal.id})){
      undo.disabled=false
      dialog.querySelector('.review .error').textContent=find('#notice').textContent
    }
  }
  const reuse=dialog.querySelector('#reuse')
  if(reuse)reuse.onclick=()=>{
    const d=draftFor(t.project)
    if(d.prompt&& !confirm('Replace your current task draft?'))return
    drafts.set(t.project,{...d,agent:t.agent,paste:t.agent==='freebuff',workers:[...(t.workers||[])],model:t.model,cloudChoices:{[t.agent]:{cloudModel:t.cloudModel,effort:t.effort}},prompt:t.prompt,include:false,searchRepo:false,write:false,web:false,target:t.targets?.join(', ')||'',check:t.check,retries:t.retries})
    project=t.project
    dialog.close()
    draw()
    message('Draft copied. Select repository search, memory and edit permissions again if needed.')
    find('#prompt').focus()
  }
  const approve=document.querySelector('#approve'), reject=document.querySelector('#reject')
  for(const button of dialog.querySelectorAll('[data-diff]'))button.onclick=()=>{
    const file=dialog.querySelector('#diff-'+button.dataset.diff)
    file.focus()
    file.scrollIntoView({block:'start'})
  }
  if(approve)for(const button of [approve,reject])button.onclick=async()=>{
    approve.disabled=reject.disabled=true
    const ok=await sync({type:button.id,id,proposalId:t.proposal.id})
    if(ok&&page!=='Tasks')dialog.close()
    if(!ok){
      approve.disabled=reject.disabled=false
      dialog.querySelector('.review .error').textContent=find('#notice').textContent
    }
  }
  const copy=document.querySelector('#copy')
  if(copy)copy.onclick=async()=>{copy.textContent=await copyText([t.context?'Reference memory (context only):\n'+t.context:'', 'Task:\n'+t.prompt].filter(Boolean).join('\n\n'))?'Copied':'Copy failed'}
  const reply=document.querySelector('#reply')
  if(reply)document.querySelector('#send-reply').onclick=async()=>{if(!reply.value.trim())return;const output=reply.value;if(await sync({type:'reply',id,output}))dialog.close()}
  const append=document.querySelector('#append')
  if(append)append.onclick=()=>{
    // The task's own folder, which may not be the one selected now.
    const d=draftFor(t.project), notes=state.memory[t.project]||''
    const text=[d.text??notes,t.output].filter(Boolean).join('\n\n')
    if(text.length>12000){append.textContent='Too long · copy an excerpt';return}
    if(d.text===null)d.previous=notes
    d.text=text
    project=t.project
    remember()
    dialog.close()
    location.hash='memory'
  }
}
