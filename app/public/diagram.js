// Diagrams. Draws the common kinds people and models write in Mermaid's notation: flowcharts, sequence diagrams, pie
// charts, and bar or line charts. Own code, and only what is listed here: anything else gives null and stays visible as text.
const LETTER = 7.2, LINE = 17
// Wide letters (Chinese, Japanese, Korean, emoji) take about twice the room.
const width = t => [...t].reduce((n, ch) => n + (ch.codePointAt() > 0x2e7f ? 13.5 : LETTER), 0)
const clean = t => t.trim().replace(/^"(.*)"$/s, '$1').replace(/&quot;|#quot;/g, '"').replace(/\*\*|__/g, '')
const lines = t => clean(t).split(/<br\s*\/?>|\\n|\n/i).map(s => s.trim()).filter(Boolean).flatMap(s => {
  const out = []
  for (const w of s.split(/\s+/)) if (out.length && width(out.at(-1) + ' ' + w) < 190) out[out.length - 1] += ' ' + w; else out.push(w)
  return out
}).slice(0, 8)
const n = v => Math.round(v * 10) / 10
const words = (list, x, y, esc, css = '', anchor = 'middle') => `<text class="${css}" text-anchor="${anchor}">${list.map((t, i) => `<tspan x="${n(x)}" y="${n(y + (i - (list.length - 1) / 2) * LINE + 4.5)}">${esc(t)}</tspan>`).join('')}</text>`
// The same drawing always gets the same id, so a reply that is still coming in does not redraw it.
const mark = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) >>> 0; return h.toString(36) }
const picture = (w, h, body, label, esc) => {
  const id = 'arrow-' + mark(body)
  return `<svg class="diagram" role="img" aria-label="${esc(label)}" viewBox="0 0 ${Math.ceil(w)} ${Math.ceil(h)}" width="${Math.ceil(w)}" height="${Math.ceil(h)}" xmlns="http://www.w3.org/2000/svg"><defs><marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="d-head" d="M0 0 10 5 0 10z"/></marker></defs>${body.replaceAll('url(#A)', `url(#${id})`)}</svg>`
}

const SHAPES = [['([', '])', 'pill'], ['[[', ']]', 'box'], ['[(', ')]', 'store'], ['((', '))', 'circle'], ['{{', '}}', 'hex'], ['[/', '/]', 'box'], ['[\\', '\\]', 'box'], ['[', ']', 'box'], ['(', ')', 'round'], ['{', '}', 'choice'], ['>', ']', 'box']]
function flow(source, first, esc) {
  const across = /\b(LR|RL)\b/.test(first), back = /\b(RL|BT)\b/.test(first)
  const nodes = new Map(), edges = [], groups = [], open = []
  // One step: an id, perhaps with a shape and its words. Gives the node and what follows it.
  const node = text => {
    const m = /^\s*([\p{L}\p{N}_][\p{L}\p{N}_.]*(?:-[\p{L}\p{N}_]+)*)/u.exec(text)
    if (!m) return null
    const id = m[1]; let rest = text.slice(m[0].length), shape, label
    for (const [a, b, kind] of SHAPES) if (rest.startsWith(a)) {
      const quoted = rest[a.length] === '"', from = quoted ? rest.indexOf('"', a.length + 1) : a.length, end = rest.indexOf(b, Math.max(from, a.length))
      if (end < 0 || from < 0) return null
      label = rest.slice(a.length, end); shape = kind; rest = rest.slice(end + b.length); break
    }
    rest = rest.replace(/^:::[\w-]+/, '')
    const old = nodes.get(id)
    if (!old) { nodes.set(id, { id, shape: shape || 'box', text: lines(label ?? id), group: open.at(-1) }) }
    else { if (label != null) { old.shape = shape; old.text = lines(label) } old.group ||= open.at(-1) }
    return [id, rest]
  }
  const list = text => { // "A & B"
    const ids = []
    for (;;) { const got = node(text); if (!got) return null; ids.push(got[0]); text = got[1]; const m = /^\s*&/.exec(text); if (!m) return [ids, text]; text = text.slice(m[0].length) }
  }
  for (const line of source.flatMap(l => l.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)).map(l => l.trim()).filter(Boolean)) {
    if (/^(classDef|class|style|linkStyle|click|direction|accTitle|accDescr)\b/.test(line)) continue
    const sub = /^subgraph\s+(.*)$/.exec(line)
    if (sub) { const m = /^([\w-]+)\s*\[(.*)\]$/.exec(sub[1]); const g = { title: clean(m ? m[2] : sub[1]), parent: open.at(-1) }; groups.push(g); open.push(g); continue }
    if (line === 'end') { open.pop(); continue }
    let got = list(line)
    if (!got) return null
    let [from, rest] = got
    while (rest.trim()) {
      const m = /^\s*(<)?(--+|==+|-\.+-?)(?:\s*([^\s|>=.-][^|>]*?)\s*(--+|==+|\.+-))?([>xo])?(?:\s*\|([^|]*)\|)?\s*/.exec(rest)
      if (!m) return null
      got = list(rest.slice(m[0].length))
      if (!got) return null
      const kind = m[2][0] === '=' ? 'thick' : m[2].includes('.') ? 'dotted' : ''
      for (const a of from) for (const b of got[0]) edges.push({ a, b, text: lines(m[6] ?? m[3] ?? ''), kind, head: Boolean(m[5]), tail: Boolean(m[1]) });
      [from, rest] = got
    }
  }
  if (!nodes.size || nodes.size > 80 || edges.length > 160) return null
  // Which layer: as far down as the longest way there. A way back up (a loop) does not count.
  const all = [...nodes.values()], next = new Map(all.map(x => [x.id, []])), state = new Map(), order = []
  for (const e of edges) if (e.a !== e.b) next.get(e.a).push(e)
  const visit = id => { state.set(id, 1); for (const e of next.get(id)) { if (state.get(e.b) === 1) e.back = true; else if (!state.has(e.b)) visit(e.b) } state.set(id, 2); order.unshift(id) }
  for (const x of all) if (!state.has(x.id)) visit(x.id)
  for (const id of order) { const x = nodes.get(id); x.layer ??= 0; for (const e of next.get(id)) if (!e.back) { const y = nodes.get(e.b); y.layer = Math.max(y.layer ?? 0, x.layer + 1) } }
  const layers = []
  for (const x of all) {
    const w = Math.max(...x.text.map(width), 20), h = x.text.length * LINE
    const [px, py] = { choice: [44, 34], circle: [30, 30], hex: [44, 18], pill: [36, 18], store: [28, 30] }[x.shape] || [28, 18]
    x.w = Math.max(w + px, 48); x.h = h + py
    if (x.shape === 'circle') x.w = x.h = Math.max(x.w, x.h)
    ;(layers[x.layer] ??= []).push(x)
  }
  // An edge over several layers bends around the boxes between: it gets a small free place in each of them.
  for (const e of edges) {
    e.way = []
    if (e.back || e.a === e.b) continue
    for (let l = nodes.get(e.a).layer + 1; l < nodes.get(e.b).layer; l++) { const p = { w: 14, h: 14, layer: l, ghost: true }; layers[l].push(p); e.way.push(p) }
  }
  const links = new Map(), tie = (a, b) => { (links.get(a) || links.set(a, []).get(a)).push(b); (links.get(b) || links.set(b, []).get(b)).push(a) }
  for (const e of edges) if (!e.back && e.a !== e.b) { const way = [nodes.get(e.a), ...e.way, nodes.get(e.b)]; way.slice(1).forEach((p, i) => tie(way[i], p)) }
  layers.forEach(l => l.forEach((x, i) => { x.at = i }))
  // Put each box near the ones it is joined to, a few times down and up, so fewer lines cross.
  for (let round = 0; round < 6; round++) for (const l of round % 2 ? [...layers].reverse() : layers) {
    const side = round % 2 ? 1 : -1
    for (const x of l) { const near = (links.get(x) || []).filter(y => y.layer === x.layer + side); x.want = near.length ? near.reduce((s, y) => s + (y.at + .5) / layers[y.layer].length, 0) / near.length : (x.at + .5) / l.length }
    l.sort((a, b) => a.want - b.want); l.forEach((x, i) => { x.at = i })
  }
  const size = x => across ? x.h : x.w, deep = x => across ? x.w : x.h, GAP = 28
  const span = l => l.reduce((s, x) => s + size(x) + GAP, -GAP), widest = Math.max(...layers.map(span))
  const words2 = edges.some(e => e.text.length)
  let y = 0
  for (const l of layers) {
    let x = (widest - span(l)) / 2
    const d = Math.max(...l.map(deep))
    for (const p of l) { p.c = x + size(p) / 2; p.d = y + d / 2; x += size(p) + GAP }
    const label = across && words2 ? Math.max(0, ...edges.flatMap(e => e.text).map(width)) : 0
    y += d + Math.max(words2 ? 58 : 44, label + 34)
  }
  // Move boxes over the middle of what they are joined to, without passing a neighbour.
  for (let round = 0; round < 8; round++) for (const l of round % 2 ? [...layers].reverse() : layers) l.forEach((x, i) => {
    const near = links.get(x); if (!near?.length) return
    const want = near.reduce((s, p) => s + p.c, 0) / near.length
    const low = i ? l[i - 1].c + (size(l[i - 1]) + size(x)) / 2 + GAP : -Infinity, high = i < l.length - 1 ? l[i + 1].c - (size(l[i + 1]) + size(x)) / 2 - GAP : Infinity
    x.c = Math.min(Math.max(want, low), high)
  })
  const every = layers.flat(), depth = Math.max(...every.map(p => p.d + deep(p) / 2))
  if (back) for (const p of every) p.d = depth - p.d
  for (const p of every) { p.x = across ? p.d : p.c; p.y = across ? p.c : p.d }
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }, cover = (x, y) => { box.x0 = Math.min(box.x0, x); box.y0 = Math.min(box.y0, y); box.x1 = Math.max(box.x1, x); box.y1 = Math.max(box.y1, y) }
  for (const p of every) { cover(p.x - p.w / 2, p.y - p.h / 2); cover(p.x + p.w / 2, p.y + p.h / 2) }
  const edgePoint = (p, q) => { // where the line from the middle of p to q leaves p
    const dx = q.x - p.x, dy = q.y - p.y
    if (!dx && !dy) return { x: p.x, y: p.y }
    const w = p.w / 2, h = p.h / 2
    const s = p.shape === 'choice' ? 1 / (Math.abs(dx) / w + Math.abs(dy) / h) : p.shape === 'circle' ? w / Math.hypot(dx, dy) : Math.min(dx ? w / Math.abs(dx) : Infinity, dy ? h / Math.abs(dy) : Infinity)
    return { x: p.x + dx * s, y: p.y + dy * s }
  }
  let under = '', over = '', labels = ''
  const place = (t, x, y) => { if (!t.length) return; const w = Math.max(...t.map(width)) + 10, h = t.length * LINE + 2; cover(x - w / 2, y - h / 2); cover(x + w / 2, y + h / 2); labels += `<rect class="d-label" x="${n(x - w / 2)}" y="${n(y - h / 2)}" width="${n(w)}" height="${n(h)}" rx="4"/>` + words(t, x, y, esc, 'd-small') }
  const right = () => Math.max(...every.map(p => (across ? p.y + p.h / 2 : p.x + p.w / 2)))
  let loops = 0
  for (const e of edges) {
    const a = nodes.get(e.a), b = nodes.get(e.b), css = `class="d-line ${e.kind}"`, ends = (e.head ? ' marker-end="url(#A)"' : '') + (e.tail ? ' marker-start="url(#A)"' : '')
    if (e.back || a === b) {
      // Back up: around the outside, each on its own track.
      const track = right() + 24 + 14 * loops++
      const from = across ? { x: a.x + (a === b ? 12 : 0), y: a.y + a.h / 2 } : { x: a.x + a.w / 2, y: a.y + (a === b ? 8 : 0) }, to = across ? { x: b.x - (a === b ? 12 : 0), y: b.y + b.h / 2 } : { x: b.x + b.w / 2, y: b.y - (a === b ? 8 : 0) }
      under += `<path ${css} d="${across ? `M${n(from.x)} ${n(from.y)}V${n(track)}H${n(to.x)}V${n(to.y)}` : `M${n(from.x)} ${n(from.y)}H${n(track)}V${n(to.y)}H${n(to.x)}`}"${ends}/>`
      cover(across ? to.x : track + 2, across ? track + 2 : to.y)
      place(e.text, across ? (from.x + to.x) / 2 : track, across ? track : (from.y + to.y) / 2)
      continue
    }
    const pts = [a, ...e.way, b], points = [edgePoint(a, pts[1]), ...e.way, edgePoint(b, pts.at(-2))]
    let d = `M${n(points[0].x)} ${n(points[0].y)}`
    points.slice(1).forEach((q, i) => { const p = points[i]; d += across ? `C${n((p.x + q.x) / 2)} ${n(p.y)} ${n((p.x + q.x) / 2)} ${n(q.y)} ${n(q.x)} ${n(q.y)}` : `C${n(p.x)} ${n((p.y + q.y) / 2)} ${n(q.x)} ${n((p.y + q.y) / 2)} ${n(q.x)} ${n(q.y)}` })
    under += `<path ${css} d="${d}"${ends}/>`
    place(e.text, (points[0].x + points[1].x) / 2, (points[0].y + points[1].y) / 2)
  }
  for (const x of all) {
    const l = n(x.x - x.w / 2), t = n(x.y - x.h / 2), w = n(x.w), h = n(x.h), r = n(x.x + x.w / 2), b = n(x.y + x.h / 2), cx = n(x.x), cy = n(x.y)
    over += { choice: `<path class="d-box" d="M${cx} ${t} ${r} ${cy} ${cx} ${b} ${l} ${cy}z"/>`, circle: `<circle class="d-box" cx="${cx}" cy="${cy}" r="${n(x.w / 2)}"/>`, hex: `<path class="d-box" d="M${l + 12} ${t}H${r - 12}L${r} ${cy} ${r - 12} ${b}H${l + 12}L${l} ${cy}z"/>`,
      store: `<path class="d-box" d="M${l} ${t + 7}a${n(x.w / 2)} 7 0 0 1 ${w} 0V${b - 7}a${n(x.w / 2)} 7 0 0 1-${w} 0zM${l} ${t + 7}a${n(x.w / 2)} 7 0 0 0 ${w} 0"/>` }[x.shape] || `<rect class="d-box" x="${l}" y="${t}" width="${w}" height="${h}" rx="${x.shape === 'pill' ? n(x.h / 2) : x.shape === 'round' ? 10 : 4}"/>`
    over += words(x.text, x.x, x.y + (x.shape === 'store' ? 4 : 0), esc)
  }
  let frames = ''
  // Groups are drawn as a frame around their boxes, the outer ones first.
  for (const g of groups) {
    const inside = all.filter(x => { for (let p = x.group; p; p = p.parent) if (p === g) return true; return false })
    if (!inside.length) continue
    let level = 0; for (const x of inside) { let k = 0; for (let p = x.group; p && p !== g; p = p.parent) k++; level = Math.max(level, k) }
    const m = 12 + level * 10, x0 = Math.min(...inside.map(p => p.x - p.w / 2)) - m, y0 = Math.min(...inside.map(p => p.y - p.h / 2)) - m - 16, x1 = Math.max(Math.max(...inside.map(p => p.x + p.w / 2)) + m, x0 + width(g.title) + 20), y1 = Math.max(...inside.map(p => p.y + p.h / 2)) + m
    cover(x0, y0); cover(x1, y1)
    frames += `<rect class="d-group" x="${n(x0)}" y="${n(y0)}" width="${n(x1 - x0)}" height="${n(y1 - y0)}" rx="8"/>` + words([g.title], x0 + 10, y0 + 13, esc, 'd-small', 'start')
  }
  const M = 12
  return picture(box.x1 - box.x0 + 2 * M, box.y1 - box.y0 + 2 * M, `<g transform="translate(${n(M - box.x0)} ${n(M - box.y0)})">${frames}${under}${over}${labels}</g>`, 'Flowchart: ' + all.slice(0, 12).map(x => x.text.join(' ')).join(', '), esc)
}

function sequence(source, esc) {
  const people = new Map(), items = []
  const person = (id, name) => { id = id.trim(); if (!people.has(id)) people.set(id, { text: lines(name ?? id) }); else if (name) people.get(id).text = lines(name); return people.get(id) }
  let numbers = false, depth = 0
  for (const line of source) {
    let m
    if (/^(activate|deactivate|title|accTitle|accDescr|create|destroy|box)\b/.test(line)) continue
    if (/^autonumber\b/.test(line)) { numbers = true; continue }
    if ((m = /^(?:participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/.exec(line))) { person(m[1], m[2]); continue }
    if ((m = /^note\s+(over|left of|right of)\s+([^:]+):\s*(.*)$/i.exec(line))) { items.push({ note: lines(m[3]), side: m[1].toLowerCase(), who: m[2].split(',').map(x => person(x)) }); continue }
    if ((m = /^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/.exec(line))) { items.push({ start: m[1] === 'rect' ? '' : m[1], text: m[1] === 'rect' ? '' : m[2], depth: depth++ }); continue }
    if ((m = /^(else|and|option)\b\s*(.*)$/.exec(line)) && depth) { items.push({ split: m[2], depth: depth - 1 }); continue }
    if (line === 'end') { if (depth) items.push({ end: true, depth: --depth }); continue }
    m = /^(.+?)\s*(<<--?>>|--?>>|--?>|--?x|--?\))\s*([+-])?\s*([^:]+?)\s*(?::\s*(.*))?$/.exec(line)
    if (!m) return null
    items.push({ a: person(m[1]), b: person(m[4]), text: lines(m[5] ?? ''), dotted: m[2].startsWith('--') || m[2].startsWith('<<--'), head: !/^--?>$/.test(m[2]) })
  }
  const list = [...people.values()]
  if (!list.length || list.length > 14 || items.length > 120 || depth) return null
  list.forEach((p, i) => { p.i = i; p.w = Math.max(70, Math.max(...p.text.map(width)) + 26) })
  // Room between two neighbours for the longest words that go over there.
  const gap = list.slice(1).map((p, i) => (p.w + list[i].w) / 2 + 24)
  for (const it of items) if (it.a && it.a !== it.b) {
    const [l, r] = [Math.min(it.a.i, it.b.i), Math.max(it.a.i, it.b.i)], need = Math.max(0, ...it.text.map(width)) + 34, have = gap.slice(l, r).reduce((s, v) => s + v, 0)
    if (need > have) for (let k = l; k < r; k++) gap[k] += (need - have) / (r - l)
  }
  list.forEach((p, i) => { p.x = i ? list[i - 1].x + gap[i - 1] : list[0].w / 2 + 30 })
  const top = Math.max(...list.map(p => p.text.length)) * LINE + 16
  let y = top + 34, body = '', frames = '', number = 0, right = list.at(-1).x + list.at(-1).w / 2 + 30, left = 0
  const open = []
  for (const it of items) {
    if (it.start != null) { open.push({ y, it, splits: [] }); y += 34; continue }
    if (it.split != null) { open.at(-1)?.splits.push([y - 6, it.split]); y += 26; continue }
    if (it.end) { const f = open.pop(); frames += `<rect class="d-group" x="${6 + it.depth * 6}" y="${n(f.y - 14)}" width="@${it.depth}" height="${n(y - f.y)}" rx="6"/>` + (f.it.start ? words([f.it.start + (f.it.text ? ' · ' + clean(f.it.text) : '')], 14 + it.depth * 6, f.y, esc, 'd-small', 'start') : '') + f.splits.map(([at, t]) => `<path class="d-line dotted" d="M${6 + it.depth * 6} ${n(at)}h@${it.depth}"/>` + words([clean(t)], 14 + it.depth * 6, at + 12, esc, 'd-small', 'start')).join(''); y += 14; continue }
    if (it.note) {
      const w = Math.max(...it.note.map(width), 30) + 20, h = it.note.length * LINE + 12, xs = it.who.map(p => p.x), mid = (Math.min(...xs) + Math.max(...xs)) / 2
      const x = it.side === 'left of' ? Math.min(...xs) - w - 10 : it.side === 'right of' ? Math.max(...xs) + 10 : mid - Math.max(w, Math.max(...xs) - Math.min(...xs) + 40) / 2, full = it.side === 'over' ? Math.max(w, Math.max(...xs) - Math.min(...xs) + 40) : w
      body += `<rect class="d-note" x="${n(x)}" y="${n(y - 12)}" width="${n(full)}" height="${n(h)}" rx="4"/>` + words(it.note, x + full / 2, y - 12 + h / 2, esc, 'd-small')
      left = Math.min(left, x - 6); right = Math.max(right, x + full + 10); y += h + 14; continue
    }
    const text = numbers ? [`${++number}. ${it.text[0] ?? ''}`, ...it.text.slice(1)] : it.text
    y += Math.max(0, text.length - 1) * LINE
    const css = `class="d-line ${it.dotted ? 'dotted' : ''}"${it.head ? ' marker-end="url(#A)"' : ''}`
    if (it.a === it.b) { body += `<path ${css} d="M${n(it.a.x)} ${n(y)}h34v18h-34"/>` + words(text, it.a.x + 42, y + 9, esc, 'd-small', 'start'); right = Math.max(right, it.a.x + 52 + Math.max(0, ...text.map(width))); y += 48 }
    else { body += words(text, (it.a.x + it.b.x) / 2, y - 12 - (text.length - 1) * LINE / 2, esc, 'd-small') + `<path ${css} d="M${n(it.a.x)} ${n(y)}H${n(it.b.x)}"/>`; y += 38 }
  }
  y += 4
  frames = frames.replace(/@(\d+)/g, (_, d) => n(right - left - 12 - 12 * d))
  const heads = list.map(p => `<path class="d-life" d="M${n(p.x)} ${top + 4}V${n(y)}"/><rect class="d-box" x="${n(p.x - p.w / 2)}" y="4" width="${n(p.w)}" height="${top}" rx="4"/>` + words(p.text, p.x, 4 + top / 2, esc)).join('')
  return picture(right - left, y + 8, `<g transform="translate(${n(-left)} 0)">${frames}${heads}${body}</g>`, 'Sequence diagram: ' + list.map(p => p.text.join(' ')).join(', '), esc)
}

function pie(first, source, esc) {
  let title = /\btitle\s+(.+)$/.exec(first)?.[1] || ''; const showData = /\bshowData\b/.test(first), parts = []
  for (const line of source) {
    const t = /^title\s+(.+)$/.exec(line), m = /^"([^"]+)"\s*:\s*(\d+(?:\.\d+)?)$/.exec(line)
    if (t) title = t[1]; else if (m) parts.push([m[1], Number(m[2])]); else return null
  }
  const total = parts.reduce((s, p) => s + p[1], 0), top = title ? 30 : 6, R = 84
  if (!total || parts.length > 12) return null
  let at = -Math.PI / 2, body = title ? words([title], 8, 14, esc, 'd-title', 'start') : ''
  const cx = R + 8, cy = top + R + 4
  parts.forEach(([name, v], i) => {
    const turn = v / total * Math.PI * 2, end = at + turn
    body += turn > 6.283 ? `<circle class="d-c${i % 8}" cx="${cx}" cy="${cy}" r="${R}"/>` : v ? `<path class="d-slice d-c${i % 8}" d="M${cx} ${cy}L${n(cx + R * Math.cos(at))} ${n(cy + R * Math.sin(at))}A${R} ${R} 0 ${turn > Math.PI ? 1 : 0} 1 ${n(cx + R * Math.cos(end))} ${n(cy + R * Math.sin(end))}z"/>` : ''
    at = end
    const y = top + 14 + i * 22
    body += `<rect class="d-c${i % 8}" x="${cx + R + 26}" y="${y - 6}" width="12" height="12" rx="3"/>` + words([name + ' · ' + (showData ? v + ' · ' : '') + Math.round(v / total * 1000) / 10 + '%'], cx + R + 46, y, esc, 'd-small', 'start')
  })
  const w = cx + R + 60 + Math.max(...parts.map(p => width(p[0]) + (showData ? 110 : 60)))
  return picture(Math.max(w, width(title) + 24), Math.max(top + 2 * R + 12, top + parts.length * 22 + 10), body, 'Pie chart: ' + parts.map(p => p.join(' ')).join(', '), esc)
}

function chart(source, esc) {
  let title = '', names = null, yTitle = '', low, high; const series = []
  const values = t => t.split(',').map(x => x.trim().replace(/^"|"$/g, ''))
  for (const line of source) {
    let m
    if ((m = /^title\s+"?(.+?)"?$/.exec(line))) title = m[1]
    else if ((m = /^x-axis\s+(?:"[^"]*"\s*|[^[\]]*?)\[(.+)\]$/.exec(line))) names = values(m[1])
    else if ((m = /^y-axis\s+(?:"([^"]*)"|([^\d-][^\d]*?))?\s*(?:(-?[\d.]+)\s*-->\s*(-?[\d.]+))?$/.exec(line))) { yTitle = (m[1] ?? m[2] ?? '').trim(); if (m[3]) { low = +m[3]; high = +m[4] } }
    else if ((m = /^(bar|line)\s+(?:"[^"]*"\s*)?\[(.+)\]$/.exec(line))) series.push([m[1], values(m[2]).map(Number)])
    else return null
  }
  const count = Math.max(0, ...series.map(s => s[1].length))
  if (!count || count > 60 || series.some(s => s[1].some(v => !Number.isFinite(v)))) return null
  names ??= Array.from({ length: count }, (_, i) => String(i + 1))
  const all = series.flatMap(s => s[1]), min = Math.min(low ?? 0, ...all), max = Math.max(high ?? -Infinity, ...all, min + 1e-9)
  const raw = (max - min) / 5, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find(k => k * power >= raw) * power
  const from = Math.floor(min / step + 1e-9) * step, to = Math.ceil(max / step - 1e-9) * step, marks = []
  for (let v = from; v <= to + step / 2; v += step) marks.push(+v.toPrecision(10))
  const slot = Math.max(34, Math.min(80, 520 / count), ...names.slice(0, count).map(t => Math.min(width(t), 110) + 12)), leftSide = Math.max(...marks.map(v => width(v.toLocaleString('en')))) + 16
  const top = (title ? 28 : 8) + (yTitle ? 18 : 0), H = 200, W = slot * count, Y = v => top + H - (v - from) / (to - from) * H
  let body = (title ? words([title], 4, 12, esc, 'd-title', 'start') : '') + (yTitle ? words([yTitle], 4, top - 12, esc, 'd-small', 'start') : '')
  for (const v of marks) body += `<path class="d-grid" d="M${n(leftSide)} ${n(Y(v))}h${n(W)}"/>` + words([v.toLocaleString('en')], leftSide - 8, Y(v), esc, 'd-small', 'end')
  const bars = series.filter(s => s[0] === 'bar').length; let bar = 0
  series.forEach(([kind, list], k) => {
    if (kind === 'bar') { const w = Math.min(46, slot * .7) / bars, off = -w * bars / 2 + w * bar++; list.forEach((v, i) => { const a = Y(Math.max(v, Math.max(0, from))), b = Y(Math.min(v, Math.max(0, from))); body += `<rect class="d-c${k % 8}" x="${n(leftSide + slot * (i + .5) + off)}" y="${n(a)}" width="${n(w - 1)}" height="${n(Math.max(b - a, .5))}" rx="2"><title>${esc((names[i] ?? '') + ': ' + v)}</title></rect>` }) }
    else body += `<polyline class="d-plot d-s${k % 8}" points="${list.map((v, i) => n(leftSide + slot * (i + .5)) + ',' + n(Y(v))).join(' ')}"/>` + list.map((v, i) => `<circle class="d-c${k % 8}" cx="${n(leftSide + slot * (i + .5))}" cy="${n(Y(v))}" r="3"><title>${esc((names[i] ?? '') + ': ' + v)}</title></circle>`).join('')
  })
  names.slice(0, count).forEach((t, i) => { body += words([width(t) > 110 ? t.slice(0, 14) + '…' : t], leftSide + slot * (i + .5), top + H + 16, esc, 'd-small') })
  return picture(leftSide + W + 10, top + H + 32, body, 'Chart' + (title ? ': ' + title : ''), esc)
}

export function diagram(source, esc) {
  if (source.length > 20000) return null
  const all = source.replace(/^---\n[\s\S]*?\n---\n/, '').split('\n').map(l => l.replace(/^\s*%%.*$/, '').trim()).filter(Boolean), first = all.shift() || ''
  try {
    if (/^(graph|flowchart)\b/.test(first)) return flow([...(first.includes(';') ? [first.slice(first.indexOf(';') + 1)] : []), ...all], first, esc)
    if (/^sequenceDiagram\b/.test(first)) return sequence(all, esc)
    if (/^pie\b/.test(first)) return pie(first, all, esc)
    if (/^xychart(-beta)?\b/.test(first) && !/horizontal/.test(first)) return chart(all, esc)
  } catch { /* shown as text */ }
  return null
}
