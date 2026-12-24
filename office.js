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

export function writeOffice(text, format) {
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
    add(main, 'wordprocessingml.document.main', '<w:document xmlns:w="' + schema + 'wordprocessingml/2006/main"><w:body>' +
      lines.map(line => '<w:p><w:r><w:t xml:space="preserve">' + escape(line) + '</w:t></w:r></w:p>').join('') + '</w:body></w:document>');
  } else if (format === 'xlsx') {
    main = 'xl/workbook.xml';
    const ns = 'xmlns="' + schema + 'spreadsheetml/2006/main"';
    add(main, 'spreadsheetml.sheet.main', '<workbook ' + ns + ' xmlns:r="' + rel + '"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>');
    parts['xl/_rels/workbook.xml.rels'] = relationships([['worksheet','worksheets/sheet1.xml']]);
    add('xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet', '<worksheet ' + ns + '><sheetData>' +
      rowsOf(text).map(row => {
        check(row.length <= 16384);
        return '<row>' + row.map(value => '<c t="inlineStr"><is><t xml:space="preserve">' + escape(value) + '</t></is></c>').join('') + '</row>';
      }).join('') + '</sheetData></worksheet>');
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
  const tree = shapes => '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' + shapes + '</p:spTree></p:cSld>';
  const links = [['slideMaster','slideMasters/slideMaster1.xml']];
  let ids = '';
  slides.forEach((slide, i) => {
    const file = 'slide' + (i+1) + '.xml', lines = slide.split('\n');
    check(lines.length <= 12 && slide.length <= 700);
    ids += '<p:sldId id="' + (256+i) + '" r:id="rId' + (i+2) + '"/>';
    links.push(['slide','slides/' + file]);
    const shape = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="550000" y="450000"/><a:ext cx="11000000" cy="5900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>' +
      lines.map((line,j) => '<a:p><a:r><a:rPr sz="' + (j ? '1900' : '3400') + '"><a:solidFill><a:srgbClr val="203247"/></a:solidFill></a:rPr><a:t>' + escape(line) + '</a:t></a:r></a:p>').join('') + '</p:txBody></p:sp>';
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
