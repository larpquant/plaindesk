import { effortNames, logo } from './model-choice.js'

const providers = { ollama: 'Ollama', claude: 'Claude', codex: 'Codex', gemini: 'Gemini', freebuff: 'Freebuff' }

export function jobModel(state, agent, choice, localModel) {
  const model = (state.cloud?.[agent] || []).find(m => m.id === choice?.cloudModel && !m.off)
  const name = agent === 'ollama' ? localModel || state.model : model?.name
  const effort = model?.efforts?.includes(choice?.effort) && effortNames[choice.effort]
  return [name || providers[agent] || 'Choose AI', effort].filter(Boolean).join(' · ')
}

// A compact shortcut keeps the selected model visible even with advanced options closed.
export function choiceButton(state, agent, choice, localModel, esc, prefix) {
  const label = jobModel(state, agent, choice, localModel)
  return `<div class="job-lead"><span>Model</span><button type="button" aria-controls="${prefix}-options" class="job-model" title="Change model and effort" aria-label="Model settings · ${esc(label)}">${agent === 'freebuff' ? '' : logo(agent)}<span>${esc(label)}</span><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.35"/></svg></button></div>`
}

// An empty value leaves the provider's defaults intact.
export function choiceHtml(state, agent, choice, esc, prefix) {
  if (!['claude', 'codex', 'gemini'].includes(agent)) return ''
  const models = (state.cloud?.[agent] || []).filter(m => !m.off)
  if (!models.length || !state.providers?.[agent]) return ''
  const model = models.find(m => m.id === choice?.cloudModel)
  const option = (value, label, selected) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`
  const efforts = model?.efforts || []
  return `<label class="job-choice">Model<select id="${prefix}-cloud-model">${option('', 'Automatic', !model)}${models.map(m => option(m.id, m.name || m.id, m === model)).join('')}</select></label>${efforts.length ? `<label class="job-choice">Effort<select id="${prefix}-effort">${option('', 'Automatic', !efforts.includes(choice?.effort))}${efforts.map(e => option(e, effortNames[e] || e, e === choice?.effort)).join('')}</select></label>` : ''}`
}
export function bindChoice(root, state, agent, choices, prefix, redraw) {
  const shortcut = root.querySelector('.job-model')
  const more = root.querySelector('.more-box')
  const lead = root.querySelector(prefix === 'plan' ? '#plan-lead' : '#assignee')
  const local = root.querySelector(prefix === 'plan' ? '#plan-model' : '#local-model')
  const model = root.querySelector(`#${prefix}-cloud-model`)
  if (shortcut) shortcut.onclick = () => {
    more.open = true
    const target = model || (agent === 'ollama' && local?.offsetWidth ? local : lead)
    target?.focus({ preventScroll: true })
    lead?.scrollIntoView({ block: 'nearest' })
    target?.scrollIntoView({ block: 'nearest' })
  }
  const update = () => {
    const label = jobModel(state, agent, choices?.[agent], local?.value)
    shortcut.querySelector('span').textContent = label
    shortcut.setAttribute('aria-label', 'Model settings · ' + label)
  }
  local?.addEventListener('change', update)
  if (!model) return
  const choice = choices[agent] ||= {}
  model.onchange = () => { choice.cloudModel = model.value; choice.effort = ''; redraw() }
  const effort = root.querySelector(`#${prefix}-effort`)
  if (effort) effort.onchange = () => { choice.effort = effort.value; update() }
}
export function choiceValues(state, agent, choices) {
  const choice = choices?.[agent]
  if (!state.providers?.[agent]) return {}
  const model = (state.cloud?.[agent] || []).find(m => m.id === choice?.cloudModel && !m.off)
  return model ? { cloudModel: model.id, ...(model.efforts?.includes(choice.effort) ? { effort: choice.effort } : {}) } : {}
}
