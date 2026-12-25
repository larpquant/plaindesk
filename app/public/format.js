// Turns an AI reply (Markdown) into page HTML: headings, lists, tables, quotes, code, bold, italics and links.
// Everything the AI wrote is escaped with `esc`; only the tags written here reach the page, and only http(s) links.
import { highlight } from './highlight.js'
import { math } from './math.js'
import { diagram } from './diagram.js'
const DEPTH = 8
const link = (url, text) => `<a href="${url}" rel="noopener noreferrer" target="_blank">${text}</a>`
// A web address may hold one level of brackets, as in https://en.wikipedia.org/wiki/Orbit_(film).
const WEB = /https?:\/\/(?:[^\s<>"'`()]|\([^\s<>"'`()]*\))+/.source
const INLINE = new RegExp([
  // Formulas: \( … \), $$ … $$, and $ … $ when it cannot be an amount of money or a name such as $HOME.
  /\\\((?<tex>[^\n]{1,1500}?)\\\)|\$\$(?<tex2>[^$\n]{1,1500})\$\$|(?<![\w$\\])\$(?=[^\s$])(?<tex3>[^$\n`]{0,600}?[^\s$\\`])\$(?![\w$])/,
  /\\(?<plain>[\\`*_{}[\]()#+.!|~<>-])/,
  /``(?<code2>[^\n]{1,300}?)``(?!`)|`(?<code>[^`\n]+)`/,
  /!?\[(?<name>[^[\]\n]{1,300})\]\((?:(?<url>WEB)(?:\s+"[^"\n]{0,200}")?|(?<file>(?=[^()\s]*[./])[^\s<>"'`():]{1,300}(?::\d+(?:[-:]\d+)?)?))\)/,
  /(?<bare>https?:\/\/(?:[^\s<>"'`[\]()]|\([^\s<>"'`[\]()]*\))*(?:[^\s<>"'`[\]().,;:!*?]|\([^\s<>"'`[\]()]*\)))/,
  // Bold may hold italics; "__" needs a space inside, so a name like __init__ stays as it is.
  /\*\*(?=\S)(?<bold>(?:[^*\n]|\*(?!\*)|\*(?=\*\*(?!\*)))+?)\*\*(?!\*)|(?<!\w)__(?=[^\s_]+\s)(?<bold2>[^_\n]*[^\s_])__(?!\w)/,
  /(?<![\w*])\*(?=[^\s*])(?<italic>[^*\n]*[^\s*])\*(?![\w*])|(?<!\w)_(?=[^\s_])(?<italic2>[^_\n]*[^\s_])_(?!\w)/,
  /~~(?=\S)(?<gone>[^~\n]*\S)~~/,
  /(?<br><br\s*\/?>)/
].map(r => r.source.replace('WEB', () => WEB)).join('|'), 'g')

// `cell`: inside a table, where <br> is the only way to start a new line. `linked`: inside a link, which holds no other.
function inline(text, esc, { cell = false, linked = false } = {}) {
  const inner = t => inline(t, esc, { cell, linked })
  let out = '', at = 0
  for (const m of text.matchAll(INLINE)) {
    const g = m.groups, bold = g.bold ?? g.bold2, italic = g.italic ?? g.italic2, code = g.code ?? g.code2?.trim()
    out += esc(text.slice(at, m.index))
    at = m.index + m[0].length
    const tex = g.tex ?? g.tex2 ?? g.tex3
    if (tex != null) out += (g.tex3 == null || !/\s/.test(tex) || /[\\^_=+<>{}]/.test(tex)) && math(tex, esc) || esc(m[0])
    else if (g.plain != null) out += esc(g.plain)
    else if (code != null) out += `<code>${esc(code)}</code>`
    else if (linked && (g.url ?? g.file ?? g.bare) != null) out += esc(m[0])
    else if (g.url != null) out += link(esc(g.url), inline(g.name, esc, { cell, linked: true }))
    // A file in the folder cannot be opened from here: show its name, and its path when you point at it.
    else if (g.file != null) out += `<code title="${esc(g.file)}">${esc(g.name.replaceAll('`', ''))}</code>`
    else if (g.bare != null) out += link(esc(g.bare), esc(g.bare))
    else if (bold != null) out += `<b>${inner(bold)}</b>`
    else if (italic != null) out += `<i>${inner(italic)}</i>`
    else if (g.gone != null) out += `<del>${inner(g.gone)}</del>`
    else out += cell ? '<br>' : esc(g.br)
  }
  return out + esc(text.slice(at))
}

const indent = line => line.length - line.trimStart().length
const strip = (line, n) => line.slice(Math.min(n, indent(line)))
const fence = line => /^\s*(`{3,}|~{3,})[^`]*$/.exec(line)?.[1]
// A formula on lines of its own: $$ … $$ or \[ … \]. Gives the formula and the first line after it.
const formula = (lines, i) => {
  const open = /^\s*(\$\$|\\\[)/.exec(lines[i])?.[1]
  if (!open) return null
  const close = open === '$$' ? '$$' : '\\]', part = []
  let rest = lines[i].trim().slice(2)
  for (let n = i; n < lines.length && n < i + 60; rest = lines[++n]) {
    if (rest == null || (n > i && !rest.trim() && !part.join('').trim())) return null
    const at = rest.indexOf(close)
    if (at >= 0) return rest.slice(at + 2).replace(/^[.,;]/, '').trim() ? null : { tex: [...part, rest.slice(0, at)].join('\n'), next: n + 1 }
    part.push(rest)
  }
  return null
}
const codeBox = (html, lang = '') => `<pre class="chat-code"${/^[\w+#.-]{1,20}$/.test(lang) ? ` data-lang="${lang}"` : ''}><button type="button" class="copy-code">Copy</button><code>${html}</code></pre>`
const heading = line => /^ {0,3}(#{1,6})\s+(\S.*)$/.exec(line)
const rule = line => /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)
const item = line => /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\S.*)$/.exec(line)
const ordered = m => /\d/.test(m[2])
const cells = line => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replaceAll('\\|', '|'))
const table = (line, next) => {
  if (!line.includes('|') || !next?.includes('|') || !/^[\s|:-]+$/.test(next)) return false
  const delimiters = cells(next)
  return cells(line).length === delimiters.length && delimiters.every(c => /^:?-+:?$/.test(c))
}

function blocks(lines, esc, depth) {
  if (depth > DEPTH) return `<p>${lines.map(l => inline(l.trim(), esc)).join('<br>')}</p>`
  let out = '', i = 0
  // Does this line start something other than a paragraph?
  const starts = n => fence(lines[n]) || heading(lines[n]) || rule(lines[n]) || /^\s*>/.test(lines[n]) || table(lines[n], lines[n + 1]) || formula(lines, n)
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    const mark = fence(line)
    if (mark) {
      const code = [], pad = indent(line), lang = line.trim().slice(mark.length).trim().split(/[\s{:,]/)[0]
      let closed = false
      for (i++; i < lines.length; i++) {
        const t = lines[i].trim()
        if (t.length >= mark.length && t === mark[0].repeat(t.length)) { i++; closed = true; break }
        code.push(strip(lines[i], pad))
      }
      const text = code.join('\n'), drawn = closed && lang.toLowerCase() === 'mermaid' && diagram(text, esc)
      out += drawn ? `<figure class="diagram-box"><div class="diagram-view">${drawn}</div><details><summary>Show as text</summary>${codeBox(esc(text))}</details></figure>` : codeBox(highlight(text, lang, esc), lang)
      continue
    }
    const eq = formula(lines, i)
    if (eq) { const drawn = math(eq.tex, esc, true); out += drawn ? `<div class="formula">${drawn}</div>` : codeBox(esc(eq.tex.trim())); i = eq.next; continue }
    const head = heading(line)
    if (head) { const h = 'h' + Math.min(head[1].length + 2, 5); out += `<${h}>${inline(head[2].trim(), esc)}</${h}>`; i++; continue }
    if (rule(line)) { out += '<hr>'; i++; continue }
    if (/^\s*>/.test(line)) {
      const quote = []
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*> ?/, ''))
      out += `<blockquote>${blocks(quote, esc, depth + 1)}</blockquote>`
      continue
    }
    if (table(line, lines[i + 1])) {
      const width = cells(line).length
      const row = (l, tag) => { const c = cells(l); return `<tr>${Array.from({ length: width }, (_, n) => `<${tag}>${inline(c[n] ?? '', esc, { cell: true })}</${tag}>`).join('')}</tr>` }
      let body = ''
      const top = row(line, 'th')
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) body += row(lines[i], 'td')
      out += `<div class="md-table"><table><thead>${top}</thead><tbody>${body}</tbody></table></div>`
      continue
    }
    const first = item(line)
    if (first) {
      const base = first[1].length, items = []
      let inner = 0
      while (i < lines.length) {
        const l = lines[i], m = item(l)
        if (!l.trim()) {
          // A blank line stays inside the list only when the list goes on after it.
          let n = i + 1
          while (n < lines.length && !lines[n].trim()) n++
          const after = n < lines.length && item(lines[n])
          if (n < lines.length && (indent(lines[n]) > base || (after && ordered(after) === ordered(first)))) { items.at(-1).push(''); i++; continue }
          break
        }
        if (m && m[1].length <= base + 1 && !rule(l)) {
          if (m[1].length < base || ordered(m) !== ordered(first)) break
          inner = m[1].length + m[2].length + Math.min(m[3].length, 4)
          items.push([m[4]])
        } else if (items.length && indent(l) > base) items.at(-1).push(strip(l, inner))
        else break
        i++
      }
      const tag = ordered(first) ? 'ol' : 'ul', from = ordered(first) ? parseInt(first[2], 10) : 1
      out += `<${tag}${from !== 1 ? ` start="${from}"` : ''}>${items.map(x => {
        const task = /^\[([ xX])\](?:\s+|$)/.exec(x[0])
        if (task) x[0] = x[0].slice(task[0].length)
        const content = blocks(x, esc, depth + 1).replace(/^<p>([\s\S]*?)<\/p>/, '$1')
        return task ? `<li class="task-list-item"><input type="checkbox" disabled${task[1].toLowerCase() === 'x' ? ' checked' : ''} aria-label="${task[1].toLowerCase() === 'x' ? 'Completed' : 'Not completed'}"> ${content}</li>` : `<li>${content}</li>`
      }).join('')}</${tag}>`
      continue
    }
    const text = [line.trim()]
    for (i++; i < lines.length && lines[i].trim(); i++) {
      const m = item(lines[i])
      // "1." starts a list in the middle of a paragraph; "2024. " does not.
      if (starts(i) || (m && (!ordered(m) || parseInt(m[2], 10) === 1))) break
      text.push(lines[i].trim())
    }
    out += `<p>${text.map(l => inline(l, esc)).join('<br>')}</p>`
  }
  return out
}

export const format = (text, esc) => blocks(String(text ?? '').replace(/\r\n?/g, '\n').split('\n'), esc, 0)
