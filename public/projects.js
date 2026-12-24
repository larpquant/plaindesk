// Project mode: give a goal, review the lead's step plan, then approve each step's changes.
import { savedDrafts } from './drafts.js'
import { bestAssistant, setupHtml, bindSetup, copyText } from './setup.js'
import { choiceHtml, bindChoice, choiceValues, choiceButton, jobModel } from './job-choice.js'
const kept = savedDrafts('project-draft')
// `agent` stays empty until you pick one: the page then uses the first AI that works.
let selected, filter = 'all', form = { agent:'', workers:[], goal: kept.get('goal'), project: '', model: '', size: 3, check: 'node-check' }, pending = false, moreOpen = false
const agents = { ollama:'Ollama', claude:'Claude Code', codex:'Codex' }
const roles = ['Implementation', 'Edge cases', 'Verification']

export function teamBoard(steps, esc) {
  if (!steps?.length) return ''
  let number = 0
  return `<ol class="assignment-board" aria-label="Team tasks">${steps.map((step,index) => {
    const role = step.role === 'plan' ? 'Lead' : step.role === 'worker' ? 'Helper ' + ++number : 'Lead'
    const job = step.role === 'plan' ? 'Divide the work' : step.role === 'lead' ? 'Check the findings and prepare the result' : step.assignment || 'Waiting for an assignment'
    return `<li><b>${role} · ${esc(agents[step.agent] || step.agent)}</b><span class="badge s-${esc(step.status)}">${esc(step.status)}</span>
      ${step.files?.length ? '<p>Shared files · ' + step.files.map(esc).join(', ') + '</p>' : ''}
      ${step.attempt ? '<small>Read only · Attempt ' + step.attempt + '</small>' : ''}
      ${step.attempt && step.status === 'running' ? `<div>${step.review ? 'Review before handoff' : `<button data-helper="review" data-index="${index}">Review before handoff</button>`} <button data-helper="retry" data-index="${index}">Restart helper</button> <button data-helper="stop" data-index="${index}">Stop helper</button></div>` : ''}
      ${step.attempt && step.status === 'review' ? `<pre>${esc(step.output)}</pre><button data-helper="accept" data-index="${index}">Send to lead</button> <button data-helper="discard" data-index="${index}">Withhold</button>` : ''}
      <p>${esc(job)}</p>${step.fallback ? '<small>Using standard assignments instead.</small>' : ''}
      ${step.status === 'failed' && step.output ? `<p>${esc(step.output)}</p>` : ''}</li>`
  }).join('')}</ol>`
}
const edits = new Map(), sources = new Map(), retryText = new Map()
const stepLabel = { planned: 'Planned', working: 'Working', review: 'Needs your yes', done: 'Done', skipped: 'Skipped', failed: 'Failed', cancelled: 'Stopped' }
const planLabel = { planning: 'Planning', ready: 'Plan ready', working: 'Working', paused: 'Paused', done: 'Finished', stopped: 'Stopped', failed: 'Planning failed' }
export const checks = { 'node-check': 'Look for simple mistakes', 'node-test': 'Run the JavaScript tests', 'python-test': 'Run the Python tests', 'python-check': 'Look for Python mistakes', 'none': 'No check' }
// Three to choose from. JavaScript and Python files are always looked over, so the last two only name older jobs.
export const checkOptions = chosen => Object.entries(checks).filter(([k], i) => i < 3 || k === chosen).map(([k, v]) => `<option value="${k}" ${k === chosen ? 'selected' : ''}>${v}</option>`).join('')
// Whole examples to click, so the first project needs no typing.
const examples = [
  ['A page about my pet', 'Make a one-page website about my cat. Show a big title, a short story about her and a list of her favorite things. Use friendly colors.'],
  ['A quiz game', 'Make a quiz game that runs in the browser. Ask 5 questions about animals, say if each answer was right, and show the score at the end.'],
  ['A to-do list', 'Make a to-do list page. I can add things, tick them off and delete them. Remember the list when I come back.']
]

export function prefillProject(values) {
  if (form.goal.trim() && form.goal !== values.goal && !confirm('Replace your unsent project goal?')) return false
  selected = null
  filter = 'all'
  form = { ...form, web:false, claudeLogin:false, cloudChoices:{}, ...values, agent: Object.hasOwn(agents, values.agent) ? values.agent : '',
    workers: (values.workers || []).filter(id => Object.hasOwn(agents, id)).slice(0,3), goal: String(values.goal || '').slice(0, 4000) }
  kept.set('goal', form.goal)
}

async function loadSources(project) {
  if (sources.has(project)) return sources.get(project)
  const files = fetch('/api/sources?project=' + encodeURIComponent(project), { headers: { 'X-Plaindesk': '1' } }).then(r => r.ok ? r.json() : { files: [] }).then(r => r.files || []).catch(() => [])
  sources.set(project, files)
  return files
}

export function projects(root, state, helpers) {
  const { esc, sync, latest, openTask, renderLogs } = helpers
  const plans = state.plans || [], models = state.models || [], folders = state.projects || []
  // On first visit open the newest unfinished project, so a step waiting for review is not missed.
  if (selected === undefined) selected = plans.find(p => ['planning', 'ready', 'working', 'paused'].includes(p.status))?.id ?? null
  const plan = plans.find(p => p.id === selected)
  if (!form.agent) form.agent = bestAssistant(state, Object.keys(agents)) || ''
  if (!form.project || !folders.includes(form.project)) form.project = folders[0] || ''
  if (!form.model || !models.includes(form.model)) form.model = models.includes(state.model) ? state.model : models[0] || ''
  const task = plan && state.tasks.find(t => t.id === plan.steps[plan.current]?.taskId)
  // Redraw only when something visible changed, so typing and scrolling are not interrupted.
  const key = JSON.stringify([selected, plans.map(p => [p.id, p.status, p.current, p.error, p.steps.map(s => s.status + s.taskId)]), models, folders, state.providers, state.cloud, task?.steps?.map(s => [s.status,s.attempt,s.review]), task?.status, (task?.logs || []).reduce((n, l) => n + l.text.length, 0)])
  if (root.dataset.key === key && root.querySelector('.project-layout')) return
  root.dataset.key = key
  const active = document.activeElement, focus = root.contains(active) ? active.id : '', start = active?.selectionStart
  const option = (value, chosen, label = value) => `<option value="${esc(value)}" ${value === chosen ? 'selected' : ''}>${esc(label)}</option>`
  const resolved = steps => steps.filter(s => ['done','skipped'].includes(s.status)).length
  const visible = plans.filter(p => filter === 'all' || (filter === 'active' ? ['planning', 'ready', 'working', 'paused'].includes(p.status) : ['done', 'stopped', 'failed'].includes(p.status)))
  const list = visible.length ? visible.map(p => `<button type="button" class="project-item ${p.id === selected ? 'selected' : ''}" data-plan="${esc(p.id)}"><span>${esc(p.goal.slice(0, 70))}</span><small>${esc(state.folderLabels?.[p.project] || p.project.split("/").pop())} · ${p.steps.some(s=>s.status==="review")?"Needs your yes":esc(planLabel[p.status] || p.status)} · ${resolved(p.steps)}/${p.steps.length || p.size} steps</small></button>`).join('') : `<p class="project-empty">${plans.length ? 'No matching projects.' : 'Your saved plans will appear here.'}</p>`
  const available = id => id === 'ollama' ? models.length > 0 : Boolean(state.providers?.[id])
  const team = [form.agent, ...form.workers]
  const ready = team.every(available) && !!form.project
  let body
  if (!plan) {
    const choices = chosen => Object.entries(agents).map(([id,name]) => option(id, chosen, name + (available(id) ? '' : ' · unavailable'))).join('')
    body = !Object.keys(agents).some(available) ? `<div class="project-body"><h2>First, add an AI</h2><p>Projects work with Ollama, Claude or Codex. You only do this once.</p>${setupHtml(state, esc)}</div>`
    : `<form class="project-form" id="plan-form">
      <label class="big-box"><span>What would you like to build?</span><textarea id="goal" rows="5" maxlength="4000" placeholder="Describe the goal, who it’s for, and what a good result looks like…">${esc(form.goal)}</textarea></label>
      <div class="starters" aria-label="Examples">${examples.map(([name], i) => `<button type="button" data-example="${i}">${esc(name)}</button>`).join('')}</div>
      <div class="project-fields job-config"><label>Folder<select id="plan-folder">${folders.map(f => option(f, form.project, state.folderLabels?.[f] || f.split('/').pop() || f)).join('')}</select></label>
        ${state.canPickFolder ? '<button type="button" class="secondary" id="add-folder">Add a folder</button>' : ''}
        ${choiceButton(state, form.agent, form.cloudChoices?.[form.agent], form.model, esc, 'plan')}</div>
      ${!folders.length ? '<p class="project-next">Add a folder first. Your files are saved there.</p>' : !ready ? '<p class="project-next">One of the AIs you picked is not ready. Choose another under “More options”.</p>' : ''}
      <div id="notice" role="alert"></div>
      <div class="row"><small>${esc(agents[form.agent] || 'The AI')} will draft a plan. You review each change before it’s saved.</small><button class="primary" type="submit" ${pending || !ready || !form.goal.trim() ? 'disabled' : ''}>Make a plan</button></div>
      <details class="more-box" id="plan-options" ${moreOpen ? 'open' : ''}><summary>More options</summary>
        <div class="project-fields"><label>AI<select id="plan-lead">${choices(form.agent)}</select></label>
          ${choiceHtml(state, form.agent, (form.cloudChoices ||= {})[form.agent], esc, 'plan')}
          ${team.includes('ollama') ? `<label>Ollama model<select id="plan-model">${models.length ? models.map(m => option(m, form.model)).join('') : '<option value="">None yet</option>'}</select></label>` : ''}
          <label>Steps in the plan<select id="plan-size">${[1, 2, 3, 4, 5].map(n => option(String(n), String(form.size))).join('')}</select></label>
          <label>After each step<select id="plan-check">${checkOptions(form.check)}</select></label></div>
        ${team.some(a=>a==='claude'||a==='codex') ? `<label class="check"><input type="checkbox" id="plan-web" ${form.web?'checked':''}>Let it look things up online</label>` : ''}
        <section class="plan-team" aria-label="Helpers">
          <div class="quick-tools"><b>${form.workers.length ? form.workers.length + (form.workers.length === 1 ? ' helper' : ' helpers') : 'No helpers'}</b>
            ${available('claude') && available('codex') ? '<button type="button" id="plan-duo">Claude + Codex</button>' : ''}
            <button type="button" id="add-helper" ${form.workers.length >= 3 ? 'disabled' : ''}>Add a helper</button></div>
          ${form.workers.map((id,i) => `<div class="helper-line"><label for="helper-${i}">${roles[i]}</label><select id="helper-${i}" data-helper="${i}">${choices(id)}</select><button type="button" aria-label="Remove helper ${i+1}" data-drop="${i}">Remove</button></div>`).join('')}
          ${team.includes('claude') ? `<div class="helper-line"><label for="claude-login">Claude access</label><select id="claude-login">${option('default',form.claudeLogin?'login':'default','Normal') + option('login',form.claudeLogin?'login':'default','Claude login · ignore API keys from the terminal')}</select></div>` : ''}
          <small>${form.workers.length ? 'Helpers check each file at the same time. The main AI combines what they find.' : 'Up to three other AIs can check each step.'}</small>
        </section>
        <small>${team.some(id=>id!=='ollama') ? 'Claude and Codex can read this folder and send its text to their makers, using your account.' : 'Everything stays on this computer.'} Each step can change up to 4 text files of 128 KB or less.</small>
      </details>
      <p class="aside-link">Just one task? <a href="#tasks">Start a quick job ↗</a></p>
    </form>`
  } else {
    const draft = plan.status === 'ready' ? (edits.get(plan.id) || plan.steps.map(s => ({ text: s.text, files: s.files.join(', ') }))) : null
    if (draft) edits.set(plan.id, draft)
    const steps = draft
      ? draft.map((s, i) => `<li class="plan-step"><div class="row"><b>Step ${i + 1}</b>${draft.length > 1 ? `<button type="button" aria-label="Move step ${i+1} up" data-move="${i}" data-by="-1" ${i?'':'disabled'}>↑</button><button type="button" aria-label="Move step ${i+1} down" data-move="${i}" data-by="1" ${i===draft.length-1?'disabled':''}>↓</button><button type="button" data-remove="${i}">Remove</button>` : ''}</div>
          <textarea data-text="${i}" rows="2" maxlength="2000" aria-label="Step ${i + 1} description">${esc(s.text)}</textarea>
          <input data-files="${i}" list="plan-files" aria-label="Step ${i + 1} files" placeholder="Files to change, e.g. src/app.js, src/util.js" value="${esc(s.files)}"></li>`).join('')
      : plan.steps.map((s, i) => `<li class="plan-step ${i === plan.current && ['working', 'paused'].includes(plan.status) ? 'current' : ''}"><div class="row"><span class="step-text"><b>Step ${i + 1}</b> ${esc(s.text)}</span><span class="badge s-${esc(s.status)}">${esc(stepLabel[s.status] || s.status)}</span></div><small>${esc(s.files.join(', ') || 'No files')}</small>
          ${s.taskId && s.status === 'review' ? `<button class="primary" type="button" data-task="${esc(s.taskId)}">See the changes</button>` : s.taskId ? `<button type="button" data-task="${esc(s.taskId)}">Details</button>` : ''}</li>`).join('')
    const actions = {
      planning: '<button type="button" id="plan-stop">Stop</button>',
      ready: '<button type="button" id="plan-delete">Delete</button><button type="button" id="plan-add" ' + (draft?.length >= 5 ? 'disabled' : '') + '>Add step</button><button type="button" id="plan-save">Save plan</button><button class="primary" type="button" id="plan-start">Looks good, start</button>',
      working: '<button type="button" id="plan-stop">Stop project</button>',
      paused: '<button type="button" id="plan-stop">Stop project</button><button type="button" id="plan-skip">Skip this step</button><button class="primary" type="button" id="plan-retry">Try this step again</button>'
    }[plan.status] || '<button type="button" id="plan-delete">Delete</button><button type="button" id="plan-again">Use goal for a new project</button>'
    const note = {
      planning: agents[plan.agent || 'ollama'] + ' is looking at your folder and writing a plan.',
      ready: 'Read the plan. You can change or remove a step. You still say yes to every change before it is saved.',
      working: task?.status === 'review' ? 'Step ' + (plan.current + 1) + ' is ready. Look at the changes and say yes to go on.' : 'Working on step ' + (plan.current + 1) + ' of ' + plan.steps.length + '.',
      paused: 'Paused. Try the step again, skip it, or stop the project.',
      done: 'All steps are finished. Changed files can be undone from each step\'s details.',
      stopped: 'This project was stopped. Files from finished steps stay changed.',
      failed: 'The plan could not be made.'
    }[plan.status] || ''
    const doneCount = resolved(plan.steps), skipped = plan.steps.filter(s=>s.status==='skipped').length, total = draft?.length ?? plan.steps.length
    const progress = plan.steps.length ? Math.round(doneCount / plan.steps.length * 100) : 0
    body = `<div class="project-head"><div><h2>${esc(plan.goal.length > 160 ? plan.goal.slice(0, 157).replace(/\s+\S*$/, '') + '…' : plan.goal)}</h2><p title="${esc(plan.project)}">${esc(state.folderLabels?.[plan.project] || plan.project.split('/').pop() || plan.project)} · ${esc([jobModel(state, plan.agent || 'ollama', plan, plan.model) + ' (lead)', ...(plan.workers || []).map(id => agents[id]), plan.agent && plan.agent !== 'ollama' && plan.model, plan.web && 'Web search', plan.claudeLogin && 'Claude login'].filter(Boolean).join(' · '))} · ${esc(checks[plan.check])}</p></div><span class="badge s-${esc(plan.status)}">${esc(planLabel[plan.status] || plan.status)}</span></div>
      <div class="project-body"><div class="quick-tools"><button type="button" id="copy-plan">Copy plan</button>${plan.goal.length>160?`<details><summary>Full goal</summary><p>${esc(plan.goal)}</p></details>`:''}</div><div class="project-progress" aria-label="${doneCount} of ${total} steps done"><div><b>${draft?'Review plan':'Progress'}</b><span>${draft ? total+(total===1?' step':' steps') : doneCount+' of '+total+' done'+(skipped?' · '+skipped+' skipped':'')}</span></div>${draft||!total?'':`<progress aria-label="Finished steps" max="100" value="${progress}"></progress>`}</div><p class="project-next">${esc(note)}</p>${plan.error ? `<p class="project-error">${esc(plan.error)}</p>` : ''}
      ${teamBoard(task?.steps, esc)}
      ${plan.steps.length || draft ? `<ol class="plan-steps">${steps}</ol>` : ''}
      ${plan.status === 'paused' ? `<label class="retry-text">What should step ${plan.current + 1} do? Add what went wrong before trying again.<textarea id="retry-text" rows="3" maxlength="2000">${esc(retryText.get(plan.id) ?? plan.steps[plan.current]?.text ?? '')}</textarea></label>` : ''}
      ${task && ['running', 'queued'].includes(task.status) ? `<details open><summary>Live output</summary><div class="task-console">${renderLogs(task)}</div></details>` : ''}
      <datalist id="plan-files"></datalist><div id="notice" role="alert"></div><div class="row plan-actions">${actions}</div></div>`
  }
  root.innerHTML = `<div class="project-layout ${plans.length ? '' : 'solo'}">${plans.length ? `<section class="project-side"><div class="project-side-head"><button class="project-new" type="button" id="plan-new">New project</button></div>${plans.length > 3 ? `<div class="project-filters" role="group" aria-label="Filter projects">${[['all', 'All'], ['active', 'Active'], ['finished', 'Closed']].map(([value, label]) => `<button type="button" data-filter="${value}" aria-pressed="${filter === value}">${label}</button>`).join('')}</div>` : ''}<div class="project-items">${list}</div></section>` : ''}<section class="project-main">${body}</section></div>`
  if (focus) { const el = root.querySelector('#' + focus); if (el) { el.focus(); if (start != null && el.setSelectionRange) el.setSelectionRange(start, start) } }
  for (const pre of root.querySelectorAll('.task-console pre')) pre.scrollTop = pre.scrollHeight
  const redraw = () => { if(!root.querySelector('.project-layout'))return; delete root.dataset.key; projects(root, latest(), helpers) }
  if (task) bindHelpers(root,task.id,sync)
  const say = (text) => { const n = root.querySelector('#notice'); if (n) n.textContent = text }
  root.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { filter = b.dataset.filter; redraw() })
  if (plans.length) root.querySelector('#plan-new').onclick = () => { selected = null; filter = 'all'; redraw(); root.querySelector('#goal')?.focus() }
  root.querySelectorAll('[data-plan]').forEach(b => b.onclick = () => { selected = b.dataset.plan; redraw() })
  root.querySelectorAll('[data-task]').forEach(b => b.onclick = () => openTask(b.dataset.task))
  const act = async (type, extra = {}) => { if (pending) return false; pending = true; const ok = await sync({ type, id: plan.id, ...extra }); pending = false; if (ok && selected === plan.id && root.querySelector('.project-layout')) redraw(); return ok }
  if (!plan) {
    const f = root.querySelector('#plan-form')
    if (!f) return bindSetup(root, async () => await sync() && latest())
    const more = f.querySelector('.more-box')
    more.ontoggle = () => { if (more.isConnected) moreOpen = more.open }
    const redrawOptions = () => { moreOpen = more.open; redraw() }
    root.querySelector('#goal').oninput = e => { form.goal = e.target.value; kept.set('goal', form.goal); f.querySelector('[type=submit]').disabled = !e.target.value.trim() || !ready || pending }
    root.querySelectorAll('[data-example]').forEach(b => b.onclick = () => {
      const goal = f.querySelector('#goal'), text = goal.value.trim()
      if (text && !examples.some(([, words]) => words === text)) return say('Clear the box first to use an example.')
      say('')
      goal.value = examples[b.dataset.example][1]
      goal.dispatchEvent(new Event('input'))
      goal.focus()
    })
    const add = f.querySelector('#add-folder')
    if (add) add.onclick = async () => {
      if (await sync({type:'pickFolder'}) && latest().picked) { form.project = latest().picked; redraw() }
    }
    const web = f.querySelector('#plan-web')
    if (web) web.onchange = () => { form.web = web.checked }
    root.querySelector('#plan-folder').onchange = e => { form.project = e.target.value }
    bindChoice(f, state, form.agent, form.cloudChoices, 'plan', redrawOptions)
    f.querySelector('#plan-lead').onchange = e => { form.agent = e.target.value; redrawOptions() }
    const login = f.querySelector('#claude-login')
    if (login) login.onchange = () => { form.claudeLogin = login.value === 'login' }
    const duo = f.querySelector('#plan-duo')
    if (duo) duo.onclick = () => {
      form.agent = form.agent === 'codex' ? 'codex' : 'claude'
      form.workers = [form.agent === 'codex' ? 'claude' : 'codex']
      redraw()
    }
    f.querySelector('#add-helper').onclick = () => {
      const id = Object.keys(agents).find(id => available(id) && !team.includes(id) && (form.agent !== 'ollama' && id !== 'ollama'))
      form.workers.push(id || form.agent)
      redraw()
    }
    f.querySelectorAll('[data-helper]').forEach(el => el.onchange = () => { form.workers[el.dataset.helper] = el.value; redraw() })
    f.querySelectorAll('[data-drop]').forEach(el => el.onclick = () => { form.workers.splice(Number(el.dataset.drop),1); redraw() })
    if (f.querySelector('#plan-model')) f.querySelector('#plan-model').onchange = e => { form.model = e.target.value }
    root.querySelector('#plan-size').onchange = e => { form.size = Number(e.target.value) }
    root.querySelector('#plan-check').onchange = e => { form.check = e.target.value }
    f.onsubmit = async e => {
      e.preventDefault()
      if (pending || !ready || !form.goal.trim()) return
      const trusted = form.check.endsWith('-test')
      if (trusted && !confirm('Run the tests in ' + form.project + ' after each step you approve? Tests are programs that run on your computer. Only do this in folders you trust.')) return
      pending = true
      const submit = f.querySelector('[type=submit]')
      submit.disabled = true
      submit.textContent = 'Starting…'
      const before = new Set(plans.map(p => p.id)), sentGoal = form.goal
      const ok = await sync({ type: 'plan', ...choiceValues(state, form.agent, form.cloudChoices), web: !!web?.checked, project: form.project, agent: form.agent, workers: form.workers, claudeLogin: team.includes('claude') && !!form.claudeLogin, model: team.includes('ollama') ? form.model : undefined, goal: form.goal, size: form.size, check: form.check, trusted })
      pending = false
      if (ok) { if (selected === null) { filter = 'all'; selected = (latest().plans || []).find(p => !before.has(p.id))?.id || null } if (form.goal === sentGoal) { form.goal = ''; kept.delete('goal') } form.web = false; form.claudeLogin = false }
      if (ok && root.querySelector('.project-layout')) redraw()
      else if (f.isConnected) { submit.textContent = 'Make a plan'; submit.disabled = !form.goal.trim() || !ready }
    }
    return
  }
  const stop = root.querySelector('#plan-stop'); if (stop) stop.onclick = () => confirm('Stop this project? Finished steps keep their changes.') && act('planStop')
  const del = root.querySelector('#plan-delete'); if (del) del.onclick = async () => { if (confirm('Delete this project from the list? Changed files stay as they are.') && await act('planDelete')) { selected = null; redraw() } }
  const skip = root.querySelector('#plan-skip'); if (skip) skip.onclick = () => act('planSkip')
  const retry = root.querySelector('#plan-retry'); if (retry) retry.onclick = async () => { const text = root.querySelector('#retry-text').value.trim(); if (!text) return say('Describe what the step should do.'); if (await act('planRetry', { text })) retryText.delete(plan.id) }
  const retryBox = root.querySelector('#retry-text'); if (retryBox) retryBox.oninput = () => retryText.set(plan.id, retryBox.value)
  const again = root.querySelector('#plan-again'); if (again) again.onclick = () => { prefillProject({ goal: plan.goal, agent: plan.agent, workers: plan.workers, claudeLogin: plan.claudeLogin, project: plan.project, model: plan.model, cloudChoices: { [plan.agent]: { cloudModel: plan.cloudModel, effort: plan.effort } }, size: plan.size, check: plan.check }); redraw() }
  root.querySelector('#copy-plan').onclick = async e => {
    const steps = edits.get(plan.id) || plan.steps
    const text = [plan.goal, plan.project, checks[plan.check], ...steps.map((s,i)=>`${i+1}. ${s.text}\n   ${Array.isArray(s.files)?s.files.join(', '):s.files}`)].join('\n\n')
    say(await copyText(text) ? 'Plan copied.' : 'Clipboard unavailable.')
  }
  if (plan.status !== 'ready') return
  const draft = edits.get(plan.id)
  loadSources(plan.project).then(files => {
    const list = root.querySelector('#plan-files')
    if (list && selected === plan.id) list.innerHTML = files.map(f => `<option value="${esc(f)}">`).join('')
  })
  root.querySelectorAll('[data-text]').forEach(t => t.oninput = () => { draft[t.dataset.text].text = t.value })
  root.querySelectorAll('[data-files]').forEach(t => t.oninput = () => { draft[t.dataset.files].files = t.value })
  root.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => { draft.splice(Number(b.dataset.remove), 1); redraw() })
  root.querySelector('#plan-add').onclick = () => { draft.push({ text: '', files: '' }); redraw() }
  root.querySelectorAll('[data-move]').forEach(b=>b.onclick=()=>{
    const i=Number(b.dataset.move), to=i+Number(b.dataset.by)
    draft.splice(to,0,draft.splice(i,1)[0])
    redraw()
    root.querySelector(`[data-text="${to}"]`)?.focus()
  })
  root.querySelector('#plan-start').onclick = () => savePlan(true)
  root.querySelector('#plan-save').onclick = () => savePlan(false)
  async function savePlan(startNow) {
    const steps = draft.map(s => ({ text: s.text.trim(), files: s.files.split(',').map(f => f.trim()).filter(Boolean) }))
    const bad = steps.findIndex(s => !s.text || (startNow && !s.files.length) || s.files.length > 4)
    if (bad >= 0) return say('Step ' + (bad + 1) + ' needs a description and 1 to 4 files.')
    if (pending) return
    pending = true
    const panel = root.querySelector('.project-main')
    panel.inert = true
    let ok = await sync({ type: 'planUpdate', id: plan.id, steps })
    if (ok && startNow) ok = await sync({ type: 'planStart', id: plan.id })
    panel.inert = false
    pending = false
    if (ok) {
      edits.delete(plan.id)
      if (selected === plan.id && root.querySelector('.project-layout')) {
        redraw()
        if (!startNow) say('Plan saved. No steps started.')
      }
    }
  }
}

export function selectPlan(id) { selected = id; filter = 'all' }

export function bindHelpers(root,id,sync) {
  for (const button of root.querySelectorAll('[data-helper]')) button.onclick = async () => {
    button.disabled = true
    try { await sync({ type:'helperControl', id, index:Number(button.dataset.index), op:button.dataset.helper }) }
    finally { button.disabled = false }
  }
}
