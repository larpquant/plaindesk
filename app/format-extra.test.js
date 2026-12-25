import test from 'node:test';
import assert from 'node:assert/strict';
import { format } from './public/format.js';
import { math } from './public/math.js';
import { diagram } from './public/diagram.js';
import { highlight } from './public/highlight.js';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const f = t => format(t, esc);
// Every tag is closed in the right order, and no attribute can run anything.
const whole = html => { const open = []; for (const [, end, name, rest] of html.matchAll(/<(\/?)([a-zA-Z]+)((?:"[^"]*"|[^">])*)>/g)) { assert.ok(!/\son\w+=|style=/i.test(rest.replace(/"[^"]*"/g, '""')), rest); if (['input', 'br', 'hr'].includes(name)) continue; if (end) assert.equal(open.pop(), name); else if (!rest.endsWith('/')) open.push(name); } assert.deepEqual(open, []); return html; };

test('formulas become MathML, money and unknown commands stay as written', () => {
  whole(math('\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}', esc)); assert.match(math('x_i^2', esc), /<msubsup><mi>x<\/mi><mi>i<\/mi><mn>2<\/mn><\/msubsup>/);
  whole(math('\\sum_{i=1}^{n} i = \\left(\\frac{n(n+1)}{2}\\right)', esc)); whole(math('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', esc)); whole(math("f'(x) = \\lim_{h \\to 0} \\text{if } h", esc));
  assert.equal(math('\\unknowncmd{x}', esc), null); assert.equal(math('\\frac{1}', esc), null); assert.equal(math('{'.repeat(500), esc), null);
  assert.match(f('Area \\(\\pi r^2\\) and $E=mc^2$ here'), /Area <math.*<\/math> and <math.*<\/math> here/);
  for (const t of ['It costs $5 and $10.', 'Between $5-$10', 'Use $HOME/$USER now', 'US$ 5 or $ 6']) assert.equal(f(t), '<p>' + t + '</p>');
  assert.match(f('So:\n$$\na = b\n$$\nDone'), /^<p>So:<\/p><div class="formula"><math display="block".*<\/div><p>Done<\/p>$/s);
  assert.match(f('\\[ x \\]'), /class="formula"/); assert.equal(f('$$ not closed'), '<p>$$ not closed</p>');
  assert.ok(!whole(f('$<img src=x onerror=alert(1)>$')).includes('<img')); assert.ok(!whole(f('$\\text{<script>}^2$')).includes('<script'));
});
test('code gets colours in known languages only, and the text stays the same', () => {
  const code = 'const a = "x // no"; // yes <b>\nfoo(12)';
  const html = highlight(code, 'js', esc);
  assert.match(html, /<span class="tok-k">const<\/span>/); assert.match(html, /<span class="tok-s">&quot;x \/\/ no&quot;<\/span>/); assert.match(html, /tok-c">\/\/ yes &lt;b&gt;/); assert.match(html, /tok-f">foo/);
  for (const lang of ['js', 'python', 'bash', 'json', 'html', 'css', 'sql', 'yaml', 'swift', 'constructor', '__proto__', '', undefined])
    assert.equal(highlight(code, lang, esc).replace(/<\/?span[^>]*>/g, ''), esc(code), String(lang));
  whole(f('```python\nprint("hi")\n```'));
});
test('flowcharts, sequences, pies and charts are drawn; everything else stays text', () => {
  const flow = whole(diagram('flowchart TD\n  A[Start] --> B{Is it <ok>?}\n  B -- yes --> C([Done])\n  B -->|no| D[(Store)]\n  D -.-> A\n  subgraph one [Group]\n    C --> E((End))\n  end\n  A & D ==> E', esc));
  for (const t of ['Start', 'Is it &lt;ok&gt;?', 'yes', 'no', 'Store', 'Group', 'End']) assert.ok(flow.includes(t), t);
  assert.equal((flow.match(/marker-end/g) || []).length, 7); assert.ok(!/NaN|Infinity|undefined/.test(flow));
  assert.equal((diagram('graph TD\n A --> B\n subgraph Later\n B\n end', esc).match(/d-group/g) || []).length, 1, 'a box named before its group still goes into it');
  const seq = whole(diagram('sequenceDiagram\n participant A as Alice\n A->>+B: Hello & <hi>\n Note over A,B: Think\n loop Every day\n B-->>-A: Yes\n end\n alt good\n A->>A: self\n else bad\n B-xA: no\n end', esc));
  assert.ok(seq.includes('Hello &amp; &lt;hi&gt;') && seq.includes('loop · Every day') && !/NaN|Infinity|undefined|@\d/.test(seq));
  const pie = whole(diagram('pie title Pets\n "Dogs" : 3\n "Cats" : 1', esc)); assert.match(pie, /Dogs · 75%/);
  const chart = whole(diagram('xychart-beta\n title "Sales"\n x-axis [jan, feb]\n y-axis "Money" 0 --> 100\n bar [20, 90]\n line [-5, 60]', esc)); assert.ok(!/NaN/.test(chart) && chart.includes('Money'));
  for (const t of ['gantt\n title x', 'flowchart TD\n A --> ', 'flowchart TD\n !!!', 'pie\n "a" : 0', '', 'sequenceDiagram\n loop x\n A->>B: y']) assert.equal(diagram(t, esc), null, t);
  assert.match(whole(f('```mermaid\ngraph LR\nA-->B\n```')), /^<figure class="diagram-box">/); assert.match(f('```mermaid\ngraph LR\nA-->B'), /^<pre/);
});
