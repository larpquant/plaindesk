import { isOther } from './agents.js'
export function logo(id) {
  const art = {
    codex:'<rect x="2" y="4" width="24" height="20" rx="6" fill="#4263ed"/><path d="m8 10 4 4-4 4m7 0h5" stroke="white" fill="none" stroke-width="2"/>',
    claude:Array.from({length:12},(_,i)=>`<path transform="rotate(${i*30} 14 14)" fill="#db7145" d="M13 14 12 2 15 1 15 14Z"/>`).join(''),
    gemini:'<path fill="#8260eb" d="M14 0Q16 12 28 14Q16 16 14 28Q12 16 0 14Q12 12 14 0"/>',
    ollama:'<path d="M7 11Q3 -3 9 3L12 9H16L19 3Q25 -3 21 11C30 29 -2 29 7 11ZM11 16h.3m5.4 0h.3m-4 4h2" fill="none" stroke="currentColor" stroke-width="2"/>'
  }
  return `<svg class="logo" aria-hidden="true" viewBox="0 0 28 28">${art[id] || (isOther(id) ? '<rect x="3" y="5" width="22" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><path d="m9 11 3 3-3 3m6 0h4" fill="none" stroke="currentColor" stroke-width="2"/>' : art.ollama)}</svg>`
}

// Explanations describe a preference. Providers determine actual latency and usage.
export const effortNames = {
  none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High',
  xhigh: 'Extra high', max: 'Max', ultra: 'Ultra', persistent: 'Persistent', ultracode: 'Ultracode'
}
export const effortNotes = {
  none: 'Answer directly',
  minimal: 'Quick, straightforward requests',
  low: 'Simple questions and small edits',
  medium: 'Everyday writing and coding',
  high: 'Complex problems and debugging',
  xhigh: 'Deeper analysis across several steps',
  max: 'Most demanding tasks',
  ultra: 'Extensive analysis and verification',
  persistent: 'Long tasks with repeated checks',
  ultracode: 'Teams of helpers, in Agent mode. Uses much more of your plan'
}
export function effortMeter(level, choices) {
  const selected = choices.indexOf(level)
  const steps = Math.min(6, Math.max(3, choices.length))
  const filled = level === 'none' ? 0 : 1 + Math.round(Math.max(0, selected) * (steps - 1) / Math.max(1, choices.length - 1))
  const marks = Array.from({length: steps}, (_, i) => {
    const x = 3 + 14 * i / (steps - 1)
    const y = 13 - 10 * i / (steps - 1)
    return `<path d="M${x} 17V${y}" opacity="${i < filled ? 1 : .22}"/>`
  })
  return `<svg aria-hidden="true" class="effort-meter" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2">${marks.join('')}</svg>`
}

// The effort slider has one stop per level the model offers. A native range input handles the pointer,
// touch and keyboard; the drawn track under it only follows its value.
const levelText = (level, esc, way = '') => `<div class="effort-level ${way}" aria-hidden="true"><b>${esc(effortNames[level] || level)}</b><small>${esc(effortNotes[level] || '')}</small></div>`
const spoken = level => [effortNames[level] || level, effortNotes[level]].filter(Boolean).join('. ')
export function effortSlider(level, choices, esc) {
  const at = Math.max(0, choices.indexOf(level)), last = choices.length - 1
  return levelText(level, esc) + (last < 1 ? '' : `<div class="effort-slider ${at === last ? 'top' : ''}">
    <div class="effort-track"><i class="effort-fill"></i></div>
    ${choices.map((_, i) => `<i class="effort-stop ${i <= at ? 'on' : ''}"></i>`).join('')}
    <div class="effort-rail"><i class="effort-knob"></i></div>
    <input type="range" id="effort-range" class="effort-range" min="0" max="${last}" step="1" value="${at}" aria-label="Thinking effort" aria-valuetext="${esc(spoken(level))}">
  </div>
  <div class="effort-ends" aria-hidden="true"><span>Faster</span><span>Deeper</span></div>`)
}
// The page's security policy drops style attributes, so the positions are set here, before the first frame.
export function layEffort(popup) {
  const slider = popup.querySelector('.effort-slider'), stops = [...slider.querySelectorAll('.effort-stop')], last = stops.length - 1
  slider.style.setProperty('--at', slider.querySelector('.effort-range').value / last)
  stops.forEach((s, i) => { s.style.setProperty('--stop', i / last); s.style.setProperty('--i', i) })
}
// Moves an open slider and its button to a level without redrawing them, so a drag is never cut off.
export function moveEffort(popup, trigger, level, choices, esc) {
  const slider = popup.querySelector('.effort-slider'), range = slider.querySelector('.effort-range')
  const at = choices.indexOf(level), last = choices.length - 1, stops = [...slider.querySelectorAll('.effort-stop')]
  const way = at > stops.filter(s => s.classList.contains('on')).length - 1 ? 'up' : 'down'
  slider.style.setProperty('--at', at / last)
  slider.classList.toggle('top', at === last)
  stops.forEach((s, i) => s.classList.toggle('on', i <= at))
  range.value = at
  range.setAttribute('aria-valuetext', spoken(level))
  popup.querySelector('.effort-level').outerHTML = levelText(level, esc, way)
  const name = effortNames[level] || level, title = 'Thinking effort · ' + name
  trigger.title = title
  trigger.setAttribute('aria-label', title)
  trigger.querySelector('span').textContent = name
  const next = document.createElement('template')
  next.innerHTML = effortMeter(level, choices)
  const bars = next.content.querySelectorAll('path')
  trigger.querySelectorAll('.effort-meter path').forEach((bar, i) => bar.setAttribute('opacity', bars[i].getAttribute('opacity')))
}
