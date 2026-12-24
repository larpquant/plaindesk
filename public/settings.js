// Settings starts with provider setup until at least one provider is ready.
import { setupHtml, anyReady } from './setup.js'
export const pages = [
  ['#overview', 'Overview', 'What is running, what needs you, and your recent work.'],
  ['#memory', 'Rules & notes', 'What every AI should always know about a folder.'],
  ['#agents', 'AI tools', 'Which AI programs were found on this computer.'],
  ['#sessions', 'Past sessions', 'Earlier work in Claude Code, Codex and Gemini. You can continue it in a chat.'],
  ['#usage', 'Usage', 'How much of your Claude and Codex plan is used.'],
  ['#git', 'Git', 'Look at changed files and save a version of them.'],
  ['#projects', 'Folders', 'Every folder an AI has worked in.']
]
export const aiSection = (state, esc, failed) => failed ? '<h2>AI providers</h2><p role="status">Couldn’t load providers. Check that Plaindesk is running.</p><button id="retry-setup">Try again</button>' : `<h2>AI providers</h2><p>${!state ? 'Looking for AIs on this computer…' : anyReady(state) ? 'Choose a provider in chat or connect another one here.' : 'Connect an AI to start chatting. Ollama runs locally without an account.'}</p>${state ? setupHtml(state, esc) : ''}`
export const settingsHtml = (state, esc, interval, failed) => `<div id="settings-page">
  <section id="your-ais">${aiSection(state, esc, failed)}</section>
  <section class="preferences"><h2>Appearance</h2>
    <fieldset id="theme"><legend class="visually-hidden">Theme</legend>
      ${[['system','System'], ['light','Light'], ['dark','Dark']].map(([value, label]) => `<label class="theme-card" data-swatch="${value}">
      <input type="radio" name="theme" value="${value}"><span class="theme-preview" aria-hidden="true"><i></i><i></i><i></i></span><span>${label}</span></label>`).join('')}
    </fieldset>
    <label for="quiet"><span>Reduce motion<small>Minimize transitions and animated indicators.</small></span><input type="checkbox" role="switch" id="quiet"></label>
    <div><span>Keyboard shortcuts</span><button type="button" class="secondary" id="show-keys">View shortcuts</button></div></section>
  <section><h2>Privacy &amp; permissions</h2><ul class="plain-list">
    <li>Review suggested edits before saving. Agent mode and direct edits can change files immediately.</li>
    <li>Your chosen provider receives your messages. Ollama runs on this computer.</li>
    <li>Plaindesk saves chats locally. Keep passwords and private keys out of messages.</li></ul>
  </section>
  <section><details class="advanced-pages"><summary>Workspace tools</summary><p>Workspace activity, tools and folder settings.</p>
    <div class="page-links">${pages.map(([href, name, text]) => `<a href="${href}"><b>${esc(name)}</b><small>${esc(text)}</small></a>`).join('')}</div>
    <label>Refresh interval <select id="interval">${[0, 15, 30, 60].map(n => `<option value="${n}" ${interval === n ? 'selected' : ''}>${n ? n + ' seconds' : 'Only when I ask'}</option>`).join('')}</select></label>
  </details></section></div>`
