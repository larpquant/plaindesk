import { test } from 'node:test';
import assert from 'node:assert/strict';
import { format } from './public/format.js';
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const f = text => format(text, esc);

test('headings, lists and paragraphs become real ones', () => {
  assert.equal(f('# Plan\n\nHello there\nfriend'), '<h3>Plan</h3><p>Hello there<br>friend</p>');
  assert.equal(f('- one\n- two'), '<ul><li>one</li><li>two</li></ul>');
  assert.equal(f('Steps:\n1. first\n2. second'), '<p>Steps:</p><ol><li>first</li><li>second</li></ol>');
  assert.equal(f('3. third\n4. fourth'), '<ol start="3"><li>third</li><li>fourth</li></ol>');
  assert.equal(f('- a\n  - b\n  - c\n- d'), '<ul><li>a<ul><li>b</li><li>c</li></ul></li><li>d</li></ul>');
  assert.equal(f('1. a\n\n2. b'), '<ol><li>a</li><li>b</li></ol>', 'a blank line does not restart the list');
});

test('tables, quotes and lines', () => {
  assert.equal(f('| a | b |\n|---|:-:|\n| 1 | **2** |'), '<div class="md-table"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><b>2</b></td></tr></tbody></table></div>');
  assert.equal(f('> careful\n> now'), '<blockquote><p>careful<br>now</p></blockquote>');
  assert.equal(f('a\n\n---\n\nb'), '<p>a</p><hr><p>b</p>');
  assert.equal(f('a | b\nplain'), '<p>a | b<br>plain</p>', 'a line with a bar is not a table');
});

test('bold, italics, code and links inside a line', () => {
  assert.equal(f('**b** and *i* and `x*y*z`'), '<p><b>b</b> and <i>i</i> and <code>x*y*z</code></p>');
  assert.equal(f('2 * 3 * 4 and snake_case_name'), '<p>2 * 3 * 4 and snake_case_name</p>');
  assert.equal(f('[site](https://a.b/c) https://x.y/z.'), '<p><a href="https://a.b/c" rel="noopener noreferrer" target="_blank">site</a> <a href="https://x.y/z" rel="noopener noreferrer" target="_blank">https://x.y/z</a>.</p>');
});

test('code blocks keep their text, also while still being written', () => {
  assert.equal(f('```js\n# not a heading\n- x\n```\nafter'), '<pre class="chat-code" data-lang="js"><button type="button" class="copy-code">Copy</button><code># not a heading\n- x</code></pre><p>after</p>');
  assert.equal(f('```\nhalf'), '<pre class="chat-code"><button type="button" class="copy-code">Copy</button><code>half</code></pre>');
  assert.equal(f('- step\n  ```sh\n  ls\n  ```\n- next'), '<ul><li>step<pre class="chat-code" data-lang="sh"><button type="button" class="copy-code">Copy</button><code>ls</code></pre></li><li>next</li></ul>');
});

test('nothing an AI writes can run in the page', () => {
  assert.equal(f('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(f('# <b>x</b>'), '<h3>&lt;b&gt;x&lt;/b&gt;</h3>');
  assert.doesNotMatch(f('[click](javascript:alert(1))'), /<a /);
  assert.doesNotMatch(f('[x](https://a.b/"onmouseover="alert(1))'), /"onmouseover=/);
  assert.match(f('```"><script>\nhi\n```'), /^<pre class="chat-code"><button type="button" class="copy-code">Copy<\/button><code>hi<\/code><\/pre>$|&lt;script&gt;/);
  assert.equal(f(undefined), '');
});

test('a very long or deeply nested reply does not hang or crash', () => {
  const t = Date.now();
  f(Array.from({ length: 400 }, (_, i) => ' '.repeat(i * 2) + '- x').join('\n')); f('*'.repeat(50000)); f('['.repeat(50000)); f('> '.repeat(5000) + 'x'); f('`'.repeat(50000)); f('|'.repeat(20000) + '\n' + '|-'.repeat(10000));
  assert.ok(Date.now() - t < 3000, 'took ' + (Date.now() - t) + ' ms');
});

test('a code block inside a longer fence, bold code and an escaped bar in a table', () => {
  assert.match(f('````\n```\nin\n```\n````'), /<code>```\nin\n```<\/code>/);
  assert.equal(f('**`a` b** and *c*'), '<p><b><code>a</code> b</b> and <i>c</i></p>');
  assert.match(f('| a | b |\n|---|---|\n| x \\| y | z |'), /<td>x \| y<\/td><td>z<\/td>/);
});

test('task lists render inert, accessible checkboxes and keep nested content', () => {
  assert.equal(f('- [x] Done\n- [ ] Next\n  - detail'), '<ul><li class="task-list-item"><input type="checkbox" disabled checked aria-label="Completed"> Done</li><li class="task-list-item"><input type="checkbox" disabled aria-label="Not completed"> Next<ul><li>detail</li></ul></li></ul>');
  assert.match(f('- [X] <script>'), /checked aria-label="Completed"> &lt;script&gt;/);
  assert.equal(f('- [no] ordinary'), '<ul><li>[no] ordinary</li></ul>');
});

test('strikethrough is formatted and invalid table delimiters stay text', () => {
  assert.equal(f('~~old~~ and ~~**bold**~~'), '<p><del>old</del> and <del><b>bold</b></del></p>');
  assert.equal(f('a | b\n--- | :'), '<p>a | b<br>--- | :</p>');
  assert.equal(f('| a | b |\n| --- | --- |\n| only |'), '<div class="md-table"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>only</td><td></td></tr></tbody></table></div>');
});

test('bold and italic can sit inside each other', () => {
  assert.equal(f('***both***'), '<p><b><i>both</i></b></p>');
  assert.equal(f('**bold with *italic* inside**'), '<p><b>bold with <i>italic</i> inside</b></p>');
  assert.equal(f('**ends in *italic***'), '<p><b>ends in <i>italic</i></b></p>');
  assert.equal(f('**a** b **c**'), '<p><b>a</b> b <b>c</b></p>');
  assert.equal(f('2 ** 3 and 4 ** 5, 2 * 3 * 4'), '<p>2 ** 3 and 4 ** 5, 2 * 3 * 4</p>');
  // Underscores: words in bold, but never a Python name.
  assert.equal(f('__two words__ and __init__.py'), '<p><b>two words</b> and __init__.py</p>');
});

test('links with brackets or a title work, and the name of a link can be formatted', () => {
  const a = (url, text) => `<a href="${url}" rel="noopener noreferrer" target="_blank">${text}</a>`;
  assert.equal(f('[wiki](https://e.org/Foo_(bar))'), `<p>${a('https://e.org/Foo_(bar)', 'wiki')}</p>`);
  assert.equal(f('(see https://e.org/Foo_(bar)).'), `<p>(see ${a('https://e.org/Foo_(bar)', 'https://e.org/Foo_(bar)')}).</p>`);
  assert.equal(f('[a](https://x.y/z "A title") b'), `<p>${a('https://x.y/z', 'a')} b</p>`);
  assert.equal(f('[**b** https://q.r](https://x.y)'), `<p>${a('https://x.y', '<b>b</b> https://q.r')}</p>`);
  assert.equal(f('![pic](https://x.y/z.png)'), `<p>${a('https://x.y/z.png', 'pic')}</p>`);
});

test('a link to a file in the folder shows its name, with the path when you point at it', () => {
  assert.equal(f('See [chat.js:12](public/chat.js#L12) and [`a.js`](./a.js:3).'), '<p>See <code title="public/chat.js#L12">chat.js:12</code> and <code title="./a.js:3">a.js</code>.</p>');
  for (const bad of ['[x](javascript:alert(1))', '[x](data:text/html,hi)', '[x](file:///etc/hosts)', '[x](a.js" onclick="y)']) assert.doesNotMatch(f(bad), /<a |<code|onclick="/);
});

test('escaped marks stay as they are written, and <br> is a line break only in a table', () => {
  assert.equal(f('\\*not italic\\* and 5\\. x'), '<p>*not italic* and 5. x</p>');
  assert.equal(f('``a ` b``'), '<p><code>a ` b</code></p>');
  assert.equal(f('`C:\\*` stays'), '<p><code>C:\\*</code> stays</p>');
  assert.match(f('| a | b |\n|---|---|\n| one<br>two | `<br>` |'), /<td>one<br>two<\/td><td><code>&lt;br&gt;<\/code><\/td>/);
  assert.equal(f('use <br> here'), '<p>use &lt;br&gt; here</p>');
});
