// Usage page: plan limits and how much each tool was used today and in the last 7 days.
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const day = ms => new Date(ms).toLocaleDateString('en-CA')
const time = ms => new Date(ms).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit'})
const ago = (ms,now) => { const m=Math.round((now-ms)/60000); return m<1?'just now':m<60?m+' min ago':m<1440?Math.round(m/60)+' h ago':Math.round(m/1440)+' days ago' }
const big = n => n==null?'—':n>=1e6?(n/1e6).toFixed(1)+' M':n>=1e4?Math.round(n/1e3)+' K':n.toLocaleString()
const one = {replies:'reply',runs:'run'}
const count = (n,unit) => n.toLocaleString()+' '+(n===1?one[unit]||unit:unit)
// Name a limit window by its length, as the tool reports it.
const windowName = (w,fallback) => { const m=w?.minutes; if(!m)return fallback; if(m%1440===0)return m===10080?'Weekly window':m/1440+'-day window'; return m%60===0?m/60+'-hour window':m+'-minute window' }
const names = {claude:'Claude Code',codex:'Codex',gemini:'Gemini',ollama:'Local model'}
let last=null, loaded=0, busy=false, note=''

async function load(){
  const res=await fetch('/api/usage',{headers:{'X-Plaindesk':'1'},signal:AbortSignal.timeout(30000)})
  if(!res.ok)throw Error('Usage is unavailable right now.')
  const data=await res.json()
  if(!data?.local?.claude?.days || !data.local.codex?.days)throw Error('Usage data is incomplete. Try refreshing.')
  last=data
  loaded=Date.now()
}

function meter(label, w, now){
  if(!w)return ''
  const pct=Math.round(w.used*100)
  const reset=w.resetsAt?(w.resetsAt<=now?'Has reset since this reading':'Resets '+time(w.resetsAt)):''
  return `<div class="meter-row"><div class="row"><span>${label}</span><b>${pct}% used</b></div>
    <div class="meter${pct>=80?' high':''}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(label)}"><span data-pct="${Math.min(100,Math.max(0,pct))}"></span></div>
    <small>${esc(reset)}</small></div>`
}

function limits(now){
  const c=last.own?.claude, x=last.local.codex.limits
  return `<section class="usage-limits"><h2>Plan limits</h2><p>How much of each plan's time windows is used up. When a window is full, that tool stops until it resets.</p><div class="usage-grid">
    <div class="usage-card"><h3>Claude Code</h3>${c?meter('5-hour window',c.short,now)+meter('Weekly window',c.week,now)+`<small>Reading from ${ago(c.at,now)}, taken during an Plaindesk run.</small>`:'<p>No reading yet. Claude reports this during a run started from Plaindesk.</p>'}
      <div class="row"><button id="check-claude" ${busy?'disabled':''}>${busy?'Checking…':'Check now'}</button><small>Sends one tiny request to Claude (Haiku when available).</small></div></div>
    <div class="usage-card"><h3>Codex${x?.plan?' · '+esc(x.plan[0].toUpperCase()+x.plan.slice(1))+' plan':''}</h3>${x?meter(windowName(x.short,'5-hour window'),x.short,now)+meter(windowName(x.week,'Weekly window'),x.week,now)+`<small>Reading from ${ago(x.at,now)}, from Codex's own log.</small>`:'<p>No reading in the last 8 days of Codex logs.</p>'}</div>
  </div>${note?`<p role="status">${esc(note)}</p>`:''}</section>`
}

function table(now){
  const today=day(now), week=new Set(Array.from({length:7},(_,i)=>day(now-i*86400000)))
  const sum=(days,keep)=>Object.entries(days).filter(([d])=>keep(d)).reduce((a,[,v])=>({replies:a.replies+v.replies,tokens:a.tokens+v.tokens}),{replies:0,tokens:0})
  const rows=[]
  for(const tool of ['claude','codex']){
    const days=last.local[tool].days
    rows.push([names[tool]+' outside Plaindesk','replies',sum(days,d=>d===today),sum(days,d=>week.has(d))])
  }
  const own=last.own?.runs||[]
  for(const tool of ['claude','codex','gemini','ollama']){
    const pick=keep=>{const list=own.filter(r=>r.agent===tool&&keep(day(r.at)));const known=list.filter(r=>r.tokens!=null);return {replies:list.length,tokens:known.length?known.reduce((n,r)=>n+r.tokens,0):null}}
    const t=pick(d=>d===today), w=pick(d=>week.has(d))
    if(w.replies)rows.push([names[tool]+' in Plaindesk','runs',t,w])
  }
  return `<section><h2>Today and the last 7 days</h2><table class="usage-table"><thead><tr><th>Tool</th><th>Today</th><th>Tokens today</th><th>Last 7 days</th><th>Tokens, 7 days</th></tr></thead><tbody>
    ${rows.map(([name,unit,t,w])=>`<tr><td>${esc(name)}</td><td>${count(t.replies,unit)}</td><td>${big(t.tokens)}</td><td>${count(w.replies,unit)}</td><td>${big(w.tokens)}</td></tr>`).join('')}
    </tbody></table>
    <p class="usage-note">Counted from the logs Claude Code and Codex keep on this Mac (${last.local.claude.files+last.local.codex.files} files changed in the last 8 days), plus the runs Plaindesk started. Use on other computers or on the websites is not included. Tokens are the new text sent and written; text the tool re-reads from its cache is not counted. The local model has no usage limit. Gemini keeps no log here, so only its Plaindesk runs are counted.</p></section>`
}

function draw(root){
  if(!last){root.innerHTML='<p class="opening" role="status">Reading usage…</p>';return}
  const now=Date.now()
  root.innerHTML=limits(now)+table(now)
  for(const bar of root.querySelectorAll('[data-pct]'))bar.style.width=bar.dataset.pct+'%'
  root.querySelector('#check-claude').onclick=async()=>{
    busy=true; note=''; draw(root)
    try{
      const res=await fetch('/api/workspace',{method:'POST',headers:{'X-Plaindesk':'1','Content-Type':'application/json'},body:JSON.stringify({type:'checkClaude'})})
      const body=await res.json()
      if(!res.ok)note=body.error||'Could not check Claude.'
      await load()
      if(res.ok && !last.own?.claude)note='Claude answered but sent no limit reading.'
    }catch{note='Could not check Claude.'}
    busy=false; draw(root)
  }
}

export async function renderUsage(root){
  draw(root)
  if(Date.now()-loaded<15000)return
  try{await load()}catch(e){
    if(!last){
      root.innerHTML=`<section><p role="status">${esc(e.message)}</p><button id="retry-usage">Try again</button></section>`
      root.querySelector('#retry-usage').onclick=()=>renderUsage(root)
      return
    }
    note='Couldn’t refresh usage. Showing the last reading.'
  }
  if(root.isConnected)draw(root)
}
