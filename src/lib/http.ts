export class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body is too large.');
    this.name = 'PayloadTooLargeError';
  }
}

/** Read a request body as UTF-8 text without ever buffering more than maxBytes. */
export async function readTextBody(request: Request, maxBytes: number): Promise<string> {
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new PayloadTooLargeError();
  }
  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError();
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // The stream may already be released after cancel().
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const text = await readTextBody(request, maxBytes);
  return JSON.parse(text);
}
