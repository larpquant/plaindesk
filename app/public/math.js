// Formulas. Turns the everyday part of LaTeX into MathML, which every current browser draws by itself. Gives null when it
// meets something it does not know, so the page can show the formula as it was written instead of a wrong one.
const greek = 'alpha:α beta:β gamma:γ delta:δ epsilon:ϵ varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ iota:ι kappa:κ lambda:λ mu:μ nu:ν xi:ξ pi:π varpi:ϖ rho:ρ varrho:ϱ sigma:σ varsigma:ς tau:τ upsilon:υ phi:ϕ varphi:φ chi:χ psi:ψ omega:ω Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ Upsilon:Υ Phi:Φ Psi:Ψ Omega:Ω infty:∞ partial:∂ nabla:∇ hbar:ℏ ell:ℓ Re:ℜ Im:ℑ aleph:ℵ emptyset:∅ varnothing:∅ angle:∠ triangle:△ degree:° imath:ı jmath:ȷ'
const operators = 'times:× cdot:⋅ div:÷ pm:± mp:∓ ast:∗ star:⋆ circ:∘ bullet:∙ oplus:⊕ otimes:⊗ odot:⊙ leq:≤ le:≤ geq:≥ ge:≥ neq:≠ ne:≠ approx:≈ equiv:≡ sim:∼ simeq:≃ cong:≅ propto:∝ ll:≪ gg:≫ in:∈ notin:∉ ni:∋ subset:⊂ subseteq:⊆ supset:⊃ supseteq:⊇ cup:∪ cap:∩ setminus:∖ land:∧ wedge:∧ lor:∨ vee:∨ neg:¬ lnot:¬ forall:∀ exists:∃ nexists:∄ to:→ rightarrow:→ leftarrow:← leftrightarrow:↔ Rightarrow:⇒ implies:⟹ Leftarrow:⇐ Leftrightarrow:⇔ iff:⟺ mapsto:↦ longrightarrow:⟶ uparrow:↑ downarrow:↓ mid:∣ parallel:∥ perp:⊥ vdash:⊢ models:⊨ ldots:… cdots:⋯ dots:… vdots:⋮ ddots:⋱ prime:′ therefore:∴ because:∵ langle:⟨ rangle:⟩ lfloor:⌊ rfloor:⌋ lceil:⌈ rceil:⌉ lvert:| rvert:| vert:| lVert:‖ rVert:‖ Vert:‖ colon::'
const big = 'sum:∑ prod:∏ coprod:∐ int:∫ iint:∬ iiint:∭ oint:∮ bigcup:⋃ bigcap:⋂ bigoplus:⨁ bigotimes:⨂'
const table = s => new Map(s.split(' ').map(x => [x.slice(0, x.indexOf(':')), x.slice(x.indexOf(':') + 1)]))
const GREEK = table(greek), OPS = table(operators), BIG = table(big)
const NAMES = new Set('sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh log ln lg exp det dim ker deg gcd hom arg Pr'.split(' ')), LIMITS = new Set('lim max min sup inf limsup liminf argmax argmin'.split(' '))
const ACCENT = { hat: '^', widehat: '^', bar: '¯', overline: '¯', vec: '→', dot: '˙', ddot: '¨', tilde: '~', widetilde: '~' }
const SPACE = { ',': '0.17em', ':': '0.22em', ';': '0.28em', ' ': '0.33em', quad: '1em', qquad: '2em', '!': '0' }
const FONT = { mathbb: [0x1d538, 0x1d552, { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' }], mathcal: [0x1d49c, 0x1d4b6, { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' }], mathbf: [0x1d400, 0x1d41a, {}], boldsymbol: [0x1d400, 0x1d41a, {}] }
const FENCE = { matrix: ['', ''], pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''], array: ['', ''], aligned: ['', ''], align: ['', ''], 'align*': ['', ''], gathered: ['', ''], split: ['', ''] }

export function math(source, esc, block = false) {
  const tokens = source.match(/\\(?:[a-zA-Z]+\*?|[\s\S])|[\s]+|\d+(?:\.\d+)?|[\s\S]/g) || []
  if (tokens.length > 3000) return null
  let i = 0, deep = 0
  const skip = () => { while (/^\s+$/.test(tokens[i] ?? '')) i++ }
  const row = list => list.length === 1 ? list[0] : `<mrow>${list.join('')}</mrow>`
  const raw = () => { // the text between braces, as written
    skip(); if (tokens[i] !== '{') throw 0
    let n = 1, out = ''
    for (i++; ; i++) { const t = tokens[i]; if (t == null) throw 0; if (t === '{') n++; else if (t === '}' && !--n) { i++; return out } out += t }
  }
  const argument = () => { skip(); if (tokens[i] == null || tokens[i] === '}') throw 0; return atom() }
  const fence = side => {
    skip(); let t = tokens[i++]
    if (t == null) throw 0
    if (t === '.') return ''
    if (t[0] === '\\') t = { '\\{': '{', '\\}': '}', '\\|': '‖' }[t] || OPS.get(t.slice(1))
    if (!t || !/^[()[\]{}|/⟨⟩⌊⌋⌈⌉‖↑↓]$/.test(t)) throw 0
    return `<mo fence="true" stretchy="true" form="${side}">${esc(t)}</mo>`
  }
  const until = end => { const list = []; for (;;) { skip(); if (tokens[i] == null) { if (end) throw 0; return list } if (tokens[i] === end) { i++; return list } if (!end && tokens[i] === '}') throw 0; list.push(scripted()) } }
  function environment(name) {
    const [open, close] = FENCE[name] ?? (() => { throw 0 })()
    if (name === 'array') raw()
    const rows = [[[]]]
    for (;;) {
      skip(); const t = tokens[i]
      if (t == null) throw 0
      if (t === '&') { i++; rows.at(-1).push([]) } else if (t === '\\\\') { i++; rows.push([[]]) } else if (t === '\\hline') i++
      else if (t === '\\end') { i++; if (raw() !== name) throw 0; break } else rows.at(-1).at(-1).push(scripted())
    }
    if (rows.at(-1).every(c => !c.length)) rows.pop()
    const align = /align|split/.test(name) ? ' columnalign="right left"' : name === 'cases' ? ' columnalign="left left"' : ''
    const body = `<mtable${align}${/align|split|gather/.test(name) ? ' displaystyle="true"' : ''}>${rows.map(r => `<mtr>${r.map(c => `<mtd>${c.join('')}</mtd>`).join('')}</mtr>`).join('')}</mtable>`
    const edge = (f, side) => f ? `<mo fence="true" stretchy="true" form="${side}">${esc(f)}</mo>` : ''
    return `<mrow>${edge(open, 'prefix')}${body}${edge(close, 'postfix')}</mrow>`
  }
  let limits = false
  function atom() {
    if (++deep > 60) throw 0
    try {
      const t = tokens[i++]; limits = false
      if (t === '{') return row(until('}'))
      if (t === '}' || t === '&' || t === '#' || t === '$' || t === '%') throw 0
      if (/^\d/.test(t)) return `<mn>${t}</mn>`
      if (/^[a-zA-Z]$/.test(t)) return `<mi>${t}</mi>`
      if (t[0] !== '\\') return t === "'" ? '<mo>′</mo>' : /[\p{L}]/u.test(t) ? `<mi>${esc(t)}</mi>` : `<mo${/[()[\]|]/.test(t) ? ' stretchy="false"' : ''}>${esc(t === '-' ? '−' : t === '*' ? '∗' : t)}</mo>`
      const name = t.slice(1)
      if (GREEK.has(name)) return `<mi>${GREEK.get(name)}</mi>`
      if (OPS.has(name)) return `<mo stretchy="false">${esc(OPS.get(name))}</mo>`
      if (BIG.has(name)) { limits = !/int/.test(name); return `<mo largeop="true"${limits ? ' movablelimits="true"' : ''}>${BIG.get(name)}</mo>` }
      if (NAMES.has(name)) return `<mi>${name}</mi><mspace width="0.17em"/>`
      if (LIMITS.has(name)) { limits = true; return `<mo movablelimits="true">${name.replace(/^(lim|arg)(?=.)/, '$1 ')}</mo>` }
      if (Object.hasOwn(SPACE, name)) return `<mspace width="${SPACE[name]}"/>`
      if ('{}%$#&_'.includes(name)) return `<mo stretchy="false">${esc(name)}</mo>`
      if (name === '|') return '<mo stretchy="false">‖</mo>'
      if (['frac', 'dfrac', 'tfrac', 'cfrac'].includes(name)) return `<mfrac>${argument()}${argument()}</mfrac>`
      if (name === 'binom') return `<mrow><mo>(</mo><mfrac linethickness="0">${argument()}${argument()}</mfrac><mo>)</mo></mrow>`
      if (name === 'sqrt') { skip(); if (tokens[i] !== '[') return `<msqrt>${argument()}</msqrt>`; i++; const n = row(until(']')); return `<mroot>${argument()}${n}</mroot>` }
      if (['text', 'textrm', 'textbf', 'textit', 'mbox'].includes(name)) return `<mtext>${esc(raw()).replace(/^ | $/g, '\u00a0')}</mtext>`
      if (['mathrm', 'operatorname', 'operatorname*', 'mathit', 'mathsf', 'mathtt'].includes(name)) { const s = raw(); if (/[\\{}$]/.test(s)) throw 0; return `<mi mathvariant="normal">${esc(s.trim())}</mi>` }
      if (Object.hasOwn(FONT, name)) {
        const [up, low, other] = FONT[name], s = raw()
        if (!/^[A-Za-z]+$/.test(s)) throw 0
        return `<mi>${[...s].map(ch => other[ch] || String.fromCodePoint(ch <= 'Z' ? up + ch.charCodeAt() - 65 : low + ch.charCodeAt() - 97)).join('')}</mi>`
      }
      if (Object.hasOwn(ACCENT, name)) return `<mover accent="true">${argument()}<mo stretchy="${/^(wide|over)/.test(name)}">${ACCENT[name]}</mo></mover>`
      if (name === 'underline') return `<munder>${argument()}<mo stretchy="true">_</mo></munder>`
      if (name === 'left') { const open = fence('prefix'), list = []; for (;;) { skip(); if (tokens[i] == null) throw 0; if (tokens[i] === '\\right') { i++; return `<mrow>${open}${list.join('')}${fence('postfix')}</mrow>` } if (tokens[i] === '\\middle') { i++; list.push(fence('infix')) } else list.push(scripted()) } }
      if (['big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr'].includes(name)) return fence('infix')
      if (name === 'begin') return environment(raw())
      if (['displaystyle', 'textstyle', 'limits', 'nolimits', 'nonumber'].includes(name)) return ''
      throw 0
    } finally { deep-- }
  }
  function scripted() {
    let base = atom(), over = limits, low, high, marks = 0
    for (;;) {
      skip(); const t = tokens[i]
      if (t === '\\limits') { i++; over = true } else if (t === '_' && !low) { i++; low = argument() } else if (t === '^' && !high) { i++; high = argument() }
      else if (t === "'" && !high) { i++; marks++ } else break
    }
    if (marks) high = `<mo>${'′'.repeat(marks)}</mo>`
    if (!low && !high) return base
    if (!base) base = '<mrow></mrow>'
    if (/^<mi>.*<mspace/.test(base)) base = `<mrow>${base}</mrow>`
    const [sub, sup, both] = over ? ['munder', 'mover', 'munderover'] : ['msub', 'msup', 'msubsup']
    return low && high ? `<${both}>${base}${low}${high}</${both}>` : low ? `<${sub}>${base}${low}</${sub}>` : `<${sup}>${base}${high}</${sup}>`
  }
  try {
    const body = until()
    if (!body.join('')) return null
    return `<math${block ? ' display="block"' : ''} aria-label="${esc(source.trim())}"><mrow>${body.join('')}</mrow></math>`
  } catch (error) { if (error === 0) return null; throw error }
}
