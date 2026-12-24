import { crc32, inflateSync } from 'node:zlib';
import { jsonReply } from './service-response.js';

export function png(data) {
  function check(ok) { if (!ok) throw Error('Use a non-interlaced RGB or RGBA PNG up to 4 MB and 2048 pixels per side.'); }
  check(typeof data === 'string' && data.length <= 5592408);
  const bytes = Buffer.from(data,'base64');
  check(bytes.toString('base64') === data && bytes.length <= 4194304 && bytes.subarray(0,8).toString('hex') === '89504e470d0a1a0a');
  let w, h, stride;
  const chunks = [];
  for (let p=8;p+12<=bytes.length;) {
    const size = bytes.readUInt32BE(p), end = p+8+size;
    check(end+4<=bytes.length && crc32(bytes.subarray(p+4,end)) === bytes.readUInt32BE(end));
    const kind = bytes.toString('latin1',p+4,p+8);
    if (p === 8) {
      check(kind === 'IHDR' && size === 13);
      w = bytes.readUInt32BE(16);
      h = bytes.readUInt32BE(20);
      check(w && h && w<=2048 && h<=2048 && bytes[24] === 8 && [2,6].includes(bytes[25]) && !bytes.readUIntBE(26,3));
      stride = 1+w*(bytes[25] === 2 ? 3 : 4);
    } else if (kind === 'IDAT') { check(chunks.length<4096); chunks.push(bytes.subarray(p+8,end)); }
    else if (kind === 'IEND') {
      check(!size && end+4 === bytes.length);
      const raw = inflateSync(Buffer.concat(chunks),{maxOutputLength:stride*h});
      check(raw.length === stride*h);
      for (let row=0;row<h;row++) check(raw[stride*row]<=4);
      return bytes;
    } else check(/^[a-z][a-zA-Z]{3}$/.test(kind) && !['acTL','fcTL','fdAT'].includes(kind));
    p = end+4;
  }
  check(false);
}

export async function pictures({base,key,kind},action,send,signal) {
  const { prompt, model, count, source } = action;
  if (kind !== 'openai' || action.consent !== true || ![1,2,3,4].includes(count) ||
      typeof prompt !== 'string' || !prompt.trim() || prompt.length>4000 || prompt.includes(key) ||
      typeof model !== 'string' || !/^[\w.][\w.:/-]{0,179}$/.test(model) || model.includes(key)) throw Error();
  const headers = {Authorization:'Bearer '+key};
  const fields = {model,prompt,n:count};
  if (!model.startsWith('gpt-image-')) fields.response_format = 'b64_json';
  let body;
  if (source !== undefined) {
    body = new FormData();
    for (const [field,value] of Object.entries(fields)) body.set(field,String(value));
    body.set('image',new Blob([png(source)],{type:'image/png'}),'picture.png');
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(fields);
  }
  const response = await send(base+'/images/'+(source === undefined?'generations':'edits'),{
    method:'POST',headers,body,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(180000)])
  });
  const {data} = await jsonReply(response,5600000*count);
  if (!Array.isArray(data) || data.length!==count) throw Error();
  return { images:data.map(item=>{
    const bytes = png(item.b64_json);
    if (bytes.includes(key) || item.b64_json.includes(key)) throw Error();
    return item.b64_json;
  }) };
}
