import { nextCron, fromWords } from './calendar.js'

export function watchSchedules(state, esc) {
  let serial = 0, proposed
  const panel = () => document.querySelector('#schedule-panel')
  const date = time => esc(new Date(time).toLocaleString())
  const options = values => values.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('')

  function editor(root, job) {
    const slot = root.querySelector('#schedule-form'), { models = [], projects = [], providers = {}, chats = [], cloud = {} } = state() || {}
    const own = cloud.service || []
    const choices = [...(models.length ? ['ollama'] : []), ...['claude','codex','service'].filter(key => providers[key])]
    if (!choices.length || !projects.length) {
      slot.textContent = 'Choose a folder and set up Ollama, Claude or Codex to create jobs.'
      return
    }
    slot.innerHTML = `<form class="schedule-editor">
      <details><summary>Start with a sentence</summary><label>Every Monday at 9 am summarize the week<input id="job-words" maxlength="4000"></label><button type="button" id="interpret">Fill in schedule</button></details>
      <label>Instructions<textarea name="prompt" required maxlength="4000" rows="3"></textarea></label>
      <label>Folder rules<select name="project" required>${options(projects)}</select></label>
      <label>AI<select name="provider">${choices.map(id => `<option value="${id}">${{ ollama: 'Local model', claude: 'Claude', codex: 'Codex', service: 'Your service' }[id]}</option>`).join('')}</select></label>
      <label>Effort<select name="effort"><option value="">Default</option>${options(['low','medium','high'])}</select></label>
      <label>Conversation<select name="chatId"></select></label>
      <label>Model<select name="model" required></select></label>
      <label>First run<input name="when" type="datetime-local" required></label>
      <label>Repeat<select name="repeat"><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="interval">Every few minutes or hours</option><option value="cron">Custom time and zone</option></select></label>
      <label hidden>Cron (minute hour day month weekday)<input name="cron" value="0 9 * * 1-5" maxlength="120" required></label>
      <label hidden>Time zone<input name="zone" required maxlength="80"></label>
      <label hidden>Minutes between runs<input type="number" name="minutes" min="5" max="10080" value="60" required></label>
      <label class="check-row"><input type="checkbox" name="catchUp"> <span>Catch up once if a run was missed<small>For example because this computer was asleep.</small></span></label>
      <div><button class="primary">${job?.id ? 'Save and enable' : 'Schedule'}</button> ${job ? '<button type="button">Cancel</button>' : ''}</div></form>`
    const form = slot.querySelector('form')
    if (job) {
      for (const key of ['prompt', 'project', 'repeat']) if (job[key]) form.elements[key].value = job[key]
      form.elements.catchUp.checked = job.catchUp === true
      if (job.next) {
        const next = new Date(job.next)
        form.elements.when.value = new Date(job.next - next.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      }
      form.querySelector('div [type=button]').onclick = () => editor(root)
      form.elements.prompt.focus()
    }
    const { minutes, cron, zone, when, repeat, prompt } = form.elements
    zone.value = job?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone
    if (job?.cron) cron.value = job.cron
    const status = root.querySelector('[role=status]')
    const { provider, model, effort, project, chatId } = form.elements
    provider.value = job?.provider || choices[0]
    effort.value = job?.effort || ''
    let offered = ''
    function updateChoices() {
      const local = provider.value === 'ollama', service = provider.value === 'service'
      if (offered !== provider.value) {
        offered = provider.value
        model.replaceChildren(...(local ? models.map(name => new Option(name, name)) : service ? own.map(m => new Option(m.name, m.id)) : []))
        if (job?.provider === offered && [...model.options].some(o => o.value === job.model)) model.value = job.model
      }
      model.disabled = model.parentElement.hidden = !local && !service
      effort.disabled = effort.parentElement.hidden = local || service
      chatId.replaceChildren(new Option('Start fresh', ''))
      for (const chat of chats) {
        if (chat.project !== project.value || (chat.agent || 'ollama') !== provider.value || (local && chat.model !== model.value) || (service && chat.cloudModel !== model.value) ||
            chat.archived || chat.pair || chat.mode === 'agent') continue
        chatId.add(new Option(chat.title || chat.messages[0]?.content?.slice(0,60) || 'Chat', chat.id))
      }
    }
    provider.onchange = model.onchange = project.onchange = updateChoices
    updateChoices()
    if (job?.chatId) chatId.value = job.chatId
    form.querySelector('#interpret').onclick = () => {
      try {
        const proposal = fromWords(form.querySelector('#job-words').value)
        cron.value = proposal.cron
        prompt.value = proposal.prompt
        repeat.value = 'cron'
        repeat.onchange()
        status.textContent = 'Review the proposed instructions and time before scheduling.'
      } catch (error) { status.textContent = error.message }
    }
    minutes.value = job?.minutes || 60
    form.elements.repeat.onchange = () => {
      for (const field of [cron, zone, when]) field.disabled = field.parentElement.hidden = (repeat.value === 'cron') === (field === when)
      minutes.disabled = minutes.parentElement.hidden = form.elements.repeat.value !== 'interval'
    }
    form.elements.repeat.onchange()
    form.onsubmit = async event => {
      event.preventDefault()
      const values = Object.fromEntries(new FormData(form))
      if (values.minutes) values.minutes = Number(values.minutes)
      let next = new Date(values.when).getTime()
      try {
        if (values.repeat === 'cron') next = nextCron(values.cron, values.zone, Date.now())
      } catch (error) { status.textContent = error.message; return }
      const cloud = values.provider !== 'ollama'
      if (cloud && values.provider !== 'service') values.model = values.provider
      values.catchUp = form.elements.catchUp.checked
      const warning = values.provider === 'service' ? 'Your service receives the instructions and chat text on every run, and may charge for each. ' : cloud ? 'This AI may send folder contents and chat text to its provider and use paid credits on every run. Read-only access. ' : ''
      if (!confirm(warning + 'Schedule “' + values.prompt + '” with ' + (values.provider === 'service' ? model.selectedOptions[0].text : values.model) + ' starting ' + new Date(next).toLocaleString() + ' (your time)?')) return
      values.consent = cloud
      const submit = form.querySelector('.primary')
      submit.disabled = true
      if (await request({ op: 'save', id: job?.id, ...values, next })) editor(root)
      submit.disabled = false
    }
  }

  function draw(root, jobs) {
    const history = root.querySelector('#schedule-history'), key = JSON.stringify(jobs)
    if (history.last === key) return
    history.last = key
    history.innerHTML = jobs.map((job, index) => {
      const running = job.history[0]?.status === 'Running'
      const button = (op, label) => `<button type="button" data-op="${op}" data-index="${index}">${label}</button>`
      return `<article><b>${esc(job.prompt)}</b><p>${esc((state()?.cloud?.service || []).find(m => m.id === job.model)?.name || job.model)}${job.provider && job.provider !== 'ollama' ? ' · Read only' : ''}${job.chatId ? ' · Continues chat' : ''}${job.catchUp ? ' · Catches up' : ''} · ${esc(job.project)}</p>
        <p>${esc(job.repeat === 'cron' ? job.cron + ' · ' + job.zone : job.repeat === 'interval' ? 'Every ' + job.minutes + ' minutes' : job.repeat)} · ${!job.next ? 'Finished' : job.paused ? 'Paused' : 'Next: ' + date(job.next)}</p>
        ${running ? button('stop', 'Stop') : button('run', 'Run now') + (job.next ? job.paused ? button('resume', 'Resume') : button('pause', 'Pause') : '') + button('edit', 'Edit') + button('delete', 'Delete')}
        <details><summary>History (${job.history.length} of 20)</summary>${job.history.map(entry =>
          `<p>${date(entry.at)} · ${esc(entry.status)}</p>${entry.answer ? '<pre>' + esc(entry.answer) + '</pre>' : ''}`).join('')}</details></article>`
    }).join('')
    history.querySelectorAll('button').forEach(button => button.onclick = async () => {
      const { op, index } = button.dataset, job = jobs[index]
      if (op === 'edit') return editor(root, job)
      if (op === 'delete' && !confirm('Delete this schedule and its history?')) return
      button.disabled = true
      await request({ op, id: job.id })
      button.disabled = false
    })
  }

  async function request(action) {
    const root = panel(), number = ++serial, status = root?.querySelector('[role=status]')
    try {
      const response = await fetch('/api/schedules', { method: 'POST', headers: { 'X-Plaindesk': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'schedule', list: Boolean(root), ...action }), signal: AbortSignal.timeout(10000) })
      const result = await response.json()
      if (!response.ok) throw Error(result.error || 'Could not update scheduled jobs.')
      if (root?.isConnected && number === serial) {
        draw(root, result.jobs)
        for (const key of ['background', 'awake']) {
          const box = root.querySelector('#schedule-' + key)
          box.checked = result.settings?.[key] === true
          box.onchange = () => request({ op: 'settings', [key]: box.checked })
        }
        if (action.op !== 'list') status.textContent = 'Schedule updated.'
      }
      return true
    } catch (error) {
      if (status) status.textContent = error.message
      return false
    }
  }
  // The server runs the jobs. The page only shows them, while you look at the list.
  const tick = () => { if (panel()?.firstElementChild.open) return request({ op: 'list' }) }
  document.addEventListener('toggle', event => {
    const root = panel()
    if (root && event.target === root.firstElementChild && event.target.open) {
      if (proposed || !root.querySelector('form')) editor(root, proposed)
      proposed = undefined
      tick()
    }
  }, true)
  tick()
  setInterval(tick, 15000)
  // From a chat: open the list with this chat's folder, AI and last message filled in.
  return job => {
    location.hash = 'settings'
    const show = (left = 40) => {
      const root = panel()
      if (!root) return left && setTimeout(show, 50, left - 1)
      const box = root.firstElementChild
      if (box.open) editor(root, job); else { proposed = job; box.open = true }
      root.scrollIntoView()
    }
    show()
  }
}
