import { describe, expect, it, vi, beforeEach } from 'vitest';

const { mockGetUser, mockMaybeSingle, mockDownload, mockCreateSignedUrl } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockMaybeSingle: vi.fn(),
  mockDownload: vi.fn(),
  mockCreateSignedUrl: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockGetUser },
    schema: () => ({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockMaybeSingle }) }) }),
    }),
    storage: {
      from: () => ({ download: mockDownload, createSignedUrl: mockCreateSignedUrl }),
    },
  }),
}));

import { GET } from './route';

const ARTIFACT_ID = '11111111-1111-1111-1111-111111111111';
const HTML = '<!doctype html><html><body><script>alert(1)</script></body></html>';

function get(preview: boolean) {
  const url = `http://localhost:3000/api/artifacts/${ARTIFACT_ID}${preview ? '?preview=1' : ''}`;
  return GET(new Request(url), { params: Promise.resolve({ id: ARTIFACT_ID }) });
}

beforeEach(() => {
  mockGetUser.mockReset().mockResolvedValue({ data: { user: { id: 'user-1' } } });
  mockMaybeSingle.mockReset().mockResolvedValue({
    data: { storage_path: 'user-1/art.html', title: 'Demo', mime_type: 'text/html' },
  });
  mockDownload
    .mockReset()
    .mockResolvedValue({ data: new Blob([HTML], { type: 'text/html' }), error: null });
  mockCreateSignedUrl.mockReset().mockResolvedValue({
    data: { signedUrl: 'https://storage.example/signed' },
    error: null,
  });
});

describe('artifact preview', () => {
  it('requires authentication', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const response = await get(true);
    expect(response.status).toBe(401);
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it('serves model HTML under a single sandbox CSP with an opaque origin', async () => {
    const response = await get(true);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-security-policy')).toBe('sandbox allow-scripts');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-type')).toBe('text/html');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expect(response.text()).resolves.toBe(HTML);
  });

  it('uses the database mime_type for preview even when storage serves text/plain', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: {
        storage_path: 'user-1/art.html',
        title: 'Demo',
        mime_type: 'text/html; charset=utf-8',
      },
    });
    mockDownload.mockResolvedValue({
      data: new Blob([HTML], { type: 'text/plain; charset=utf-8' }),
      error: null,
    });
    const response = await get(true);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('content-security-policy')).toBe('sandbox allow-scripts');
    await expect(response.text()).resolves.toBe(HTML);
  });

  it('returns 404 for a foreign or missing artifact', async () => {
    mockMaybeSingle.mockResolvedValue({ data: null });
    const response = await get(true);
    expect(response.status).toBe(404);
  });

  it('redirects downloads to a short-lived signed URL instead of previewing', async () => {
    const response = await get(false);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://storage.example/signed');
    expect(mockDownload).not.toHaveBeenCalled();
  });
});
