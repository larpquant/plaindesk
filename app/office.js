import { pack, unpack } from './archive.js';
import { asCsv, rowsOf } from './public/table.js';

function check(ok) {
  if (!ok) throw Error('Unsupported document or too much text.');
}
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;');
const decode = text => text.replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-fA-F]{1,6});/g, (_, code) =>
  ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[code] ?? String.fromCodePoint(Number(code.slice(1).replace(/^x/, '0x'))));

// Only collect text nodes and cell coordinates. No XML evaluation, media or external resources.
function extract(xml, kind, strings = []) {
  check(xml);
  const stack = [], lines = [];
  let text = '', cell, row, pos = 0, count = 0, length = 0, index = 0;
  for (const match of xml.matchAll(/<[^<>]*>|[^<>]+/g)) {
    const token = match[0];
    check(match.index === pos && ++count <= 200000);
    pos += token.length;
    if (!token.startsWith('<')) {
      if (['t', 'v'].includes(stack.at(-1))) text += decode(token);
      continue;
    }
    if (token.startsWith('<?') || token.startsWith('<!--')) continue;
    const tag = /^<\/?([\w.:-]+)/.exec(token)?.[1]?.split(':').pop();
    check(tag && stack.length < 128);
    if (!token.startsWith('</')) {
      stack.push(tag);
      if (tag === 'tab') text += '\t';
      if (tag === 'br') text += '\n';
      if (kind === 'row' && tag === 'row') {
        const number = Number(/\sr=["'](\d+)["']/.exec(token)?.[1] || lines.length + 1);
        check(number > lines.length && number <= 20000);
        while (lines.length + 1 < number) lines.push(['']);
        row = [];
      }
      if (kind === 'row' && tag === 'c') {
        const ref = /\sr=["']([A-Z]+)\d+["']/.exec(token)?.[1];
        check(row && (!ref || ref.length <= 3));
        index = ref ? [...ref].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : row.length;
        check(index >= row.length && index < 16384);
        cell = /\st=["'](\w+)["']/.exec(token)?.[1];
        text = '';
      }
      if (!token.endsWith('/>')) continue;
    }
    check(stack.pop() === tag);
    if (kind === 'row' && tag === 'c') {
      if (cell === 's') { check(/^\d+$/.test(text) && strings[Number(text)] !== undefined); text = strings[Number(text)]; }
      length += text.length + index - row.length + 1;
      check(length <= 524288);
      while (row.length < index) row.push('');
      row.push(text);
      text = '';
    }
    if (tag === kind) {
      lines.push(kind === 'row' ? row : text);
      row = null;
      text = '';
    }
  }
  check(pos === xml.length && !stack.length);
  return kind === 'row' ? asCsv(lines) : lines;
}

export function readOffice(bytes, format) {
  const parts = unpack(bytes);
  if (['odt','ods','odp'].includes(format)) return openDocument(parts.get('content.xml'), format);
  check(parts.has('[Content_Types].xml'));
  const list = pattern => [...parts.keys()].filter(name => pattern.test(name)).sort((a,b) => a.localeCompare(b, 'en', { numeric: true }));
  let pages;
  if (format === 'docx') pages = [extract(parts.get('word/document.xml'), 'p').join('\n')];
  if (format === 'pptx') pages = list(/^ppt\/slides\/slide\d+\.xml$/).map(name => extract(parts.get(name), 'p').join('\n'));
  if (format === 'xlsx') {
    const shared = parts.get('xl/sharedStrings.xml');
    const strings = shared ? extract(shared, 'si') : [];
    let total = 0;
    pages = list(/^xl\/worksheets\/sheet\d+\.xml$/).map(name => {
      const data = extract(parts.get(name), 'row', strings);
      check((total += data.length) <= 524288);
      return data;
    });
  }
  check(pages?.length && pages.join('\n---\n').length <= 524288);
  return pages;
}

const schema = 'http://schemas.openxmlformats.org/';
const rel = schema + 'officeDocument/2006/relationships';
const relationships = entries => '<Relationships xmlns="' + schema + 'package/2006/relationships">' +
  entries.map(([type, path], i) => '<Relationship Id="rId' + (i+1) + '" Type="' + rel + '/' + type + '" Target="' + path + '"/>').join('') + '</Relationships>';

// Bold, italic, code and links inside a line of a Word document.
function runs(line, header = false) {
  // Word wants each property once and in this order.
  const run = (t, { bold = header, italic = false, code = false } = {}) => { const props = (code ? '<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo"/>' : '') + (bold ? '<w:b/>' : '') + (italic ? '<w:i/>' : ''); return t ? '<w:r>' + (props ? '<w:rPr>' + props + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + escape(t) + '</w:t></w:r>' : ''; };
  let out = '', at = 0;
  for (const m of line.matchAll(/\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<![\w*])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?![\w*])|`([^`]+)`|\[([^\]]+)\]\((https?:[^\s)]+)\)/g)) {
    out += run(line.slice(at, m.index)); at = m.index + m[0].length;
    out += m[1] ? run(m[1], { bold: true }) : m[2] ? run(m[2], { italic: true }) : m[3] ? run(m[3], { code: true }) : run(m[4] === m[5] ? m[4] : m[4] + ' (' + m[5] + ')');
  }
  return out + run(line.slice(at));
}
const cellsOf = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replaceAll('\\|', '|'));
// Markdown as people and assistants write it: headings, lists, tables, quotes and code. Every other line is a paragraph.
function wordBody(lines) {
  const p = (props, content) => '<w:p>' + (props ? '<w:pPr>' + props + '</w:pPr>' : '') + content + '</w:p>';
  let out = '', numbers = 0, counting = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = /^\s*(```+|~~~+)/.exec(line)) && lines.slice(i + 1).some(l => l.trim() === m[1])) {
      for (i++; lines[i].trim() !== m[1]; i++) out += p('<w:pStyle w:val="Code"/>', '<w:r><w:t xml:space="preserve">' + escape(lines[i]) + '</w:t></w:r>');
      counting = false; continue;
    }
    if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '') && lines[i + 1].includes('|')) {
      const rows = [cellsOf(line)];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cellsOf(lines[i]));
      i--;
      const columns = rows[0].length, wide = Math.floor(9360 / columns);
      check(columns <= 60);
      out += '<w:tbl><w:tblPr><w:tblStyle w:val="Grid"/><w:tblW w:w="' + wide * columns + '" w:type="dxa"/>' + tableLines + '</w:tblPr><w:tblGrid>' + ('<w:gridCol w:w="' + wide + '"/>').repeat(columns) + '</w:tblGrid>' +
        rows.map((row, r) => '<w:tr>' + (r ? '' : '<w:trPr><w:tblHeader/></w:trPr>') + Array.from({ length: columns }, (_, c) => '<w:tc><w:tcPr><w:tcW w:w="' + wide + '" w:type="dxa"/></w:tcPr>' + p('<w:spacing w:after="40"/>', runs(row[c] ?? '', !r)) + '</w:tc>').join('') + '</w:tr>').join('') + '</w:tbl>' + p('', '');
      counting = false; continue;
    }
    if ((m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line))) { out += p('<w:pStyle w:val="Heading' + Math.min(m[1].length, 3) + '"/>', runs(m[2])); counting = false; }
    else if ((m = /^(\s*)[-*+•]\s+(.*)$/.exec(line))) out += p('<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="' + Math.min(Math.floor(m[1].replaceAll('\t', '  ').length / 2), 2) + '"/><w:numId w:val="1"/></w:numPr>', runs(m[2].replace(/^\[([ xX])\]\s+/, (_, x) => x === ' ' ? '☐ ' : '☑ ')));
    else if ((m = /^\s*(\d{1,3})[.)]\s+(.*)$/.exec(line))) { if (!counting || m[1] === '1') { numbers++; counting = true; } out += p('<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="' + (numbers + 1) + '"/></w:numPr>', runs(m[2])); }
    else if ((m = /^\s*>\s?(.*)$/.exec(line))) out += p('<w:pStyle w:val="Quote"/>', runs(m[1]));
    else { if (line.trim()) counting = false; out += p(line.trim() ? '' : '<w:spacing w:after="0" w:line="120" w:lineRule="exact"/>', runs(line)); }
  }
  return { body: out, numbers };
}
const tableLines = '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => '<w:' + side + ' w:val="single" w:sz="4" w:space="0" w:color="BFC4CA"/>').join('') + '</w:tblBorders>';
const wordStyles = w => {
  const style = (type, id, name, inner, based = 'Normal') => '<w:style w:type="' + type + '" w:styleId="' + id + '"' + (id === 'Normal' ? ' w:default="1"' : '') + '><w:name w:val="' + name + '"/>' + (id === 'Normal' ? '' : '<w:basedOn w:val="' + based + '"/>') + inner + '</w:style>';
  const head = (n, size) => style('paragraph', 'Heading' + n, 'heading ' + n, '<w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="' + (400 - n * 60) + '" w:after="100"/><w:outlineLvl w:val="' + (n - 1) + '"/></w:pPr><w:rPr><w:b/><w:sz w:val="' + size + '"/></w:rPr>');
  return '<w:styles ' + w + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="269" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    style('paragraph', 'Normal', 'Normal', '') + head(1, 36) + head(2, 28) + head(3, 24) +
    style('paragraph', 'ListParagraph', 'List Paragraph', '<w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/></w:pPr>') +
    style('paragraph', 'Quote', 'Quote', '<w:pPr><w:ind w:left="480"/></w:pPr><w:rPr><w:i/><w:color w:val="55606B"/></w:rPr>') +
    style('paragraph', 'Code', 'Code', '<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F5"/><w:spacing w:after="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Menlo" w:hAnsi="Menlo"/><w:sz w:val="18"/></w:rPr>') +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/></w:style>' +
    style('table', 'Grid', 'Table Grid', '<w:tblPr>' + tableLines + '<w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>', 'TableNormal') + '</w:styles>';
};
const wordNumbers = (w, count) => {
  const level = (n, kind, text) => '<w:lvl w:ilvl="' + n + '"><w:start w:val="1"/><w:numFmt w:val="' + kind + '"/><w:lvlText w:val="' + text + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + (n + 1) * 480 + '" w:hanging="320"/></w:pPr></w:lvl>';
  return '<w:numbering ' + w + '><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>' + [0, 1, 2].map(n => level(n, 'bullet', ['•', '–', '•'][n])).join('') + '</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>' + level(0, 'decimal', '%1.') + '</w:abstractNum>' +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' + Array.from({ length: count }, (_, i) => '<w:num w:numId="' + (i + 2) + '"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>').join('') + '</w:numbering>';
};

const letters = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const columnOf = s => [...s].reduce((n, c) => n * 26 + c.charCodeAt() - 64, 0) - 1;
const numeric = v => /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,12})?$/.test(v);
// A formula is only written as one when Plaindesk can work it out itself: arithmetic, cells of the same sheet and these
// functions. The result goes into the file, so other readers see it too. Everything else (a formula that opens a link or
// starts a program) stays plain text.
const FUNCTIONS = { SUM: v => v.reduce((a, b) => a + b, 0), AVERAGE: v => v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN, MIN: v => v.length ? Math.min(...v) : 0, MAX: v => v.length ? Math.max(...v) : 0, COUNT: v => v.length, ABS: v => Math.abs(v[0]), SQRT: v => Math.sqrt(v[0]) };
export function calculate(rows) {
  const done = new Map(), busy = new Set();
  let work = 0;
  const valueAt = (c, r) => {
    const text = rows[r]?.[c] ?? '', id = c + ':' + r;
    if (++work > 500000) throw Error();
    if (!text.startsWith('=')) return numeric(text.trim()) ? Number(text) : null;
    if (done.has(id)) return done.get(id);
    if (busy.has(id) || busy.size > 200) throw Error();
    busy.add(id);
    try { const v = evaluate(text.slice(1)); done.set(id, v); return v; } finally { busy.delete(id); }
  };
  function evaluate(source) {
    const tokens = source.match(/\s+|\$?[A-Za-z]{1,3}\$?\d{1,5}(?![\w(])|[A-Za-z]+(?=\()|\d+(?:\.\d+)?|[-+*/^(),:]|[\s\S]/g)?.filter(t => t.trim()) || [];
    let i = 0;
    const cell = t => { const m = /^\$?([A-Z]{1,3})\$?(\d{1,5})$/.exec(t?.toUpperCase() ?? ''); if (!m || m[2] === '0') throw Error(); return [columnOf(m[1]), m[2] - 1]; };
    const sum = () => { let v = product(); while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + product() : v - product(); return v; };
    const product = () => { let v = power(); while (tokens[i] === '*' || tokens[i] === '/') v = tokens[i++] === '*' ? v * power() : v / power(); return v; };
    const power = () => { let v = one(); while (tokens[i] === '^') { i++; v **= one(); } return v; };
    const need = t => { if (tokens[i++] !== t) throw Error(); };
    function one() {
      const t = tokens[i++];
      if (t === undefined) throw Error();
      if (t === '-') return -one();
      if (t === '+') return one();
      if (t === '(') { const v = sum(); need(')'); return v; }
      if (/^\d/.test(t)) return Number(t);
      if (tokens[i] !== '(') return valueAt(...cell(t)) ?? 0;
      const name = t.toUpperCase();
      i++;
      if (name === 'ROUND') { const v = sum(); need(','); const d = 10 ** sum(); need(')'); return Math.sign(v) * Math.round(Math.abs(v) * d + 1e-9) / d; }
      if (!Object.hasOwn(FUNCTIONS, name)) throw Error();
      const values = [];
      do {
        if (tokens[i + 1] === ':') {
          const [c1, r1] = cell(tokens[i]), [c2, r2] = cell(tokens[i + 2]);
          i += 3;
          if ((Math.abs(c2 - c1) + 1) * (Math.abs(r2 - r1) + 1) > 50000) throw Error();
          for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) { const v = valueAt(c, r); if (v !== null) values.push(v); }
        } else values.push(sum());
      } while (tokens[i] === ',' && ++i);
      need(')');
      return FUNCTIONS[name](values);
    }
    const v = sum();
    if (i !== tokens.length || !Number.isFinite(v)) throw Error();
    return Number(v.toPrecision(15));
  }
  return (c, r) => { try { return valueAt(c, r); } catch { return null; } };
}
function sheet(rows, formulas) {
  const value = formulas ? calculate(rows) : null, wide = [];
  const header = rows.length > 1 && rows[0].length > 1 && rows[0].every(v => v.trim() && !numeric(v.trim()) && !v.startsWith('='));
  const data = rows.map((row, r) => {
    check(row.length <= 16384);
    return '<row r="' + (r + 1) + '">' + row.map((v, c) => {
      wide[c] = Math.max(wide[c] ?? 6, Math.min(60, Math.max(...v.split('\n').map(l => l.length)) + 2));
      const at = ' r="' + letters(c) + (r + 1) + '"', result = value && v.startsWith('=') ? value(c, r) : null;
      if (result !== null) return '<c' + at + '><f>' + escape(v.slice(1).trim()) + '</f><v>' + result + '</v></c>';
      if (numeric(v)) return '<c' + at + '><v>' + v + '</v></c>';
      return '<c' + at + (header && !r ? ' s="1"' : v.includes('\n') ? ' s="2"' : '') + ' t="inlineStr"><is><t xml:space="preserve">' + escape(v) + '</t></is></c>';
    }).join('') + '</row>';
  }).join('');
  return (header ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '') +
    (wide.length ? '<cols>' + wide.map((w, c) => '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' : '') + '<sheetData>' + data + '</sheetData>';
}
const sheetStyles = ns => '<styleSheet ' + ns + '><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F3"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF9AA3AB"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs></styleSheet>';

export function writeOffice(text, format, { formulas = false } = {}) {
  check(typeof text === 'string' && text.trim() && text.length <= 524288 && !/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(text));
  if (['odt','ods'].includes(format)) return exportOpenDocument(text,format);
  const parts = {};
  let types = '', main;
  function add(path, type, xml) {
    parts[path] = xml;
    types += '<Override PartName="/' + path + '" ContentType="application/vnd.openxmlformats-officedocument.' + type + '+xml"/>';
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  check(lines.length <= 20000);
  if (format === 'docx') {
    main = 'word/document.xml';
    const w = 'xmlns:w="' + schema + 'wordprocessingml/2006/main"', { body, numbers } = wordBody(lines);
    add(main, 'wordprocessingml.document.main', '<w:document ' + w + '><w:body>' + body +
      '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>');
    add('word/styles.xml', 'wordprocessingml.styles', wordStyles(w));
    add('word/numbering.xml', 'wordprocessingml.numbering', wordNumbers(w, numbers));
    parts['word/_rels/document.xml.rels'] = relationships([['styles', 'styles.xml'], ['numbering', 'numbering.xml']]);
  } else if (format === 'xlsx') {
    main = 'xl/workbook.xml';
    const ns = 'xmlns="' + schema + 'spreadsheetml/2006/main"';
    add(main, 'spreadsheetml.sheet.main', '<workbook ' + ns + ' xmlns:r="' + rel + '"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>');
    parts['xl/_rels/workbook.xml.rels'] = relationships([['worksheet','worksheets/sheet1.xml'], ['styles','styles.xml']]);
    add('xl/styles.xml', 'spreadsheetml.styles', sheetStyles(ns));
    add('xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet', '<worksheet ' + ns + '>' + sheet(rowsOf(text), formulas) + '</worksheet>');
  } else {
    check(format === 'pptx');
    main = 'ppt/presentation.xml';
    presentation(parts, add, text.replace(/\r\n?/g, '\n').split(/\n[ \t]*---[ \t]*\n/));
  }
  parts['_rels/.rels'] = relationships([['officeDocument', main]]);
  parts['[Content_Types].xml'] = '<Types xmlns="' + schema + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' + types + '</Types>';
  const bytes = pack(parts);
  readOffice(bytes, format);
  return bytes;
}

function presentation(parts, add, slides) {
  check(slides.length <= 100);
  const ns = 'xmlns:p="' + schema + 'presentationml/2006/main" xmlns:a="' + schema + 'drawingml/2006/main" xmlns:r="' + rel + '"';
  const tree = shapes => '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' + shapes + '</p:spTree></p:cSld>';
  const links = [['slideMaster','slideMasters/slideMaster1.xml']];
  let ids = '';
  slides.forEach((slide, i) => {
    const file = 'slide' + (i+1) + '.xml', lines = slide.split('\n');
    check(lines.length <= 12 && slide.length <= 700);
    ids += '<p:sldId id="' + (256+i) + '" r:id="rId' + (i+2) + '"/>';
    links.push(['slide','slides/' + file]);
    const paragraph = (line, title) => {
      const bullet = !title && /^(\s*)[-*•]\s+(.*)$/.exec(line), words = (bullet ? bullet[2] : title ? line.replace(/^#{1,6}\s+/, '') : line).replace(/\*\*(.+?)\*\*/g, '$1');
      const deep = bullet ? Math.min(Math.floor(bullet[1].length / 2), 2) : 0;
      return '<a:p>' + (title ? '' : bullet ? '<a:pPr marL="' + (342900 + deep * 400000) + '" indent="-342900"><a:spcAft><a:spcPts val="700"/></a:spcAft><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>' : '<a:pPr><a:spcAft><a:spcPts val="700"/></a:spcAft></a:pPr>') +
        '<a:r><a:rPr lang="en-US" sz="' + (title ? '3400' : '2000') + '"' + (title ? ' b="1"' : '') + '><a:solidFill><a:srgbClr val="203247"/></a:solidFill></a:rPr><a:t>' + escape(words) + '</a:t></a:r></a:p>';
    };
    const box = (id, name, kind, y, height, anchor, list, title) => '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + name + '"/>' + kind + '</p:nvSpPr><p:spPr><a:xfrm><a:off x="650000" y="' + y + '"/><a:ext cx="10890000" cy="' + height + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr anchor="' + anchor + '"><a:normAutofit/></a:bodyPr><a:lstStyle/>' + list.map(l => paragraph(l, title)).join('') + '</p:txBody></p:sp>';
    // A slide with a title only has it in the middle.
    const alone = lines.length === 1;
    const shape = box(2, 'Title', '<p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr>', alone ? 2500000 : 420000, alone ? 1800000 : 1100000, alone ? 'ctr' : 'b', lines.slice(0, 1), true) +
      (alone ? '' : box(3, 'Text', '<p:cNvSpPr txBox="1"/><p:nvPr/>', 1700000, 4600000, 't', lines.slice(1), false));
    add('ppt/slides/' + file, 'presentationml.slide', '<p:sld ' + ns + '>' + tree(shape) + '</p:sld>');
    parts['ppt/slides/_rels/' + file + '.rels'] = relationships([['slideLayout','../slideLayouts/slideLayout1.xml']]);
  });
  parts['ppt/_rels/presentation.xml.rels'] = relationships(links);
  add('ppt/presentation.xml', 'presentationml.presentation.main', '<p:presentation ' + ns + '><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>' + ids + '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>');
  add('ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout', '<p:sldLayout ' + ns + ' type="blank">' + tree('') + '</p:sldLayout>');
  parts['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = relationships([['slideMaster','../slideMasters/slideMaster1.xml']]);
  const accents = 'accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink'.split(' ');
  add('ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster', '<p:sldMaster ' + ns + '>' + tree('') +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" ' + accents.map(c => c + '="' + c + '"').join(' ') + '/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>');
  parts['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = relationships([['slideLayout','../slideLayouts/slideLayout1.xml'],['theme','../theme/theme1.xml']]);
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  add('ppt/theme/theme1.xml', 'theme', '<a:theme ' + ns + ' name="Paper"><a:themeElements><a:clrScheme name="Paper">' +
    ['dk1','lt1','dk2','lt2',...accents].map(c => '<a:' + c + '><a:srgbClr val="' + (c.startsWith('lt') ? 'FFFFFF' : '203247') + '"/></a:' + c + '>').join('') +
    '</a:clrScheme><a:fontScheme name="Paper">' + ['majorFont','minorFont'].map(c => '<a:' + c + '><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:' + c + '>').join('') +
    '</a:fontScheme><a:fmtScheme name="Paper"><a:fillStyleLst>' + fill.repeat(3) + '</a:fillStyleLst><a:lnStyleLst>' + ('<a:ln>' + fill + '</a:ln>').repeat(3) +
    '</a:lnStyleLst><a:effectStyleLst>' + '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) + '</a:effectStyleLst><a:bgFillStyleLst>' + fill.repeat(3) + '</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>');
}

function openDocument(xml, format) {
  const kind = { odt:'text', ods:'spreadsheet', odp:'presentation' }[format];
  check(xml && xml.includes('<office:'+kind));
  const pages = [], stack = [];
  let row, lines, value, repeated, times, size = 0, cells = 0, pos = 0, paragraph;
  const repeat = (token,attr) => {
    const n = Number(new RegExp(attr+'=["\\x27](\\d+)').exec(token)?.[1] || 1);
    check(n && n <= 20000);
    return n;
  };
  for (const match of xml.matchAll(/<[^<>]*>|[^<>]+/g)) {
    const token = match[0];
    check(pos === match.index && stack.length < 100);
    pos += token.length;
    if (!token.startsWith('<')) {
      if (paragraph !== undefined) paragraph += decode(token);
      continue;
    }
    if (/^<\?|^<!--/.test(token)) continue;
    const name = /^<\/?([\w:.-]+)/.exec(token)?.[1];
    const page = {odt:'office:text',ods:'table:table',odp:'draw:page'}[format];
    check(name);
    if (!token.startsWith('</')) {
      stack.push(name);
      if (name === page) { check(!lines); lines = []; }
      if (name === 'table:table-row' && format === 'ods') { check(!row); row = []; repeated = repeat(token,'number-rows-repeated'); }
      if (['table:table-cell','table:covered-table-cell'].includes(name) && row) {
        value = [];
        times = repeat(token,'number-columns-repeated');
      }
      if (name === 'text:p' || name === 'text:h') paragraph = '';
      if (paragraph !== undefined) {
        if (name === 'text:s') {
          const n = repeat(token,'text:c');
          check((size+=n)<=524288);
          paragraph += ' '.repeat(n);
        }
        if (name === 'text:tab') paragraph += '\t';
        if (name === 'text:line-break') paragraph += '\n';
      }
      if (!token.endsWith('/>')) continue;
    }
    check(stack.pop() === name);
    if (name === 'text:p' || name === 'text:h') {
      if (value) value.push(paragraph);
      else if (lines && format !== 'ods') lines.push(paragraph);
      paragraph = undefined;
    }
    if (['table:table-cell','table:covered-table-cell'].includes(name) && row) {
      const text = value.join('\n');
      check((cells+=times*repeated)<=20000 && (size+=(text.length+1)*times*repeated)<=524288);
      for (let i=0;i<times;i++) row.push(text);
      value = null;
    }
    if (name === 'table:table-row' && format === 'ods') {
      check(lines && lines.length+repeated<=20000);
      for (let i=0;i<repeated;i++) lines.push(row);
      row = null;
    }
    if (name === page) {
      check(pages.length<100);
      pages.push(format==='ods'?asCsv(lines):lines.join('\n'));
      lines = null;
    }
  }
  check(pos===xml.length && !stack.length && pages.length && pages.join('\n').length<=524288);
  return pages;
}

function exportOpenDocument(text,format) {
  const root = 'urn:oasis:names:tc:opendocument:xmlns:';
  const kind = format==='ods'?'spreadsheet':'text';
  const mimetype = 'application/vnd.oasis.opendocument.'+kind;
  const paragraph = line => '<text:p>'+escape(line).replace(/ +/g,s=>'<text:s text:c="'+s.length+'"/>').replaceAll('\t','<text:tab/>')+'</text:p>';
  const content = kind==='text'?text.split('\n').map(paragraph).join(''):
    '<table:table table:name="Data">'+rowsOf(text).map(row=>'<table:table-row>'+row.map(cell=>
      '<table:table-cell office:value-type="string">'+cell.split('\n').map(paragraph).join('')+'</table:table-cell>').join('')+'</table:table-row>').join('')+'</table:table>';
  const namespaces = ['office','text','table'].map(key=>' xmlns:'+key+'="'+root+key+':1.0"').join('');
  return pack({mimetype,
    'content.xml':'<office:document-content office:version="1.2"'+namespaces+'><office:body><office:'+kind+'>'+content+'</office:'+kind+'></office:body></office:document-content>',
    'META-INF/manifest.xml':'<manifest:manifest xmlns:manifest="'+root+'manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="'+mimetype+'"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>'
  });
}
