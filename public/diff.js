// Keep the line endings for comparison, including the last newline.
// Exact LCS diff in linear memory: trim shared ends, then Hirschberg on the middle.
export function diffLines(before, after) {
  const lines = text => text?.match(/[^\n]*\n|[^\n]+$/g) || []
  const a = lines(before), b = lines(after)
  const rows = []
  const fw = new Uint32Array(b.length + 1), bw = new Uint32Array(b.length + 1)
  const same = (i, j) => rows.push([' ', i + 1, j + 1, a[i]])
  const del = i => rows.push(['-', i + 1, '', a[i]])
  const add = j => rows.push(['+', '', j + 1, b[j]])
  // out[k] = LCS length of a[i0..i1) and b[j0..j0+k)
  const forward = (i0, i1, j0, j1, out) => {
    const m = j1 - j0
    out.fill(0, 0, m + 1)
    for (let i = i0; i < i1; i++) {
      const line = a[i]
      let diag = 0
      for (let k = 1; k <= m; k++) {
        const up = out[k]
        out[k] = line === b[j0 + k - 1] ? diag + 1 : (up > out[k - 1] ? up : out[k - 1])
        diag = up
      }
    }
  }
  // out[k] = LCS length of a[i0..i1) and b[j1-k..j1)
  const reverse = (i0, i1, j0, j1, out) => {
    const m = j1 - j0
    out.fill(0, 0, m + 1)
    for (let i = i1 - 1; i >= i0; i--) {
      const line = a[i]
      let diag = 0
      for (let k = 1; k <= m; k++) {
        const up = out[k]
        out[k] = line === b[j1 - k] ? diag + 1 : (up > out[k - 1] ? up : out[k - 1])
        diag = up
      }
    }
  }
  const solve = (i0, i1, j0, j1) => {
    while (i0 < i1 && j0 < j1 && a[i0] === b[j0]) same(i0++, j0++)
    let tail = 0
    while (i0 < i1 - tail && j0 < j1 - tail && a[i1 - 1 - tail] === b[j1 - 1 - tail]) tail++
    i1 -= tail
    j1 -= tail
    if (i0 === i1) for (let j = j0; j < j1; j++) add(j)
    else if (j0 === j1) for (let i = i0; i < i1; i++) del(i)
    else if (i1 - i0 === 1) {
      let hit = -1
      for (let j = j0; j < j1; j++) if (a[i0] === b[j]) { hit = j; break }
      if (hit < 0) {
        del(i0)
        for (let j = j0; j < j1; j++) add(j)
      } else {
        for (let j = j0; j < hit; j++) add(j)
        same(i0, hit)
        for (let j = hit + 1; j < j1; j++) add(j)
      }
    } else {
      const mid = (i0 + i1) >> 1, m = j1 - j0
      forward(i0, mid, j0, j1, fw)
      reverse(mid, i1, j0, j1, bw)
      let split = 0, best = -1
      for (let k = 0; k <= m; k++) {
        const score = fw[k] + bw[m - k]
        if (score > best) { best = score; split = k }
      }
      solve(i0, mid, j0, j0 + split)
      solve(mid, i1, j0 + split, j1)
    }
    for (let t = 0; t < tail; t++) same(i1 + t, j1 + t)
  }
  solve(0, a.length, 0, b.length)
  return rows
}

// One file's diff as HTML: line numbers, +/- marks, and visible markers for invisible characters.
export function renderDiff(file, esc, id = '') {
  const rows = diffLines(file.before, file.after)
  const count = sign => rows.filter(row => row[0] === sign).length
  const lines = rows.map(([sign, old, next, line]) => {
    const type = sign === '+' ? 'added' : sign === '-' ? 'removed' : 'context'
    const visible = line.replace(/\n$/, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, c => '⟨U+' + c.charCodeAt(0).toString(16).padStart(4, '0') + '⟩')
    return `<span class="diff-${type}"><i>${old}</i><i>${next}</i> ${sign} ${esc(visible)}${line.endsWith('\n') ? '' : ' ⟨no newline⟩'}</span>`
  }).join('')
  const kind = file.before === null ? 'New file · ' : file.after === null ? 'Deleted · ' : ''
  return `<article ${id ? `id="${id}"` : ''} tabindex="-1"><h4>${esc(file.target)} · ${kind}+${count('+')} / −${count('-')}</h4><pre class="diff" tabindex="0">${lines}</pre></article>`
}
