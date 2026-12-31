import { describe, expect, it } from 'vitest';

import { PayloadTooLargeError, readJsonBody, readTextBody } from './http';

describe('bounded request bodies', () => {
  it('reads text and JSON under the limit', async () => {
    const request = new Request('https://chat.example/api', {
      method: 'POST',
      body: '{"ok":true}',
      headers: { 'content-type': 'application/json' },
    });
    expect(await readTextBody(request, 1024)).toBe('{"ok":true}');

    const jsonRequest = new Request('https://chat.example/api', {
      method: 'POST',
      body: '{"ok":true}',
    });
    expect(await readJsonBody(jsonRequest, 1024)).toEqual({ ok: true });
  });

  it('rejects an oversized Content-Length before reading', async () => {
    const request = new Request('https://chat.example/api', {
      method: 'POST',
      body: 'x'.repeat(20),
      headers: { 'content-length': '20' },
    });
    await expect(readTextBody(request, 10)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });

  it('rejects an oversized stream even without Content-Length', async () => {
    const request = new Request('https://chat.example/api', {
      method: 'POST',
      body: 'x'.repeat(20),
    });
    await expect(readTextBody(request, 10)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });

  it('surfaces malformed JSON as a parse error', async () => {
    const request = new Request('https://chat.example/api', {
      method: 'POST',
      body: '{not json',
    });
    await expect(readJsonBody(request, 1024)).rejects.toBeInstanceOf(SyntaxError);
  });
});
