import { nextCron, fromWords } from './calendar.js'

export function watchSchedules(state, esc) {
  let serial = 0
  const panel = () => document.querySelector('#schedule-panel')
  const date = time => esc(new Date(time).toLocaleString())
  const options = values => values.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('')

  function editor(root, job) {
    const slot = root.querySelector('#schedule-form'), { models = [], projects = [], providers = {}, chats = [] } = state() || {}
    const choices = [...(models.length ? ['ollama'] : []), ...['claude','codex'].filter(key => providers[key])]
    if (!choices.length || !projects.length) {
      slot.textContent = 'Choose a folder and set up Ollama, Claude or Codex to create jobs.'
      return
    }
    slot.innerHTML = `<form class="schedule-editor">
      <details><summary>Start with a sentence</summary><label>Every Monday at 9 am summarize the week<input id="job-words" maxlength="4000"></label><button type="button" id="interpret">Fill in schedule</button></details>
      <label>Instructions<textarea name="prompt" required maxlength="4000" rows="3"></textarea></label>
      <label>Folder rules<select name="project" required>${options(projects)}</select></label>
      <label>AI<select name="provider">${options(choices)}</select></label>
      <label>Effort<select name="effort"><option value="">Default</option>${options(['low','medium','high'])}</select></label>
      <label>Conversation<select name="chatId"></select></label>
      <label>Local model<select name="model" required>${options(models)}</select></label>
      <label>First run<input name="when" type="datetime-local" required></label>
      <label>Repeat<select name="repeat"><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="interval">Every few minutes or hours</option><option value="cron">Custom time and zone</option></select></label>
      <label hidden>Cron (minute hour day month weekday)<input name="cron" value="0 9 * * 1-5" maxlength="120" required></label>
      <label hidden>Time zone<input name="zone" required maxlength="80"></label>
      <label hidden>Minutes between runs<input type="number" name="minutes" min="5" max="10080" value="60" required></label>
      <div><button class="primary">${job ? 'Save and enable' : 'Schedule'}</button> ${job ? '<button type="button">Cancel</button>' : ''}</div></form>`
    const form = slot.querySelector('form')
    if (job) {
      for (const key of ['prompt', 'project', 'model', 'repeat']) form.elements[key].value = job[key]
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
    function updateChoices() {
      const local = provider.value === 'ollama'
      model.disabled = model.parentElement.hidden = !local
      effort.disabled = effort.parentElement.hidden = local
      chatId.replaceChildren(new Option('Start fresh', ''))
      for (const chat of chats) {
        if (chat.project !== project.value || (chat.agent || 'ollama') !== provider.value || (local && chat.model !== model.value) ||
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
      if (cloud) values.model = values.provider
      const warning = cloud ? 'This AI may send folder contents and chat text to its provider and use paid credits on every run. Read-only access. ' : ''
      if (!confirm(warning + 'Schedule “' + values.prompt + '” with ' + values.model + ' starting ' + new Date(next).toLocaleString() + ' (your time)?')) return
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
      return `<article><b>${esc(job.prompt)}</b><p>${esc(job.model)}${job.provider && job.provider !== 'ollama' ? ' · Read only' : ''}${job.chatId ? ' · Continues chat' : ''} · ${esc(job.project)}</p>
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
        if (action.op !== 'tick') status.textContent = 'Schedule updated.'
      }
      return true
    } catch (error) {
      if (status) status.textContent = error.message
      return false
    }
  }
  const tick = () => request({ op: 'tick' })
  document.addEventListener('toggle', event => {
    const root = panel()
    if (root && event.target === root.firstElementChild && event.target.open) {
      if (!root.querySelector('form')) editor(root)
      tick()
    }
  }, true)
  tick()
  setInterval(tick, 15000)
}
