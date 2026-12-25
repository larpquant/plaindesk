import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, appendFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pack, unpack } from './archive.js';
import { readOffice, writeOffice } from './office.js';
import { documentAction } from './documents.js';
import { readResult } from './preview.js';

for (const [format, text] of [['odt', 'A & B\n  line'], ['ods','A,"B,C"\n001,=1+2'], ['docx', 'A & B\n<one>\n東京'], ['xlsx', 'A,"B,C"\n001,=1+2'], ['pptx', 'Intro\nBody\n---\nEnd']]) {
  test(format + ' exports literal text, imports and previews, protects existing files and undoes', async t => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'office-')));
    t.after(() => rmSync(dir, { recursive: true }));
    const bytes = writeOffice(text, format);
    const imported = documentAction(dir, { op: 'read', format, data: bytes.toString('base64') });
    assert.equal(imported.pages.join('\n---\n'), text);
    const save = () => documentAction(dir, { op: 'save', name: 'Report', format, text });
    const { id } = save(), path = 'Report.' + format;
    const chat = { id: 'a', project: dir, messages: [{ work: { status: 'done', files: [{ path }] } }] };
    assert.equal((await readResult({ chats: [chat], projects: [dir] }, 'a', path)).bytes.toString(), text);
    assert.throws(save);
    documentAction(dir, { op: 'undo', id });
    assert.ok(!existsSync(join(dir,path)));
    const changed = save();
    appendFileSync(join(dir,path), 'changed');
    assert.throws(() => documentAction(dir, { op: 'undo', ...changed }));
  });
}
test('shared strings, missing columns, cached numeric results and multiple sheets', () => {
  const bytes = pack({ '[Content_Types].xml': '<Types/>', 'xl/sharedStrings.xml': '<sst><si><t>One</t></si></sst>',
    'xl/worksheets/sheet2.xml': '<worksheet><row><c><v>2</v></c></row></worksheet>',
    'xl/worksheets/sheet1.xml': '<worksheet><row><c t="s"><v>0</v></c><c r="C1"><f>2+3</f><v>5</v></c></row></worksheet>' });
  assert.deepEqual(readOffice(bytes, 'xlsx'), ['One,"",5','2']);
});
test('reject traversal, large input, broken checksum, active markup, oversized slides and unsafe names', () => {
  for (const bytes of [pack({'../a':'x'}), Buffer.alloc(8388609), pack({'x.xml':'<!DOCTYPE a>'})]) assert.throws(() => unpack(bytes));
  const bad = pack({a:'b'});
  bad[bad.length - 22 - 47 + 16] ^= 1;
  assert.throws(() => unpack(bad));
  assert.throws(() => writeOffice('x'.repeat(701),'pptx'));
  assert.throws(() => documentAction('.', { op:'save', name:'../a', format:'docx', text:'x' }));
});

import { cleanTable, safeCsv } from './public/table.js';
import { readFileSync } from 'node:fs';
test('clean and export CSV preserves literal values and rejects formula triggers', t => {
  const dir = mkdtempSync(join(tmpdir(), 'csv-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const result = cleanTable(' City , Count\r\n" A,B ", -2\n,\n"A,B",-2');
  assert.deepEqual(result, { text: 'City,Count\n"A,B",-2', removed: 2 });
  documentAction(dir, { op: 'save', name: 'Data', format: 'csv', text: result.text });
  assert.equal(readFileSync(join(dir,'Data.csv'),'utf8'), result.text);
  for (const text of ['a, =1','a,\t+cmd','"@link"','"unfinished']) assert.throws(() => safeCsv(text));
});

test('OpenDocument presentation reads visible paragraphs and rejects excessive repeats',()=>{
  const slides = '<office:presentation><draw:page><text:p>First</text:p></draw:page><draw:page><text:h>Next</text:h></draw:page></office:presentation>';
  assert.deepEqual(readOffice(pack({'content.xml':slides}),'odp'),['First','Next']);
  const sheet = '<office:spreadsheet><table:table><table:table-row table:number-rows-repeated="20000"><table:table-cell table:number-columns-repeated="20000"/></table:table-row></table:table></office:spreadsheet>';
  assert.throws(()=>readOffice(pack({'content.xml':sheet}),'ods'));
});

import { calculate } from './office.js';
test('Word files get headings, bold text, lists and tables from Markdown', () => {
  const bytes = writeOffice('# Title\nSome **bold** and *soft* `x<y`, 2*3*4\n- one\n  - two\n1. first\n2. second\n\n| A | B |\n|---|---|\n| 1 | 2 & 3 |\n```\n# code\n```', 'docx');
  const xml = unpack(bytes).get('word/document.xml');
  for (const part of ['Heading1', '<w:b/></w:rPr><w:t xml:space="preserve">bold', '<w:i/></w:rPr><w:t xml:space="preserve">soft', 'x&lt;y', '2*3*4', '<w:ilvl w:val="1"/>', '<w:numId w:val="2"/>', '<w:tbl>', '2 &amp; 3', 'w:val="Code"/></w:pPr><w:r><w:t xml:space="preserve"># code']) assert.ok(xml.includes(part), part);
  assert.equal(readOffice(bytes, 'docx')[0].split('\n').slice(0, 3).join('|'), 'Title|Some bold and soft x<y, 2*3*4|one');
});
test('Excel files get real numbers and only formulas that can be worked out here', () => {
  const text = 'Item,Price,Count,Total\nPen,1.50,4,=B2*C2\nBook,12,2,"=ROUND(B3*C3/7,2)"\nAll,,=SUM(C2:C3),=SUM(D2:D3)\nBad,=HYPERLINK("http://x"),=A9:B1,=E5\nLoop,=C6,=B6,=1/0';
  const xml = unpack(writeOffice(text, 'xlsx', { formulas: true })).get('xl/worksheets/sheet1.xml');
  for (const part of ['<c r="B2"><v>1.50</v></c>', '<f>B2*C2</f><v>6</v>', '<v>3.43</v>', '<f>SUM(D2:D3)</f><v>9.43</v>', 's="1"', 'state="frozen"']) assert.ok(xml.includes(part), part);
  assert.ok(!/<f>(HYPERLINK|A9|C6|B6|1\/0)/.test(xml)); assert.ok(!unpack(writeOffice(text, 'xlsx')).get('xl/worksheets/sheet1.xml').includes('<f>'));
  const value = calculate([['2', '=A1^3-(4+1)', '=AVERAGE(A1:B1, 10)', '=cmd|x', '=MAX(A1:B1)']]); assert.deepEqual([1, 2, 3, 4].map(c => value(c, 0)), [3, 5, null, 3]);
});
test('bold and code in a table header give each property once, in the order Word wants', () => {
  const xml = unpack(writeOffice('| **A** | `b` | c |\n|---|---|---|\n| **x** | `y` | z |', 'docx')).get('word/document.xml');
  const props = [...xml.matchAll(/<w:rPr>(.*?)<\/w:rPr><w:t[^>]*>(.*?)<\/w:t>/g)].map(m => m[2] + ':' + [...m[1].matchAll(/<w:(\w+)/g)].map(x => x[1]).join());
  assert.deepEqual(props, ['A:b', 'b:rFonts,b', 'c:b', 'x:b', 'y:rFonts']);
});
