import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/limits', () => ({ MAX_ATTACHMENT_TOTAL_BYTES: 10 }));

import { attachmentDownload } from './attachment-download';

function request(url: string, isUrlSupportedByModel = false) {
  return { url: new URL(url), isUrlSupportedByModel };
}

function pngResponse(bytes: Uint8Array<ArrayBuffer> = new Uint8Array([1, 2, 3])) {
  return new Response(new Blob([bytes]), {
    status: 200,
    headers: { 'content-type': 'image/png' },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('attachmentDownload', () => {
  it('keeps the SDK default in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:56321');
    expect(attachmentDownload()).toBeUndefined();
  });

  it('keeps the SDK default on Vercel production even with a loopback URL', () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:56321');
    expect(attachmentDownload()).toBeUndefined();
  });

  it('keeps the SDK default for a public Supabase origin', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://cpavdkcfwtevchmclfag.supabase.co');
    expect(attachmentDownload()).toBeUndefined();
  });

  it('fetches the exact local Supabase origin directly and passes model-supported URLs through', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:56321');
    const fetchMock = vi.fn().mockResolvedValue(pngResponse());
    vi.stubGlobal('fetch', fetchMock);

    const download = attachmentDownload();
    expect(download).toBeDefined();
    const results = await download!([
      request('http://127.0.0.1:56321/storage/v1/object/sign/chat-attachments/u/a.png?token=x'),
      request('http://127.0.0.1:56321/storage/v1/object/sign/chat-attachments/u/b.png', true),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(results[0]?.mediaType).toBe('image/png');
    expect(Array.from(results[0]!.data)).toEqual([1, 2, 3]);
    expect(results[1]).toBeNull();
  });

  it('delegates non-local URLs to the guarded default download', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:56321');
    const fetchMock = vi.fn().mockResolvedValue(pngResponse());
    vi.stubGlobal('fetch', fetchMock);

    const download = attachmentDownload();
    const results = await download!([request('https://cdn.example.com/file.png')]);
    expect(results[0]?.mediaType).toBe('image/png');
    expect(fetchMock).toHaveBeenCalled();
  });

  it('rejects an oversized local attachment', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:56321');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(pngResponse(new Uint8Array(11))));

    const download = attachmentDownload();
    await expect(download!([request('http://127.0.0.1:56321/storage/v1/x')])).rejects.toThrow(
      /too large/,
    );
  });

  it('does not exempt a different loopback port or host', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:56321');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(pngResponse()));

    const download = attachmentDownload();
    // Another loopback origin is NOT the configured Supabase origin; it goes
    // through the guarded path, which blocks private addresses.
    await expect(download!([request('http://127.0.0.1:9999/secret')])).rejects.toThrow();
    await expect(download!([request('http://localhost:56321/secret')])).rejects.toThrow();
  });
});
