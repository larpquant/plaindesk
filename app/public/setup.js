import { logo } from './model-choice.js'
// The setup helper: which AIs are ready on this computer, and the exact steps to add one.
const LIST = [
  { id: 'ollama', name: 'Ollama', note: 'Runs on this computer without an account.', steps: state => [
    { text: 'Download Ollama, install it and open it.', link: 'https://ollama.com/download', label: 'Get Ollama' },
    { text: 'Open the Terminal app, paste this and press Return. It downloads the AI, which can take a while.', command: 'ollama pull ' + (state?.model || 'qwen3.5:4b') }] },
  { id: 'claude', name: 'Claude', note: 'Use Claude Code with your Anthropic account.', signIn: 'claude', steps: () => [
    { text: 'Open the Terminal app, paste this and press Return.', command: 'curl -fsSL https://claude.ai/install.sh | bash' },
    { text: 'Then type this, press Return and sign in.', command: 'claude' }] },
  { id: 'codex', name: 'Codex', note: 'Connect Codex with your ChatGPT account.', signIn: 'codex', steps: () => [
    { text: 'Open the Terminal app, paste this and press Return. If it says “permission denied”, put “sudo ” in front and try again.', command: 'npm install -g @openai/codex' },
    { text: 'Then type this, press Return and sign in.', command: 'codex' }] },
  { id: 'gemini', name: 'Gemini', note: 'Use Gemini with a key from Google. There is a free plan.', steps: () => [
    { text: 'Sign in to Google AI Studio and make a key. On the free plan, Google may use what you send to improve its products.', link: 'https://aistudio.google.com/apikey', label: 'Get a key' },
    { text: 'Open the Terminal app, paste this and press Return. Then paste your key and press Return, twice. The key stays hidden while you paste it.', command: 'security add-generic-password -U -a "$USER" -s plaindesk-gemini -w' },
    { text: 'Close Plaindesk and start it again.' }] }
]
const isReady = (state, id) => id === 'ollama' ? Boolean(state?.models?.length) : state?.providers?.[id] === true

export const assistants = state => LIST.map(item => {
  const { id, name, signIn } = item
  const ready = isReady(state, id), installed = state?.installed?.[id]
  let note = item.note, steps = item.steps(state)
  if (!ready && installed && id === 'ollama') {
    note = 'Installed. No usable local model found.'
    steps = [{ text: 'Open Ollama and press “Check again”. If no model appears, download one below.' }, steps[1]]
  } else if (!ready && installed === false && id !== 'gemini') note = 'Not found. ' + note
  else if (ready && signIn) note = 'Installed. You may still need to sign in.'
  return { id, name, note, signIn, ready, steps }
})
export const anyReady = state => LIST.some(a => isReady(state, a.id))
// The AI to start with: Claude and Codex first, because a local model loads this computer. `allowed` limits it to the ones a page can use.
export const bestAssistant = (state, allowed = LIST.map(a => a.id)) => ['claude', 'codex', 'ollama', 'gemini'].find(id => allowed.includes(id) && isReady(state, id)) ?? null

const command = (text, esc) => `<span class="setup-command"><code>${esc(text)}</code><button type="button" data-copy="${esc(text)}">Copy</button></span>`
export function setupHtml(state, esc) {
  const list = assistants(state), none = !list.some(a => a.ready)
  return `<div class="setup-list">${list.map(a => `<details class="setup-ai" data-ai="${a.id}"${none && a.id === 'ollama' ? ' open' : ''}><summary>${logo(a.id)}<span><b>${esc(a.name)}</b><small>${esc(a.note)}</small></span><span class="badge ${a.ready ? 'green' : ''}">${a.ready ? 'Ready' : 'Add'}</span></summary>
    ${a.ready ? `<p>${a.signIn ? `Installed. If it does not answer, open the Terminal app, type this and sign in.</p>${command(a.signIn, esc)}` : a.id === 'gemini' ? 'Connected.</p>' : `Ready to use: ${esc(state.models.join(', '))}.</p>`}`
      : `<ol>${a.steps.map(s => `<li>${esc(s.text)}${s.link ? ` <a href="${esc(s.link)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>` : ''}${s.command ? command(s.command, esc) : ''}</li>`).join('')}<li>Come back here and press “Check again”.</li></ol>`}</details>`).join('')}
    <div class="setup-foot"><button type="button" class="secondary" data-recheck>Check again</button><span role="status"></span></div>
    ${list.every(a => a.ready) ? '' : '<p class="setup-tip">To open Terminal, press ⌘ and Space, type “Terminal” and press Return.</p>'}</div>`
}
// Copy text; when the clipboard is blocked (some windows block it), fall back to the older copy command.
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true } catch { /* blocked */ }
  const back = document.activeElement, box = document.createElement('textarea')
  box.value = text; box.setAttribute('readonly', ''); box.style.cssText = 'position:fixed;opacity:0;top:0;left:0'
  // Next to the button: behind an open window the page cannot select anything.
  ;(document.querySelector('dialog[open]') || document.body).append(box); box.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { /* not allowed either */ }
  box.remove(); back?.focus?.({ preventScroll: true })
  return ok
}
// `recheck` asks the server again; it resolves to the newest state.
export function bindSetup(root, recheck) {
  root.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    b.textContent = await copyText(b.dataset.copy) ? 'Copied' : 'Select and copy it'
    setTimeout(() => { b.textContent = 'Copy' }, 1800)
  })
  const again = root.querySelector('[data-recheck]')
  if (again) again.onclick = async () => {
    const say = again.nextElementSibling
    again.disabled = true; say.textContent = 'Checking…'
    const before = root.querySelectorAll('.setup-ai .badge.green').length
    const state = await recheck()
    again.disabled = false
    say.textContent = !state ? 'Could not check. Is Plaindesk still running?' : assistants(state).filter(a => a.ready).length > before ? 'Found it!' : 'Nothing new yet. Finish the steps, then check again.'
  }
}
