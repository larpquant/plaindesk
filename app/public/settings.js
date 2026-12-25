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
const names = { accent: 'Accent color', width: 'Chat width', text: 'Text size in chats', font: 'Font of replies' }
const segments = (key, list) => `<div class="segments" role="radiogroup" id="${key}-choice" aria-label="${names[key]}">${list.map(([value, label]) => `<label data-value="${value}"><input type="radio" name="${key}" value="${value}"><span>${label}</span></label>`).join('')}</div>`
// The list beside the page. Each one scrolls to its part and opens it.
const parts = [['your-looks', 'Appearance'], ['your-ais', 'AI providers'], ['schedule-panel', 'Scheduled jobs'], ['your-skills', 'Assistant skills'], ['connect-more', 'More connections'], ['your-privacy', 'Privacy'], ['your-tools', 'Workspace tools']]
export const settingsHtml = (state, esc, interval, failed) => `<div class="settings-frame"><div class="settings-nav" role="navigation" aria-label="Settings">${parts.map(([id, name]) => `<button type="button" data-part="${id}">${name}</button>`).join('')}</div><div id="settings-page">
  <section id="your-ais">${aiSection(state, esc, failed)}</section>
  <section class="preferences" id="your-looks"><h2>Appearance</h2>
    <fieldset id="theme"><legend class="visually-hidden">Theme</legend>
      ${[['system','System'], ['light','Light'], ['dark','Dark']].map(([value, label]) => `<label class="theme-card" data-swatch="${value}">
      <input type="radio" name="theme" value="${value}"><span class="theme-preview" aria-hidden="true"><i></i><i></i><i></i></span><span>${label}</span></label>`).join('')}
    </fieldset>
    <div><span>Accent color</span>${segments('accent', [['blue','Blue'],['green','Green'],['plum','Plum'],['earth','Earth']])}</div>
    <div><span>Chat width</span>${segments('width', [['narrow','Narrow'],['standard','Standard'],['wide','Wide']])}</div>
    <div><span>Text size in chats</span>${segments('text', [['small','Small'],['standard','Standard'],['large','Large'],['larger','Larger']])}</div>
    <div><span>Font of replies</span>${segments('font', [['system','System'],['serif','Serif'],['rounded','Rounded']])}</div>
    <label for="quiet"><span>Reduce motion<small>Minimize transitions and animated indicators.</small></span><input type="checkbox" role="switch" id="quiet"></label>
    <div><span>Keyboard shortcuts</span><button type="button" class="secondary" id="show-keys">View shortcuts</button></div></section>
  <section id="schedule-panel"><details class="fold"><summary>Scheduled jobs</summary>
    <p>Jobs run while Plaindesk is running and this computer is awake, also when no window is open. Times display in your local zone.</p>
    <label class="check-row"><input type="checkbox" id="schedule-background"> <span>Stay in the menu bar when I close the window, while a job is on<small>Off: closing the window of the Mac app quits Plaindesk, and jobs wait until you open it again.</small></span></label>
    <label class="check-row"><input type="checkbox" id="schedule-awake"> <span>Keep this Mac awake while a job is on<small>The screen may still turn off. Closing the lid still puts it to sleep. Uses more battery.</small></span></label>
    <p>Ollama and your own service use text only. Claude and Codex run read-only and can send folder contents to their services. No command approvals. Continuing a chat includes recent messages and appends the answer if the chat stays idle.</p>
    <div id="schedule-form"></div><p role="status"></p><div id="schedule-history"></div>
  </details></section>
  <section id="your-skills"><details class="fold"><summary>Assistant skills</summary>
    <p>Reuse instructions in New chat → Assistants. Choose “Create a skill” to write or import one. Only use trusted text. Never include keys or passwords. Skills stay in this browser until you send a draft.</p>
    <div id="assistant-skills" class="schedule-editor"></div>
  </details></section>
  <section id="connect-more"><details class="fold"><summary>More connections</summary>
    <p>Optional. Everything here is off until you turn it on.</p>
    <details class="fold"><summary>Compatible service</summary><div id="compatible"></div></details>
    <details class="fold"><summary>Local network chat</summary><div class="assistant-picker documents" id="remote"></div></details>
    <details class="fold"><summary>Private messages</summary>${['Telegram','Slack','Discord'].map(bot=>'<details class="fold"><summary>'+bot+'</summary><div class="assistant-picker documents" id="bot-'+bot.toLowerCase()+'"></div></details>').join('')}</details>
    <details class="fold"><summary>Connected tools (MCP)</summary>
    <p>Only Claude Code in Agent mode can request these tools here. Codex, Gemini, Ollama and read-only chats do not use these connections.</p>
    <p>These controls cover requests forwarded to Plaindesk, not tools Claude already permits independently. They do not install or start servers. A tool can send data outside your folder. Review every request.</p>
    <p>Connect an existing local HTTP server at 127.0.0.1 on its /mcp path. Only enable servers you trust. They can read data, make changes or send information online.</p>
    <form id="connect-tool" class="schedule-editor"><label>Short name<input name="label" required maxlength="31" pattern="[a-z][a-z0-9\\-]*"></label><label>Local port<input name="port" type="number" min="1024" max="65535" required></label><button>Add disabled</button></form>
    <div id="connections"></div><p role="status"></p>
    <div id="tool-policy"></div><p role="status"></p>
  </details>
  </details></section>
  <section id="your-privacy"><h2>Privacy &amp; permissions</h2><ul class="plain-list">
    <li>Review suggested edits before saving. Agent mode and direct edits can change files immediately.</li>
    <li>Your chosen provider receives your messages. Ollama runs on this computer.</li>
    <li>Plaindesk saves chats locally. Keep passwords and private keys out of messages.</li></ul>
  </section>
  <section id="your-tools"><details class="advanced-pages"><summary>Workspace tools</summary><p>Workspace activity, tools and folder settings.</p>
    <div class="page-links">${pages.map(([href, name, text]) => `<a href="${href}"><b>${esc(name)}</b><small>${esc(text)}</small></a>`).join('')}</div>
    <label>Refresh interval <select id="interval">${[0, 15, 30, 60].map(n => `<option value="${n}" ${interval === n ? 'selected' : ''}>${n ? n + ' seconds' : 'Only when I ask'}</option>`).join('')}</select></label>
  </details></section></div></div>`
