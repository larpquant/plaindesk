// Read Office packages entirely in memory. Never extract paths or follow relationships.
import { crc32, inflateRawSync, deflateRawSync } from 'node:zlib';

const MB = 1024 ** 2;
function check(ok) {
  if (!ok) throw Error('Unsupported, damaged or oversized document.');
}

export function unpack(bytes) {
  check(bytes.length >= 22 && bytes.length <= 8 * MB);
  const end = bytes.length - 22;
  check(bytes.readUInt32LE(end) === 0x06054b50 && !bytes.readUInt32LE(end + 4));
  const count = bytes.readUInt16LE(end + 10);
  let pos = bytes.readUInt32LE(end + 16), total = 0;
  const limit = pos, parts = new Map();
  check(count <= 512 && count === bytes.readUInt16LE(end + 8) && pos + bytes.readUInt32LE(end + 12) === end);
  for (let i = 0; i < count; i++) {
    check(bytes.readUInt32LE(pos) === 0x02014b50);
    const flags = bytes.readUInt16LE(pos + 8), method = bytes.readUInt16LE(pos + 10);
    const length = bytes.readUInt32LE(pos + 20), size = bytes.readUInt32LE(pos + 24);
    const n = bytes.readUInt16LE(pos + 28), offset = bytes.readUInt32LE(pos + 42);
    const name = bytes.toString('utf8', pos + 46, pos + 46 + n);
    check(n && !parts.has(name) && !/^[\\/]|[\\:\x00-\x1f]|(?:^|\/)\.\.?(?:\/|$)|vbaProject|\/embeddings\//i.test(name));
    check(!(flags & ~0x80e) && (method === 0 || method === 8) && size <= 4 * MB && (total += size) <= 24 * MB);
    check(bytes.readUInt32LE(offset) === 0x04034b50 && bytes.readUInt16LE(offset + 6) === flags &&
      bytes.readUInt16LE(offset + 8) === method && bytes.readUInt16LE(offset + 26) === n &&
      bytes.toString('utf8', offset + 30, offset + 30 + n) === name);
    const start = offset + 30 + n + bytes.readUInt16LE(offset + 28);
    check(start + length <= limit && (method || size === length));
    const raw = bytes.subarray(start, start + length);
    const data = method ? inflateRawSync(raw, { maxOutputLength: size || 1 }) : raw;
    check(data.length === size && crc32(data) === bytes.readUInt32LE(pos + 16));
    let text = '';
    if (/\.(xml|rels)$/i.test(name)) {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data);
      check(!/<!DOCTYPE|<!ENTITY|\0|macroEnabled/i.test(text));
    }
    parts.set(name, text);
    pos += 46 + n + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32);
  }
  check(pos === end);
  return parts;
}

export function pack(parts) {
  const local = [], directory = [];
  let offset = 0;
  for (const [path, xml] of Object.entries(parts)) {
    const name = Buffer.from(path), data = Buffer.from(xml), compressed = path === 'mimetype' ? data : deflateRawSync(data);
    check(data.length <= 4 * MB);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(path === 'mimetype' ? 0 : 8, 8);
    header.writeUInt16LE(33, 12);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    header.copy(entry, 6, 4);
    entry.writeUInt32LE(offset, 42);
    directory.push(entry, name);
    local.push(header, name, compressed);
    offset += 30 + name.length + compressed.length;
  }
  const end = Buffer.alloc(22), central = Buffer.concat(directory);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, central, end]);
}
