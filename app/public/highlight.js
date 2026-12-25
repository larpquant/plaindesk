// Colours for code in a reply. One small scanner for all languages: comments, text, numbers and the words that belong to
// the language. Everything goes through `esc`; code in a language it does not know stays plain.
const words = {
  js: 'as async await break case catch class const continue default delete do else export extends false finally for from function if implements import in instanceof interface let new null of private protected public readonly return static super switch this throw true try type typeof undefined var void while yield enum',
  py: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return self True try while with yield match case',
  sh: 'case do done elif else esac exit export fi for function if in local return set then unset while cd echo sudo',
  c: 'abstract as auto bool boolean break byte case catch char class const constexpr continue default defer delete do double else enum extends extern false final finally float fn for func go goto guard if impl implements import in inline int interface internal let long match mod mut namespace new nil null nullptr override package private protected public pub range return self short signed sizeof static string struct super switch template this throw throws trait true try type typedef union unsigned use using val var virtual void volatile where while',
  rb: 'alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require',
  sql: 'select from where and or not in is null insert into values update set delete create table alter drop index view join left right inner outer on group by order having limit offset union all distinct as case when then else end primary key foreign references default like between exists',
  css: '', json: 'true false null', yaml: 'true false null yes no', html: ''
}
const alias = { javascript: 'js', jsx: 'js', ts: 'js', tsx: 'js', typescript: 'js', mjs: 'js', python: 'py', python3: 'py', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', cpp: 'c', 'c++': 'c', cc: 'c', h: 'c', java: 'c', kotlin: 'c', swift: 'c', go: 'c', rust: 'c', rs: 'c', cs: 'c', csharp: 'c', php: 'c', scala: 'c', dart: 'c', ruby: 'rb', postgres: 'sql', mysql: 'sql', scss: 'css', less: 'css', yml: 'yaml', toml: 'yaml', ini: 'yaml', xml: 'html', svg: 'html', vue: 'html' }
const sets = Object.fromEntries(Object.entries(words).map(([k, v]) => [k, new Set(v.split(' ').filter(Boolean))]))
const text = /"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/.source, number = /\b(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)\b/.source, word = /[A-Za-z_$][\w$]*/.source
const slash = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/.source, hash = /(?<=^|\s)#[^\n]*/.source
const make = (comment, string = text) => new RegExp(`(?<c>${comment})|(?<s>${string})|(?<n>${number})|(?<w>${word})`, 'gim')
const scan = {
  js: make(slash, '`(?:\\\\[\\s\\S]|[^`\\\\])*`|' + text), c: make(slash), py: make(hash, '"""[\\s\\S]*?(?:"""|$)|\'\'\'[\\s\\S]*?(?:\'\'\'|$)|' + text), sh: make(hash), rb: make(hash), yaml: make(hash),
  sql: make(/--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/.source), json: make('(?!)'), css: make(/\/\*[\s\S]*?(?:\*\/|$)/.source, text + '|#[\\da-f]{3,8}\\b'),
  html: /(?<c><!--[\s\S]*?(?:-->|$))|(?<k><\/?[\w:-]+|\/?>)|(?<s>"[^"\n]*"|'[^'\n]*')/gi
}
export function highlight(code, name, esc) {
  const lang = alias[name?.toLowerCase()] || name?.toLowerCase()
  // Very long code is drawn plain: it would slow down a reply that is still coming in.
  if (!Object.hasOwn(scan, lang ?? '') || code.length > 40000) return esc(code)
  const mark = (kind, t) => `<span class="tok-${kind}">${esc(t)}</span>`
  let out = '', at = 0
  for (const m of code.matchAll(scan[lang])) {
    const g = m.groups
    out += esc(code.slice(at, m.index))
    at = m.index + m[0].length
    if (g.c != null) out += mark('c', g.c)
    else if (g.s != null) out += mark(['json', 'yaml'].includes(lang) && /^\s*:/.test(code.slice(at, at + 20)) ? 'k' : 's', g.s)
    else if (g.n != null) out += mark('n', g.n)
    else if (g.k != null) out += mark('k', g.k)
    else if (sets[lang].has(lang === 'sql' ? g.w.toLowerCase() : g.w)) out += mark('k', g.w)
    else out += code[at] === '(' ? mark('f', g.w) : esc(g.w)
  }
  return out + esc(code.slice(at))
}
