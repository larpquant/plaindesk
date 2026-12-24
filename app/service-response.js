export async function jsonReply(response, limit = 1024 * 1024) {
  if (!response.ok || Number(response.headers.get('content-length')) > limit) throw Error();
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    if ((length += chunk.length) > limit) throw Error();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
