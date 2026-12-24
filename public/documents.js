import { cleanTable, rowsOf } from './table.js'
import { csvTable } from './preview.js'

async function request(action) {
  const response = await fetch('/api/documents', { method: 'POST', headers: { 'X-Plaindesk': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(action) })
  const result = await response.json()
  if (!response.ok) throw Error(result.error || 'Could not open this file.')
  return result
}

export function documents(esc, project, answer, append) {
  const dialog = document.createElement('dialog')
  dialog.className = 'assistant-picker documents'
  dialog.innerHTML = '<h2>Documents</h2><p>Work locally with text and cell values only. Layout, formulas and media are left out. Originals stay unchanged.</p>' +
    '<label>Open a file up to 8 MB<input type="file" accept=".docx,.xlsx,.pptx,.csv,.odt,.ods,.odp"></label><select aria-label="Sheet in file order" hidden></select>' +
    '<label>Save as<select id="doc-kind"><option value="docx">Word</option><option value="xlsx">Excel</option><option value="csv">CSV</option><option value="pptx">PowerPoint</option><option value="odt">OpenDocument text</option><option value="ods">OpenDocument spreadsheet</option></select></label>' +
    '<p id="doc-tip"></p><label>Contents<textarea rows="8"></textarea></label><div id="cleaning"><button id="clean">Trim spaces and remove blank or duplicate rows</button><button id="restore" hidden>Undo cleaning</button></div><section class="file-result"></section>' +
    '<label>File name without extension<input type="text" maxlength="60"></label><p role="status"></p>' +
    '<div><button id="doc-close">Close</button><button id="doc-append">Add to draft</button><button id="doc-undo" hidden>Undo save</button><button id="doc-save">Save in Downloads</button></div>'
  const find = selector => dialog.querySelector(selector)
  const file = find('input'), sheet = find('select'), kind = find('#doc-kind'), editor = find('textarea'), view = find('section')
  const name = find('input[type=text]'), status = find('[role=status]'), undo = find('#doc-undo'), save = find('#doc-save')
  let id, pages, before
  const restore = find('#restore')
  find('#clean').onclick = () => {
    try {
      const result = cleanTable(editor.value)
      before = editor.value
      editor.value = result.text
      editor.oninput()
      restore.hidden = false
      status.textContent = result.removed + ' rows removed. Review before saving.'
    } catch (error) { status.textContent = error.message }
  }
  restore.onclick = () => { editor.value = before; editor.oninput(); status.textContent = 'Cleaning undone.' }
  function preview() {
    restore.hidden = true
    find('#cleaning').hidden = !['xlsx', 'ods', 'csv'].includes(kind.value)
    find('#doc-tip').textContent = {
      csv: 'Use commas between cells. Quote cells containing commas or line breaks.',
      odt: 'Each line starts a paragraph.',
      ods: 'Use commas between cells. Saves the displayed sheet as text.',
      docx: 'Each line starts a paragraph.',
      xlsx: 'Separate cells with commas. Each cell is saved as text. Only the displayed sheet is saved.',
      pptx: 'Put --- on its own line between slides. Up to 12 lines and 700 characters per slide.'
    }[kind.value]
    view.innerHTML = !find('#cleaning').hidden ? csvTable(editor.value, esc) :
      (kind.value === 'pptx' ? editor.value.split(/\n[ \t]*---[ \t]*\n/) : [editor.value]).map(page => '<pre>' + esc(page) + '</pre>').join('<hr>')
  }
  function busy(on) {
    for (const field of dialog.querySelectorAll('button,input,textarea,select')) field.disabled = on
  }
  file.onchange = async () => {
    const item = file.files[0]
    if (!item) return
    busy(true)
    try {
      if (item.size > 8388608) throw Error('Choose a file under 8 MB.')
      const format = item.name.split('.').pop().toLowerCase()
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = () => reject(Error('Could not open this file.'))
        reader.readAsDataURL(item)
      })
      if (!['csv','docx','pptx','xlsx','odt','ods','odp'].includes(format)) throw Error('Choose a CSV, Word, PowerPoint, OpenDocument or Excel file.')
      const result = format === 'csv' ? { pages: [new TextDecoder('utf-8', { fatal: true }).decode(await item.arrayBuffer())] } : await request({ op: 'read', data, format })
      if (format === 'csv') {
        if (result.pages[0].length > 524288 || result.pages[0].includes('\0')) throw Error('Use a smaller CSV file.')
        rowsOf(result.pages[0])
      }
      kind.value = format === 'odp' ? 'pptx' : format
      pages = result.pages
      sheet.hidden = !['xlsx','ods'].includes(format) || pages.length < 2
      sheet.replaceChildren()
      if (!sheet.hidden) pages.forEach((_, i) => sheet.add(new Option('Sheet ' + (i + 1), i)))
      editor.value = pages.join(['xlsx','ods'].includes(format) ? '' : '\n---\n')
      if (['xlsx','ods'].includes(format)) editor.value = pages[0]
      name.value = item.name.slice(0, -(format.length + 1)) + ' copy'
      status.textContent = ''
      preview()
    } catch (error) { status.textContent = error.message }
    finally { file.value = ''; busy(false) }
  }
  sheet.onchange = () => { editor.value = pages[sheet.value]; preview() }
  editor.oninput = () => { if (!sheet.hidden) pages[sheet.value] = editor.value; preview() }
  kind.onchange = preview
  save.onclick = async () => {
    busy(true)
    try {
      const result = await request({ op: 'save', name: name.value.trim(), format: kind.value, text: editor.value })
      id = result.id
      undo.hidden = false
      status.textContent = 'Saved ' + name.value.trim() + '.' + kind.value + ' in Downloads.'
    } catch (error) { status.textContent = error.message }
    finally { busy(false) }
  }
  undo.onclick = async () => {
    busy(true)
    try {
      await request({ op: 'undo', id })
      status.textContent = 'Removed the last saved copy.'
      undo.hidden = true
    } catch (error) { status.textContent = error.message }
    finally { busy(false) }
  }
  find('#doc-close').onclick = () => dialog.close()
  find('#doc-append').onclick = () => { dialog.close(); append(editor.value) }
  if (project) folderTools(dialog, project)
  editor.value = answer
  preview()
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
}

function folderTools(dialog, project) {
  const group = document.createElement('details')
  group.innerHTML = '<summary>Organize folder</summary><p></p><label>Start each name with<input maxlength="30"></label><div><button>Review names</button><button>Review sorting by file type</button></div><pre></pre><p role="status"></p><button hidden>Apply these moves</button>'
  group.querySelector('p').textContent = 'Documents and pictures directly in ' + project + '. Close this window to finish and give up undo.'
  const [prefix, sort, apply] = group.querySelectorAll('button'), status = group.querySelector('[role=status]')
  let id, undo = false
  const send = op => request({ type:'organize', project, op, id, prefix: group.querySelector('input').value })
  async function run(op) {
    prefix.disabled = sort.disabled = apply.disabled = true
    try {
      if (op === 'sort' || op === 'prefix') {
        if (id) await send('discard')
        id = null
        apply.hidden = true
        group.querySelector('pre').textContent = ''
        const plan = await send(op)
        id = plan.id
        group.querySelector('pre').textContent = plan.files.map(item => item.from + ' → ' + item.to).join('\n')
        status.textContent = 'Review all ' + plan.files.length + ' moves.'
        apply.hidden = false
      } else {
        await send(op)
        undo = op === 'apply'
        status.textContent = undo ? 'Files moved.' : 'Moves undone.'
        apply.textContent = undo ? 'Undo moves' : 'Apply these moves'
        if (!undo) { id = null; apply.hidden = true; group.querySelector('pre').textContent = '' }
      }
    } catch (error) { status.textContent = error.message }
    finally { prefix.disabled = sort.disabled = undo; apply.disabled = false }
  }
  prefix.onclick = () => run('prefix')
  sort.onclick = () => run('sort')
  apply.onclick = () => run(undo ? 'undo' : 'apply')
  dialog.addEventListener('close', () => { if (id) send('discard').catch(() => {}) })
  dialog.append(group)
}
