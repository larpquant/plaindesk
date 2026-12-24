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
