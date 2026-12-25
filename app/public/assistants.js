const storageKey = 'chat-assistants'
const skillKey = 'assistant-skills'
const builtIns = [
  { name: 'Check numbers', instructions: 'Check units, dates and totals. Show your arithmetic and flag any values you cannot reconcile.' },
  { name: 'Plain English', instructions: 'Use short sentences, explain unfamiliar terms and end with one clear next step.' },
  { name: 'Check evidence', instructions: 'Separate observations from assumptions. For each important claim, identify the supporting source or mark it unverified.' }
]

export function readSkills(json) {
  const list = [...builtIns]
  for (const item of JSON.parse(json || '[]')) {
    const { name, instructions } = profile(item.name, item.instructions, '')
    if (list.some(entry => entry.name.toLowerCase() === name.toLowerCase())) throw Error('Choose a different skill name.')
    list.push({ name, instructions })
  }
  return list
}

export async function importSkill(file) {
  if (!/\.(md|txt|markdown)$/i.test(file.name) || file.size > 16000) throw Error('Choose a short text or Markdown file.')
  const text = await file.text()
  if (/[\x00-\x08\ufffd]/.test(text)) throw Error('Choose a readable text file.')
  return profile(file.name.replace(/\.[^.]+$/, ''), text, '')
}

export function manageSkills(root, esc) {
  let list
  try { list = readSkills(localStorage.getItem(skillKey)) }
  catch { root.textContent = 'Could not load skills from browser storage.'; return }
  function draw(index) {
    const current = list[index], editable = index >= builtIns.length
    root.innerHTML = `<label for="skill-choice">Skill</label><select id="skill-choice">${list.map(item => '<option>' + esc(item.name) + '</option>').join('')}<option>Create a skill…</option></select>
      <label>Name<input type="text" maxlength="60" value="${esc(current?.name || '')}" ${current ? 'readonly' : ''}></label>
      <label>Instructions<textarea maxlength="4000" rows="5" ${editable ? '' : 'readonly'}>${esc(current?.instructions || '')}</textarea></label>
      ${!current ? '<label>Import text or Markdown<input type="file" accept=".md,.txt,.markdown"></label>' : ''}
      <p role="status"></p>${editable ? '<button type="button">Save skill</button>' : ''}
      ${current && editable ? '<button type="button" class="remove">Delete</button>' : ''}`
    const field = selector => root.querySelector(selector)
    const select = field('select'), status = field('[role=status]'), name = field('input'), rules = field('textarea')
    select.selectedIndex = index
    select.onchange = () => draw(select.selectedIndex)
    if (!editable) return
    if (!current) field('[type=file]').onchange = async event => {
      const file = event.target.files[0]
      if (!file) return
      try {
        const item = await importSkill(file)
        name.value = item.name
        rules.value = item.instructions
        status.textContent = 'Review these instructions before saving.'
      } catch (error) { status.textContent = error.message }
    }
    function save(remove) {
      try {
        const next = list.slice(builtIns.length)
        if (remove) next.splice(index - builtIns.length, 1)
        else next[index - builtIns.length] = { name: name.value, instructions: rules.value }
        const checked = readSkills(JSON.stringify(next))
        if (remove) {
          const profiles = JSON.parse(localStorage.getItem(storageKey) || '[]')
          for (const item of profiles) if (Array.isArray(item.skills)) item.skills = item.skills.filter(value => value !== current.name)
          localStorage.setItem(storageKey, JSON.stringify(profiles))
        }
        localStorage.setItem(skillKey, JSON.stringify(checked.slice(builtIns.length)))
        list = checked
        draw(remove ? 0 : index)
        field('[role=status]').textContent = remove ? 'Skill deleted.' : 'Skill saved.'
      } catch (error) { status.textContent = error.message }
    }
    field('button').onclick = () => save(false)
    if (current) field('.remove').onclick = () => {
      if (confirm('Delete this skill? Saved assistants will lose this instruction.')) save(true)
    }
  }
  draw(0)
}
export const templates = [
  ['Documents', 'Ask who will read this and what decision they need to make. Draft a clear document with a short summary, descriptive headings and next steps. Mark missing facts in brackets.'],
  ['Spreadsheets', 'Identify the columns, units and missing values. Explain any cleanup before changing data. Provide a tidy table, spreadsheet formulas and a check that totals match the source.'],
  ['Slides', 'Ask about audience and speaking time. Plan a short presentation with one point per slide. Give each slide a headline, supporting evidence, a visual suggestion and speaker notes.'],
  ['Research', 'Clarify the research question. Separate evidence from interpretation. Cite only sources you actually consulted, flag gaps and conflicting evidence, and suggest what to verify next.'],
  ['Writing', 'Keep my voice and meaning. Ask about audience and tone if unclear. Give a concise revision first, then explain important edits. Do not add factual claims.']
].map(([name, instructions]) => ({ name, instructions, preferred: '' }))

export const specialists = [
  ['Academic writing', 'Ask for my research question, source list and citation style. Build an argument outline linking each claim to supplied evidence. Distinguish original results, prior work and limitations. Leave a citation needed marker wherever support is missing. Never invent a reference.'],
  ['Personal coaching', 'Ask one question at a time about my goal, available time and obstacles. Let me pick one small experiment for the coming week. Agree how to measure it and what to reconsider at the next check-in.'],
  ['Job description', 'Ask about the work, pay range, location and application process. Draft a clear posting focused on outcomes. Separate essential qualifications from skills people can learn on the job. Flag missing details for my review. Do not publish anything.'],
  ['Presentation pitch', 'Ask who will listen and what decision I want. Turn my evidence into a sequence of slides covering the problem, approach, proof, costs, alternatives and request. Flag speculative numbers. Give a speaking cue and likely audience question for each slide.'],
  ['Interface review', 'Walk through the main user task from the material I supply. Check keyboard use, small screens, text contrast, mistakes and recovery. Separate observed problems from untested concerns. Prioritize the three most useful changes and describe how to verify each.'],
  ['Process diagrams', 'Ask where the process starts and ends, who acts and what can go wrong. Draft a Mermaid flowchart with short quoted labels, explicit decision branches and no links or executable directives. Add a plain text walkthrough for readers without a diagram viewer.'],
  ['Project notes', 'Ask about my goal and success criteria. Draft a Markdown project notebook with decisions, open questions, next steps and dated evidence. When I provide existing notes, preserve their history and suggest only the changes needed for this session.'],
  ['Story partner', 'Ask about the setting, characters, tone and boundaries. Keep a short continuity record of established facts and unresolved threads. Write one scene at a time and leave my character’s choices to me.'],
  ['Plaindesk help', 'Help me use Plaindesk. Ask which screen I see and what I tried. Give one short step at a time. Settings → AI providers shows installation and sign-in steps. New chat → Assistants adds instructions to a draft. Settings → Assistant skills stores reusable text. Preview appears for supported saved files. Settings → Scheduled jobs runs Ollama, Claude, Codex or your own service at the times you choose, while Plaindesk runs. Projects breaks down a larger goal for review. Agent mode can change files directly. Never recommend disabling approvals or sharing secrets. If the answer is unclear, say so and ask for the exact error with personal details removed.']
].map(([name, instructions]) => ({ name, instructions, preferred: '' }))
const starters = [...templates, ...specialists]

export function profile(name, instructions, preferred) {
  if (![name, instructions, preferred].every(value => typeof value === 'string')) throw Error('Invalid assistant.')
  name = name.trim()
  instructions = instructions.trim()
  if (!name || name.length > 60 || !instructions || instructions.length > 4000 || preferred.length > 256)
    throw Error('Enter a name and instructions within the limits.')
  return { name, instructions, preferred }
}

export function prepare(item, choices, draft, skills = []) {
  if (item.preferred && !choices.includes(item.preferred)) throw Error('That AI is unavailable. Choose another AI first.')
  const selected = skills.filter(skill => item.skills?.includes(skill.name))
  const prompt = [item.instructions, ...selected.map(skill => skill.name + '\n' + skill.instructions), draft].join('\n\n')
  if (prompt.length > 100000) throw Error('Choose fewer skills or shorten your draft.')
  return { prompt, who: item.preferred }
}

export function chooseAssistant(choices, label, esc, draft, use) {
  const dialog = document.createElement('dialog')
  dialog.className = 'assistant-picker'
  dialog.setAttribute('aria-label', 'Assistants')
  document.body.append(dialog)
  dialog.onclose = () => dialog.remove()
  let custom = [], skills
  try {
    skills = readSkills(localStorage.getItem(skillKey))
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]')
    custom = saved.map(item => ({ ...profile(item.name, item.instructions, item.preferred), skills: Array.isArray(item.skills) ? item.skills : [] }))
  } catch {
    dialog.textContent = 'Could not read saved assistants. Close this window and check browser storage.'
    const close = document.createElement('button')
    close.textContent = 'Close'
    close.onclick = () => dialog.close()
    dialog.append(close)
    dialog.showModal()
    return
  }

  function draw(index) {
    const list = [...starters, ...custom], current = list[index], editable = index >= starters.length
    const preferred = current?.preferred || ''
    dialog.innerHTML = `<h2>Assistants</h2>
      <label>Start with<select id="assistant-list">${list.map((item, position) => `<option value="${position}">${esc(item.name)}</option>`).join('')}<option value="${list.length}">Create your own…</option></select></label>
      <label>Name<input maxlength="60" id="assistant-name" value="${esc(current?.name || '')}" ${editable ? '' : 'readonly'}></label>
      <label>Instructions<textarea rows="6" maxlength="4000" id="assistant-rules">${esc(current?.instructions || '')}</textarea></label>
      <label>Preferred AI<select id="assistant-ai"><option value="">Keep current AI</option>
        ${preferred && !choices.includes(preferred) ? `<option value="${esc(preferred)}">Unavailable — choose another AI</option>` : ''}
        ${choices.map(choice => `<option value="${esc(choice)}">${esc(label(choice))}</option>`).join('')}</select></label>
      <fieldset><legend>Skills for this draft</legend>${skills.map(skill => `<label class="skill"><input type="checkbox" ${current?.skills?.includes(skill.name) ? 'checked' : ''}>${esc(skill.name)}</label>`).join('')}</fieldset>
      <p>Manage skills in Settings. Instructions go into your draft for review. Saved assistants stay in this browser. Don’t include passwords or keys.</p>
      <p role="status"></p><div><button id="assistant-close">Cancel</button>
      ${editable ? `${current ? '<button id="assistant-delete">Delete</button>' : ''}<button id="assistant-save">Save</button>` : ''}
      <button class="primary" id="assistant-use">Add to draft</button></div>`
    const field = selector => dialog.querySelector(selector)
    const select = field('#assistant-list'), provider = field('#assistant-ai')
    select.selectedIndex = index
    provider.value = preferred
    select.onchange = () => draw(select.selectedIndex)
    field('#assistant-close').onclick = () => dialog.close()
    const perform = action => {
      try {
        const item = profile(field('#assistant-name').value, field('#assistant-rules').value, provider.value)
        const boxes = dialog.querySelectorAll('.skill input')
        item.skills = skills.filter((_, i) => boxes[i].checked).map(skill => skill.name)
        const result = prepare(item, choices, draft, skills)
        if (action === 'use') { dialog.close(); use(result); return }
        if (list.some((entry, position) => position !== index && entry.name.toLowerCase() === item.name.toLowerCase()))
          throw Error('Choose a different name.')
        const next = custom.slice()
        next[index - starters.length] = item
        persist(next, index)
      } catch (error) { field('[role=status]').textContent = error.message }
    }
    function persist(next, position) {
      try { localStorage.setItem(storageKey, JSON.stringify(next)) }
      catch { field('[role=status]').textContent = 'Could not save. Check browser storage.'; return }
      custom = next
      draw(position)
      field('[role=status]').textContent = 'Saved.'
    }
    field('#assistant-use').onclick = () => perform('use')
    if (editable) field('#assistant-save').onclick = () => perform('save')
    if (editable && current) field('#assistant-delete').onclick = () => {
      if (confirm('Delete this assistant?')) persist(custom.filter((item, position) => position !== index - starters.length), 0)
    }
  }
  draw(0)
  dialog.showModal()
}
