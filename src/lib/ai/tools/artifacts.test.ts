import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockStorageFrom, mockUpload, mockInsert, mockSingle } = vi.hoisted(() => ({
  mockStorageFrom: vi.fn(),
  mockUpload: vi.fn(),
  mockInsert: vi.fn(),
  mockSingle: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    storage: {
      from: mockStorageFrom,
    },
    schema: () => ({
      from: () => ({
        insert: mockInsert,
      }),
    }),
  }),
}));

import { saveArtifact, type ToolContext } from './artifacts';

const CTX: ToolContext = {
  userId: 'uid-1',
  conversationId: 'conv-1',
  origin: 'http://localhost:3000',
  projectFiles: [],
};

describe('saveArtifact', () => {
  beforeEach(() => {
    mockUpload.mockReset().mockResolvedValue({ error: null });
    mockStorageFrom.mockReset().mockReturnValue({ upload: mockUpload });
    mockSingle.mockReset().mockResolvedValue({ data: { id: 'art-1' }, error: null });
    mockInsert.mockReset().mockReturnValue({ select: () => ({ single: mockSingle }) });
  });

  it('uploads HTML artifacts as text/plain while recording text/html in the database', async () => {
    const html = '<!doctype html><html><body><script>alert(1)</script></body></html>';
    const output = await saveArtifact(CTX, {
      kind: 'html',
      title: 'Interactive page',
      bytes: Buffer.from(html, 'utf8'),
      mimeType: 'text/html; charset=utf-8',
    });

    expect(mockStorageFrom).toHaveBeenCalledWith('chat-artifacts');
    expect(mockUpload).toHaveBeenCalledTimes(1);
    const [uploadedPath, uploadedBytes, uploadOptions] = mockUpload.mock.calls[0];
    expect(uploadedPath).toMatch(/^uid-1\/conv-1\/[0-9a-f-]+\.html$/);
    expect(Buffer.from(uploadedBytes).toString('utf8')).toBe(html);
    expect(uploadOptions).toEqual({ contentType: 'text/plain; charset=utf-8' });

    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({
      user_id: 'uid-1',
      conversation_id: 'conv-1',
      kind: 'html',
      title: 'Interactive page',
      storage_path: uploadedPath,
      mime_type: 'text/html; charset=utf-8',
      size_bytes: Buffer.byteLength(html),
    });

    expect(output.artifactId).toBe('art-1');
    expect(output.previewUrl).toBe('/api/artifacts/art-1?preview=1');
  });

  it('preserves non-HTML MIME types in both storage and database', async () => {
    await saveArtifact(CTX, {
      kind: 'pdf',
      title: 'Report',
      bytes: Buffer.from('%PDF-1.7'),
      mimeType: 'application/pdf',
    });

    expect(mockUpload.mock.calls[0][2]).toEqual({ contentType: 'application/pdf' });
    expect(mockInsert.mock.calls[0][0].mime_type).toBe('application/pdf');
  });
});
