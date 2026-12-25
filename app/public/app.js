import { logo } from './model-choice.js'
import {openPalette} from './palette.js'
import { dragWindow } from './window-drag.js'
import {renderHub} from './hub.js'
import {selectPlan, prefillProject} from './projects.js'
import {selectChat, recents, leaveChat} from './chat.js'
import {renderUsage} from './usage.js'
import { workspace, selectTask } from './workspace.js'
import {settingsHtml, aiSection} from './settings.js'
import { configureProvider, configureSharing } from './connections.js'
import { watchSchedules } from './schedules.js'
import { manageSkills } from './assistants.js'
import {bindSetup, assistants, copyText} from './setup.js'
const $ = s => document.querySelector(s)
const paths = {
  Chat:'M13 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-7M18.5 2.8a2 2 0 0 1 2.8 2.8l-9.4 9.5-4 .9 1-4z',
  sidebar:'M5 3.5h14A2.5 2.5 0 0 1 21.5 6v12a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 18V6A2.5 2.5 0 0 1 5 3.5Zm4 0v17',
  keys:'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 4h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M8 15h8',
  'Project mode':'M4 4h6v6H4zM14 14h6v6h-6zM7 10v4q0 3 3 3h4',
  Tasks:'M9 5h12M9 12h12M9 19h12M2 5l2 2 3-4M2 12l2 2 3-4M2 19l2 2 3-4',
  Memory:'M3 5q5-2 9 1 4-3 9-1v15q-5-2-9 1-4-3-9-1zM12 6v15',
  Overview:'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  Agents:'M5 7h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 2-2 M12 7V3H9 M8 12v3m8-3v3 M1 12v3m22-3v3',
  Sessions:'M3 10a9 9 0 1 1 2 8M3 4v6h6m3-3v6l4 2',
  Usage:'M4 19V9m6 10V4m6 15v-7m5 7V7',
  Git:'M7 7.5v9M7 7.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Zm0 14a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5ZM17 12.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Zm0 0q0 2-2 2H7',
  Projects:'M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  Settings:'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0zm7 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',
  refresh:'M20 11a8 8 0 1 0-2 7M20 5v6h-6', arrow:'M5 12h14m-6-6 6 6-6 6',
  right:'m9 6 6 6-6 6', close:'M6 6l12 12M6 18 18 6', chart:'M4 19V9m6 10V4m6 15v-7m5 7V7'
}
const icon = k => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`
const names = {codex:'Codex',claude:'Claude Code',gemini:'Gemini CLI',ollama:'Ollama'}
const colors = {codex:'#4263ed',claude:'#ec895a',gemini:'#8b68db',ollama:'#788394'}
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const count = n => n == null ? '—' : n.toLocaleString()
const date = ms => ms ? new Date(ms).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '—'
// The menu has three pages. The others open from Projects (Quick job) or from Settings, and from search.
const menu = ['Chat','Project mode','Settings']
const routes = [...menu,'Tasks','Memory','Overview','Agents','Sessions','Usage','Git','Projects']
const parent = k => menu.includes(k) ? k : k==='Tasks' ? 'Project mode' : 'Settings'
// The names people see. The page keys stay the same so links like #project-mode keep working.
const titles = {'Project mode':'Projects',Tasks:'Quick job',Memory:'Rules & notes',Agents:'AI tools',Sessions:'Past sessions',Projects:'Folders'}
const title = k => titles[k] || k
const slug = k => '#'+k.toLowerCase().replace(' ','-')
const dialog = $('dialog')
let period='', order='updated', folderQuery='', overview, onlyNotes=false
const noteFor = id => {try{return localStorage.getItem('note:'+id)||''}catch{return ''}}
let overviewRequest=0
async function loadOverview(){
  const request=++overviewRequest
  try{
    const res=await fetch('/api/workspace',{headers:{'X-Plaindesk':'1'},signal:AbortSignal.timeout(10000)})
    if(!res.ok)throw Error()
    const body=await res.json()
    if(request!==overviewRequest)return
    if($('#workspace').hidden)onState(body)
    if(page==='Settings')drawSettings()
    return body
  }catch{
    if(request!==overviewRequest||snapshot)return
    overview=null
    if(page==='Settings')drawSettings()
    if(page==='Overview' && $('#overview-counts'))$('#overview-counts').innerHTML=summary()
  }
}
let snapshot
// A link like #chat?open=<id> (from a notification) opens that chat once the chats are loaded.
let openAfterLoad=null
function onState(body){
  if(openAfterLoad && body?.chats?.some(c=>c.id===openAfterLoad)){const id=openAfterLoad;openAfterLoad=null;selectChat(id,body.chats);setTimeout(()=>go('Chat'))}
  snapshot=body
  if(page!=='Chat')recents(body.chats||[],esc)
  const {tasks,plans}=body
    overview=[['Active plans',plans.filter(p=>['ready','planning','working','paused'].includes(p.status)).length,'project-mode'],['In progress',tasks.filter(t=>['running','queued','waiting'].includes(t.status)).length,'tasks'],['Needs review',tasks.filter(t=>t.status==='review').length,'tasks'],['Completed tasks',tasks.filter(t=>t.status==='completed').length,'tasks']]
  // Things that wait for your yes: changes to look at, and plans to start or continue.
  const waiting=overview[2][1]+plans.filter(p=>['ready','paused'].includes(p.status)).length
  const link=document.querySelector('nav a[href="#project-mode"]')
  if(waiting){link.dataset.count=waiting;link.title=waiting+' waiting for you'}
  else {delete link.dataset.count;link.title='Projects'}
  if(page==='Overview' && $('#overview-counts')){
    $('#overview-counts').innerHTML=summary()
    drawHub()
  }
}
function go(label){
  if(location.hash===slug(label))navigate()
  else location.hash=slug(label)
}
function commands(){
  const chats=snapshot?.chats || []
  return {icon,routes,routeName:title,workspace:snapshot,sessions:data?.sessions || [],navigate:go,
    openTask(id){selectTask(id);go('Tasks')},
    openFolder(project){if(prefillProject({project,goal:''})!==false)go('Project mode')},
    openPlan(id){selectPlan(id);go('Project mode')},
    openChat(id){selectChat(id,chats);go('Chat')},
    openSession}
}
function drawHub(){
  const root=$('#hub')
  if(root && snapshot && !root.contains(document.activeElement))renderHub(root,commands())
}
function summary(){
  if(!overview)return overview===null?'<p>Workspace counts unavailable.</p>':''
  return `<div class="queue-strip">${overview.map(([label,n,url])=>`<a href="#${url}"><span>${label}</span><b>${n}</b></a>`).join('')}</div>`
}
let data, page, exactFolder='', query='', agent='', days=7, loading=false
const rootElement=document.documentElement
const storePreference=(key,value)=>{try{localStorage.setItem(key,value)}catch{/* Keep this window usable without storage. */}}
let interval=15
try{const saved=Number(localStorage.getItem('poll') ?? 15); if([0,15,30,60].includes(saved))interval=saved}catch{}
for(const a of document.querySelectorAll('nav a[data-route]')){
  const k=a.dataset.route
  a.innerHTML=icon(k==='Project mode'?'Projects':k)+'<span>'+(k==='Chat'?'New chat':esc(title(k)))+'</span>'+(k==='Chat'?'<kbd aria-hidden="true">⇧ ⌘ O</kbd>':'')
}
$('#search').innerHTML=icon('search')+'<span>Search</span><kbd>⌘ K</kbd>'
$('#side-keys').innerHTML=icon('keys')
$('#side-keys').onclick=showShortcuts
const toggle=$('#sidebar-toggle')
toggle.innerHTML=icon('sidebar')
function sidebar(){
  const open=!rootElement.hasAttribute('data-rail')
  toggle.setAttribute('aria-expanded',String(open))
  toggle.setAttribute('aria-label',toggle.title=(open?'Collapse':'Expand')+' sidebar (⌘ B)')
}
sidebar()
toggle.onclick=()=>{storePreference('plaindesk:rail',String(rootElement.toggleAttribute('data-rail')));sidebar()}
$('.new-chat').onclick=e=>{
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  e.preventDefault()
  selectChat(null,snapshot?.chats || [])
  go('Chat')
  requestAnimationFrame(()=>$('#chat-draft')?.focus({preventScroll:true}))
}
const historyButton=$('#history-toggle')
historyButton.innerHTML=icon('Sessions')
function showHistory(open){
  document.body.classList.toggle('history-open',open)
  historyButton.setAttribute('aria-expanded',String(open))
  if(open)$('#recents .recent-search:not([hidden]) input, #recents .recent')?.focus()
}
historyButton.onclick=()=>showHistory(!document.body.classList.contains('history-open'))
document.addEventListener('click',e=>{if(!e.target.closest('#recents,#history-toggle'))showHistory(false)})
dragWindow()
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && document.body.classList.contains('history-open')){showHistory(false);historyButton.focus()}
})
$('#refresh').innerHTML=icon('refresh')
function navigate() {
  window.scrollTo(0,0)
  showHistory(false)
  const wanted=/^#chat\?open=([\w-]{8,64})$/.exec(location.hash)
  if(wanted){openAfterLoad=wanted[1];history.replaceState(null,'','#chat');if(snapshot)onState(snapshot)}
  const next=routes.find(k=>slug(k)===location.hash) || 'Chat'
  if(next!=='Chat'){leaveChat();openAfterLoad=null}
  page=next
  document.title=title(page)+' · Plaindesk'
  if(!['Tasks','Chat','Project mode','Memory'].includes(page))loadOverview()
  else overviewRequest++
  document.querySelectorAll('nav a[data-route]').forEach(a=>{
    const current=a.dataset.route===parent(page)
    a.classList.toggle('active',current)
    if(current)a.setAttribute('aria-current',a.dataset.route===page?'page':'true')
    else a.removeAttribute('aria-current')
  })
  const up=parent(page), back=$('#back')
  back.hidden=up===page
  back.href=slug(up)
  back.textContent=title(up)
  // Pages without live numbers do not need the clock and the refresh button.
  document.body.toggleAttribute('data-calm',[...menu,'Tasks','Memory'].includes(page))
  document.body.dataset.page=slug(page).slice(1)
  if(page!=='Chat' && snapshot)recents(snapshot.chats||[],esc)
  $('h1').textContent=title(page)
  $('#view').hidden=workspace(page,{esc,names,show,onState})
  $('#filters').innerHTML=page==='Sessions' ? `<input type="search" placeholder="Search projects, models, IDs or notes" aria-label="Search sessions"><select aria-label="Filter agent"><option value="">All agents</option>${Object.entries(names).map(([k,n])=>`<option value="${k}">${n}</option>`).join('')}</select><select id="period" aria-label="Updated within"><option value="">All dates</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select><select id="sort" aria-label="Sort sessions"><option value="updated">Newest first</option><option value="tokens">Most tokens</option><option value="project">Project A–Z</option></select><button id="notes-only" aria-pressed="false">With notes</button><button id="reset-filters">Reset</button>` : ''
  if(page==='Projects'){
    $('#filters').innerHTML='<input type="search" aria-label="Search folders" placeholder="Search folders">'
    $('#filters input').value=folderQuery
    $('#filters input').oninput=e=>{folderQuery=e.target.value;render()}
  }
  if(page==='Sessions'){
    const input=$('#filters input'), select=$('#filters select')
    $('#period').value=period
    $('#sort').value=order
    $('#period').onchange=e=>{period=e.target.value;render()}
    $('#sort').onchange=e=>{order=e.target.value;render()}
    $('#notes-only').setAttribute('aria-pressed',onlyNotes)
    $('#notes-only').onclick=e=>{onlyNotes=!onlyNotes;e.currentTarget.setAttribute('aria-pressed',onlyNotes);render()}
    $('#reset-filters').onclick=()=>search()
    input.value=query
    select.value=agent
    input.oninput=()=>{exactFolder='';query=input.value; render()}
    select.onchange=()=>{agent=select.value; render()}
  }
  render()
}
function search(q='',id='',folder=''){
  exactFolder=folder
  period='';order='updated';onlyNotes=false;query=q; agent=id; location.hash='sessions'; navigate(); $('#filters input').focus()
}
$('#search').onclick=()=>openPalette(commands())
const shortcuts=[['⌘ B','Toggle sidebar'],['⌘ K','Search chats, tasks and past sessions'],['⌘ ⇧ O','New chat'],['⌥ ↑  ⌥ ↓','Previous or next chat in the list'],['Esc','Stop a reply from the message box'],['/','Pick a skill at the start of a message'],['@','Find a file in the current folder'],['⌘ /','This list']]
function showShortcuts(){show('Keyboard shortcuts',`<dl class="shortcuts">${shortcuts.map(([k,v])=>`<dt><kbd>${k}</kbd></dt><dd>${v}</dd>`).join('')}</dl>`)}
document.onkeydown=e=>{
  const mod=e.metaKey||e.ctrlKey, k=e.key.toLowerCase()
  if(document.querySelector('dialog.palette[open]') || e.defaultPrevented || e.isComposing)return
  if(!dialog.open && mod && !e.shiftKey && k==='b' && matchMedia('(min-width:881px)').matches){e.preventDefault();toggle.click()}
  else if(!dialog.open && mod && !e.shiftKey && k==='k'){e.preventDefault();$('#search').click()}
  else if(!dialog.open && mod && e.shiftKey && k==='o'){e.preventDefault();$('.new-chat').click()}
  else if(mod && (e.key==='/'||e.code==='Slash')){e.preventDefault();if(!dialog.open)showShortcuts()}
  else if(!dialog.open && e.altKey && !mod && (e.key==='ArrowUp'||e.key==='ArrowDown') && page==='Chat'){
    // Move through the chat list, but not while the message box has text (there the keys move the cursor).
    const box=document.activeElement
    if(box && /^(TEXTAREA|INPUT)$/.test(box.tagName) && box.value) return
    const rows=[...document.querySelectorAll('#recents .recent')], at=rows.findIndex(r=>r.classList.contains('selected'))
    const next=rows[at<0?0:at+(e.key==='ArrowDown'?1:-1)]
    if(next){e.preventDefault();next.click();next.scrollIntoView({block:'nearest'})}
  }
}
window.onhashchange=()=>{navigate(); if(page==='Sessions') $('#filters input').focus()}
function activity(){
  const bins=Array.from({length:days},(_,i)=>{
    const d=new Date()
    d.setHours(0,0,0,0); d.setDate(d.getDate()-days+i+1)
    const start=+d, label=d.toLocaleDateString('en-US',{month:'short',day:'numeric'})
    const end=d.setDate(d.getDate()+1)
    const rows=data.sessions.filter(s=>s.updated>=start && s.updated<end)
    return {label,rows}
  })
  const total=bins.reduce((n,b)=>n+b.rows.length,0)
  const step=Math.max(1,Math.ceil(Math.max(...bins.map(b=>b.rows.length))/4))
  const keys=Object.keys(names).filter(k=>bins.some(b=>b.rows.some(r=>r.agent===k)))
  const bars=bins.map(({label,rows},i)=>{
    const title=label+' · '+rows.length+' sessions'
    let y=144
    const segments=keys.map(k=>{
      const n=rows.filter(r=>r.agent===k).length, h=n*36/step
      y-=h
      return `<rect x="22" y="${y}" width="36" height="${h}" fill="${colors[k]}"><title>${names[k]} · ${label} · ${n}</title></rect>`
    }).join('')
    return `<g transform="translate(${i*560/days} 0) scale(${7/days} 1)" aria-label="${title}">${segments}</g>`
  }).join('')
  return `<section class="activity"><div class="row"><h2>Session activity</h2><select id="days" aria-label="Activity period">${[7,14,30].map(n=>`<option value="${n}" ${n===days?'selected':''}>Last ${n} days</option>`).join('')}</select></div>
    <div class="total"><strong>${total}</strong> sessions</div>
    <svg class="graph" viewBox="0 -10 600 184" role="img" aria-label="Sessions by last update date">
    ${[0,1,2,3,4].map(i=>`<text x="0" y="${148-i*36}">${i*step}</text><path d="M32 ${144-i*36}h568" stroke="#e9ebef" stroke-dasharray="4 3"/>`).join('')}
    <g transform="translate(32 0)">${bars}</g>
    ${bins.map((b,i)=>i%Math.ceil(days/7)?'':`<text x="${32+(i+.5)*560/days}" y="168" text-anchor="middle">${b.label}</text>`).join('')}</svg>
    <div class="legend">${keys.map(k=>`<span class="${k}">${names[k]}</span>`).join('')}</div></section>`
}
function agents(){
  return `<section><div class="row"><h2>Agents</h2><span class="muted">${data.agents.filter(a=>a.installed).length} installed</span></div>
  ${data.agents.map(a=>`<button class="agent" data-agent="${a.id}">${logo(a.id)}<b>${names[a.id]}<small>${data.sessions.filter(s=>s.agent===a.id).length} recent sessions</small></b><span class="badge ${a.running?'green':''}">${a.running?'Running':a.installed?'Installed':'Missing'}</span>${icon('right')}</button>`).join('')}</section>`
}
function table(rows,home){
  return `<section class="table"><div class="row"><h2>${home?'Recent sessions':rows.length+' sessions'}</h2>${home?`<a href="#sessions">View all ${icon('arrow')}</a>`:''}</div>
  <div class="scroll"><table><thead><tr><th>Project</th><th>Agent</th><th>Model</th><th title="Codex cumulative usage or latest message usage for other agents">Reported tokens</th><th>Last updated</th><th></th></tr></thead>
  <tbody>${rows.map(s=>`<tr data-session="${esc(s.id)}"><td class="${noteFor(s.id)?'has-note':''}"><button>${icon('Projects')}${esc(s.project)}</button></td><td><span>${logo(s.agent)}${names[s.agent]}</span></td><td>${esc(s.model||'—')}</td><td>${count(s.tokens)}</td><td>${date(s.updated)}</td><td>${icon('right')}</td></tr>`).join('')}</tbody></table></div>
  ${rows.length?'':'<p>No sessions found. Try a different search or start working with an agent.</p>'}</section>`
}
// Settings: marks the part you are looking at in the list beside it.
let partHeld=0
function markPart(picked){
  const list=[...document.querySelectorAll('.settings-nav button')]
  if(!list.length||(!picked&&Date.now()<partHeld))return
  const end=innerHeight+scrollY>=document.documentElement.scrollHeight-2 && scrollY>0
  const parts=list.map(b=>[b,$('#'+b.dataset.part).getBoundingClientRect().top]).sort((a,b)=>a[1]-b[1])
  const now=picked?.dataset?[picked]:scrollY<=0?parts[0]:end?parts.at(-1):parts.findLast(([,top])=>top<140)||parts[0]
  list.forEach(b=>b===now[0]?b.setAttribute('aria-current','true'):b.removeAttribute('aria-current'))
}
addEventListener('scroll',()=>markPart(),{passive:true})
let sharing=[], sharedModels=''
function drawSettings(){
  const failed=!snapshot && overview===null
  const key=JSON.stringify([failed,snapshot && assistants(snapshot),snapshot?.projects,snapshot?.models,snapshot?.connections,snapshot?.tools])
  if(!$('#settings-page')){
    $('#view').innerHTML=settingsHtml(snapshot,esc,interval,failed)
    manageSkills($('#assistant-skills'),esc)
    configureProvider($('#compatible'))
    sharing=['remote','telegram','slack','discord'].map(name=>configureSharing($(name==='remote'?'#remote':'#bot-'+name),()=>snapshot?.models||[],name))
    sharedModels=String(snapshot?.models||[])
    $('#show-keys').onclick=showShortcuts
    for(const key of ['accent','width','text','font']){
      const choice=$('#'+key+'-choice')
      choice.querySelector('[value="'+rootElement.dataset[key]+'"]').checked=true
      choice.onchange=e=>{
        rootElement.dataset[key]=e.target.value
        storePreference('plaindesk:'+key,e.target.value)
      }
    }
    document.querySelectorAll('.settings-nav button').forEach(b=>b.onclick=()=>{
      const part=$('#'+b.dataset.part), fold=part.querySelector(':scope>details')
      if(fold)fold.open=true
      markPart(b); partHeld=Date.now()+900 // the last parts cannot reach the top, so the click decides
      part.scrollIntoView({block:'start',behavior:rootElement.hasAttribute('data-quiet')||matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
    })
    document.querySelector('#theme input[value="'+rootElement.dataset.theme+'"]').checked=true
    $('#theme').onchange=e=>{
      if(e.target.name!=='theme')return
      rootElement.dataset.theme=e.target.value
      storePreference('plaindesk:theme',e.target.value)
    }
    $('#quiet').checked=rootElement.hasAttribute('data-quiet')
    $('#quiet').onchange=e=>{rootElement.toggleAttribute('data-quiet',e.target.checked);storePreference('plaindesk:quiet',String(e.target.checked))}
    $('#interval').onchange=e=>{interval=Number(e.target.value);storePreference('poll',interval);schedule()}
  }else if($('#settings-page').dataset.key===key)return
  else $('#your-ais').innerHTML=aiSection(snapshot,esc,failed)
  if($('#your-ais .badge.green'))$('#settings-page').prepend($('.preferences'))
  else $('#settings-page').prepend($('#your-ais'))
  markPart()
  const retry=$('#retry-setup')
  if(retry)retry.onclick=async()=>{retry.disabled=true;retry.textContent='Checking…';await loadOverview();retry.disabled=false;retry.textContent='Try again'}
  $('#settings-page').dataset.key=key
  if(sharedModels!==String(snapshot?.models||[])){sharedModels=String(snapshot?.models||[]);for(const again of sharing)again()}
  bindSetup($('#your-ais'),loadOverview)
  const list=$('#connections'), form=$('#connect-tool')
  list.replaceChildren()
  async function connection(op,name,port){
    const consent=op==='enable' && confirm('Allow Claude agents to connect to '+name+'? This server may change files or share information online. Only forwarded requests show an approval here.')
    if(op==='enable'&&!consent)return
    try{
      const response=await fetch('/api/workspace',{method:'POST',headers:{'X-Plaindesk':'1','Content-Type':'application/json'},body:JSON.stringify({type:'connection',op,name,port,consent})})
      const result=await response.json()
      if(!response.ok)throw Error(result.error)
      onState(result)
      if(page==='Settings'){drawSettings();$('#connections').closest('details').open=true}
    }catch(error){list.nextElementSibling.textContent=error.message}
  }
  form.onsubmit=event=>{event.preventDefault();connection('add',form.elements.label.value,Number(form.elements.port.value))}
  for(const item of snapshot?.connections||[]){
    const row=document.createElement('p')
    row.textContent=item.name+' · port '+item.port+' · Claude Agent '+(item.enabled?'enabled':'off')+' · All other AIs off '
    for(const op of [item.enabled?'disable':'enable','remove']){
      const button=document.createElement('button')
      button.textContent=op[0].toUpperCase()+op.slice(1)
      button.onclick=()=>connection(op,item.name)
      row.append(button)
    }
    list.append(row)
  }
  const tools=snapshot?.tools || [], panel=$('#tool-policy')
  panel.innerHTML=tools.map((tool,index)=>`<p><b>${esc(tool.name.slice(5).replace('__',' · '))}</b> · ${tool.blocked?'Blocked':'Ask each time'} <button class="secondary" data-tool="${index}">${tool.blocked?'Ask each time':'Block'}</button></p>`).join('') || 'No tool requests seen yet.'
  panel.querySelectorAll('button').forEach(button=>button.onclick=async()=>{
    const tool=tools[button.dataset.tool]
    button.disabled=true
    try{
      const response=await fetch('/api/workspace',{method:'POST',headers:{'X-Plaindesk':'1','Content-Type':'application/json'},body:JSON.stringify({type:'toolPolicy',name:tool.name,blocked:!tool.blocked})})
      if(!response.ok)throw Error()
      onState(await response.json())
      if(page==='Settings')drawSettings()
    }catch{panel.nextElementSibling.textContent='Could not update that tool. Try again.'}
    finally{button.disabled=false}
  })
}
const repeatChat = watchSchedules(() => snapshot, esc)
document.addEventListener('plaindesk:repeat', event => repeatChat(event.detail))
function render(){
  if(page==='Settings')return drawSettings()
  if($('#view').hidden)return
  if(!data){
    $('#view').innerHTML=$('#status').classList.contains('offline')
      ? '<section class="unavailable"><p role="status">Couldn’t open this page. Check that Plaindesk is running.</p><button id="retry-status">Try again</button></section>'
      : '<p class="opening" role="status">Opening page…</p>'
    const retry=$('#retry-status')
    if(retry)retry.onclick=async()=>{retry.disabled=true;await refresh();retry.disabled=false}
    return
  }
  const rows=data.sessions
  let html
  if(page==='Overview')html='<section class="welcome"><div><h2>Start something</h2><p>What is running, what needs your review, and your recent work are below.</p></div><div class="row"><a class="secondary" href="#chat">Chat</a><a class="secondary" href="#tasks">Quick job</a><a class="primary" href="#project-mode">Start a project</a></div></section><div id="overview-counts">'+summary()+'</div><div id="hub"></div><div class="grid">'+activity()+agents()+'</div>'+table(rows.slice(0,6),true)
  if(page==='Agents')html=agents()+'<p>Running means a matching process was found. Select an agent for details.</p>'
  if(page==='Sessions'){
    const filtered=rows.filter(s=>(!exactFolder||s.project===exactFolder)&&(!agent||s.agent===agent)&&(!period||s.updated>=Date.now()-Number(period)*86400000)&&(!onlyNotes||noteFor(s.id).trim())&&[s.id,s.model,s.project,names[s.agent],noteFor(s.id)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    filtered.sort((a,b)=>order==='project'?a.project.localeCompare(b.project):order==='tokens'?(b.tokens??-1)-(a.tokens??-1):b.updated-a.updated)
    html=table(filtered)
  }
  if(page==='Projects'){
    const groups=Map.groupBy(rows.filter(s=>s.project.toLowerCase().includes(folderQuery.trim().toLowerCase())),s=>s.project)
    html='<section><div class="row"><h2>Folders</h2></div>'+Array.from(groups,([name,list])=>`<button class="agent" data-project="${esc(name)}">${icon('Projects')}<b>${esc(name)}<small>${[...new Set(list.map(s=>names[s.agent]))].join(' · ')}</small></b><small class="folder-info">${date(Math.max(...list.map(s=>s.updated)))}</small>${list.length} session${list.length===1?'':'s'} ${icon('right')}</button>`).join('')+(groups.size?'':folderQuery?'<p>No matching folders.</p>':'<p>No projects yet. They appear here once Codex or Claude Code has worked in a folder.</p>')+'</section>'
  }
  if(page==='Git'){
    if(!$('#git'))$('#view').innerHTML='<div id="git"></div>'
    // Loaded only when opened, so the rest of the page works even if the server is older than these files.
    return import('./git.js').then(m=>m.renderGit($('#git'))).catch(()=>{$('#git').innerHTML='<p>The Git page needs Plaindesk to restart first.</p>'})
  }
  if(page==='Usage'){
    if(!$('#usage'))$('#view').innerHTML='<div id="usage"></div>'
    return renderUsage($('#usage'))
  }
  $('#view').innerHTML=html
  if(page==='Overview')drawHub()
  if($('#days'))$('#days').onchange=e=>{days=Number(e.target.value);render()}
}
dialog.onclose=()=>render()
function show(title,html){
  $('#details').innerHTML=`<div class="row"><h2 id="title">${esc(title)}</h2><button aria-label="Close" id="close">${icon('close')}</button></div>${html}`
  dialog.setAttribute('aria-labelledby','title')
  $('#close').onclick=()=>dialog.close()
  dialog.showModal()
}
$('#view').onclick=e=>{
  const target=e.target.closest('[data-agent],[data-project],[data-session]')
  if(!target)return
  const {agent:id,project,session}=target.dataset
  if(project)return search(project,'',project)
  if(id){
    const a=data.agents.find(x=>x.id===id)
    show(names[id],`<p>${a.installed?'Command-line tool found.':'Command-line tool not found.'} ${a.running?'It appears to be running.':'It does not appear to be running.'} Some processes running through Node may not be detected.</p>`+
      (id==='ollama'?'<p>Pick Ollama in Chat or Projects to use it.</p>':'<button class="primary" id="browse">Browse sessions</button>'))
    const tasks=document.createElement('button')
    tasks.textContent='Open Quick job →'
    tasks.onclick=()=>{dialog.close();location.hash='tasks'}
    $('#details').append(tasks)
    if($('#browse'))$('#browse').onclick=()=>{dialog.close(); search('',id)}
    return
  }
  openSession(session)
}
async function openSession(session,found){
  let s=data?.sessions.find(r=>r.id===session)
  // A session found by search can be newer than the last list: load the list again before giving up.
  if(!s){await refresh();s=data?.sessions.find(r=>r.id===session)}
  if(!s){
    if(typeof found==='string'&&found)show('Session',`<p class="found">Found: ${esc(found)}</p><p>This session is not in the list yet. Refresh in a moment and open it from Past sessions.</p>`)
    return
  }
  const key='note:'+session
  const fields={'Agent':names[s.agent],Model:s.model||'—',Started:date(s.started),Updated:date(s.updated),'Reported tokens':count(s.tokens),'Local ID':session}
  show(s.project,`${typeof found==='string'&&found?`<p class="found">Found in this session: ${esc(found)}</p>`:''}<dl>${Object.entries(fields).map(([k,v])=>`<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <p>${s.agent==='codex'?'Latest observed cumulative token count.':'Latest observed message usage, excluding separate cache fields.'} Bounded log reads can miss updates.</p>
    <label>Handoff note<textarea placeholder="What changed? What should the next agent do?"></textarea></label>
    <div class="row"><small id="saved">Stored locally</small>${['claude','codex'].includes(s.agent)?'<button id="continue">Continue in a chat</button>':''}<button class="primary" id="copy">Copy handoff</button></div>`)
  // Pick this session up in Chat: the tool resumes it and remembers everything said there.
  if($('#continue'))$('#continue').onclick=async()=>{
    $('#continue').disabled=true
    try{
      const res=await fetch('/api/workspace',{method:'POST',headers:{'X-Plaindesk':'1','Content-Type':'application/json'},body:JSON.stringify({type:'continueSession',id:session,title:s.project})})
      const body=await res.json()
      if(!res.ok)throw Error(body.error||'Could not continue this session.')
      onState(body)
      dialog.close(); selectChat(body.chatId,body.chats); go('Chat')
    }catch(err){$('#saved').textContent=err.message;$('#continue').disabled=false}
  }
  const note=$('dialog textarea')
  note.value=noteFor(session)
  note.oninput=()=>{try{if(note.value)localStorage.setItem(key,note.value);else localStorage.removeItem(key);$('#saved').textContent='Saved locally'}catch{$('#saved').textContent='Could not save'}}
  $('#copy').onclick=async()=>{
    const ok=await copyText([s.project,names[s.agent],date(s.updated)].join(' · ')+'\n'+note.value)
    $('#saved').textContent=ok?'Copied':'Select and copy the note manually'
  }
}
let timer
function schedule(){
  clearTimeout(timer)
  if(interval)timer=setTimeout(refresh,interval*1000)
}
async function refresh(){
  if(loading)return
  loading=true
  if($('#workspace').hidden && data)loadOverview()
  $('#refresh').disabled=true
  try{
    const response=await fetch('/api/status',{headers:{'X-Plaindesk':'1'},signal:AbortSignal.timeout(12000)})
    if(!response.ok)throw Error()
    data=await response.json()
    if(!dialog.open){
      const active = document.activeElement
      const focus = active.id==='days' ? '#days' : null
      if(focus || active.id==='retry-status' || !$('#view').contains(active)){
        render()
        if(focus)$(focus)?.focus({preventScroll:true})
      }
    }
    $('#status').className='online'
    $('#status').textContent='Updated '+new Date(data.updated).toLocaleTimeString()
  }catch{
    $('#status').className='offline'
    $('#status').textContent='Connection lost. Try refreshing.'
    if(!data)render()
  }finally{loading=false;$('#refresh').disabled=false;schedule()}
}
$('#refresh').onclick=()=>{refresh();if($('#view').hidden)workspace(page,{esc,names,show,onState})}
navigate()
refresh()
