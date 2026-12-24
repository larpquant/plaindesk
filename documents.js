import { safeCsv } from './public/table.js';
import { png } from './pictures.js';
import { join } from 'node:path';
import { openSync, closeSync, writeFileSync, fstatSync, lstatSync, unlinkSync, realpathSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { readOffice, writeOffice } from './office.js';

const saves = new Map();
const identity = stat => [stat.dev, stat.ino, stat.ctimeMs, stat.size, stat.nlink].join('/');
export function documentAction(dir, { op, format, name, text, data, id }) {
  if (op === 'read' && typeof data === 'string' && data.length <= 11184812)
    return { pages: readOffice(Buffer.from(data, 'base64'), format) };
  if (op === 'undo') {
    const save = saves.get(id);
    if (!save || save.dir !== dir || realpathSync(save.file) !== save.file || identity(lstatSync(save.file)) !== save.key)
      throw Error('The copy changed. It was left in place.');
    unlinkSync(save.file);
    saves.delete(id);
    return {};
  }
  if (op !== 'save' || typeof name !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} _()-]{0,59}$/u.test(name))
    throw Error('Use a short name with letters, spaces or numbers.');
  if (format !== 'png' && (typeof text !== 'string' || text.length > 524288 || text.includes('\0'))) throw Error('Use a smaller text file.');
  const bytes = format === 'png' ? png(data) : format === 'csv' ? Buffer.from(safeCsv(text)) : writeOffice(text, format);
  const file = join(realpathSync(dir), name + '.' + format);
  let fd;
  try { fd = openSync(file, 'wx', 0o600); }
  catch { throw Error('Cannot save in Downloads. Try a different name.'); }
  const token = randomUUID();
  try {
    writeFileSync(fd, bytes);
    saves.set(token, { dir, file, key: identity(fstatSync(fd)) });
    if (saves.size > 50) saves.delete(saves.keys().next().value);
    return { id: token };
  } finally { closeSync(fd); }
}
