export function rowsOf(text) {
  const rows = []
  let row = [], value = '', quoted = false, ended = false, cells = 0
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  for (let i = 0; i <= source.length; i++) {
    const c = source[i]
    if (c === undefined && quoted) throw Error('Close the quoted cell first.')
    if (c === '"' && quoted && source[i + 1] === '"') { value += '"'; i++ }
    else if (c === '"' && (quoted || (!value && !ended))) { ended = quoted; quoted = !quoted }
    else if (!quoted && (c === ',' || c === '\n' || c === undefined)) {
      if (c === undefined && !value && !row.length && !ended) break
      if (++cells > 20000 || value.length > 32767) throw Error('Use a smaller table.')
      row.push(value)
      value = ''
      ended = false
      if (c !== ',') { rows.push(row); row = [] }
    } else if (ended) throw Error('Check the quotes around a cell.')
    else value += c
  }
  return rows
}

export const asCsv = rows => rows.map(row => row.map(value =>
  /[",\n\r]/.test(value) || !value ? '"' + value.replaceAll('"', '""') + '"' : value).join(',')).join('\n')


export function cleanTable(text) {
  const rows = rowsOf(text), seen = new Set(), kept = []
  for (const row of rows) {
    const clean = row.map(value => value.trim()), key = JSON.stringify(clean)
    if (!clean.some(Boolean) || seen.has(key)) continue
    seen.add(key)
    kept.push(clean)
  }
  return { text: asCsv(kept), removed: rows.length - kept.length }
}

export function safeCsv(text) {
  const rows = rowsOf(text)
  if (!rows.length || rows.some(row => row.some(value => /^[\s\u0000-\u001f]*[=+@＝＋－＠-]/u.test(value) && !/^-?\d+(\.\d+)?$/.test(value))))
    throw Error('Use Excel to save formula-like entries safely as text.')
  return asCsv(rows)
}
