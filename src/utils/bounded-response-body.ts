export async function readBoundedResponseBody(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error('RESPONSE_BODY_UNAVAILABLE');
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('RESPONSE_BODY_LIMIT_EXCEEDED');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  if (!size) throw new Error('RESPONSE_BODY_UNAVAILABLE');
  return Buffer.concat(chunks, size);
}
