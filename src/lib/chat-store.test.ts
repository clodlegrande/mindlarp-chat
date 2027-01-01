import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCreateSignedUrl, mockUpload, mockMessagesLimit, mockMaybeSingle, mockUpsert } =
  vi.hoisted(() => ({
    mockCreateSignedUrl: vi.fn(),
    mockUpload: vi.fn(),
    mockMessagesLimit: vi.fn(),
    mockMaybeSingle: vi.fn(),
    mockUpsert: vi.fn(),
  }));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        createSignedUrl: mockCreateSignedUrl,
        upload: mockUpload,
      }),
    },
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    schema: () => ({
      from: (table: string) => {
        if (table === 'messages') {
          return {
            select: () => ({
              eq: (_col: string, _val: string) => ({
                order: () => ({ limit: mockMessagesLimit }),
                maybeSingle: mockMaybeSingle,
              }),
            }),
            upsert: mockUpsert,
          };
        }
        return {
          select: () => ({ in: () => ({ limit: async () => ({ data: [] }) }) }),
        };
      },
    }),
  }),
}));

import {
  ChatInputError,
  loadMessages,
  persistUserMessage,
  validateUserMessageInput,
} from './chat-store';
import type { ChatUIMessage, MessageRow } from './types';

function message(parts: unknown[]) {
  return { id: 'm1', role: 'user', parts };
}

function makeMessageRow(
  userId: string,
  storagePath: string,
  originalUrl = 'https://orig/x.png',
): MessageRow {
  return {
    id: 'm1',
    conversation_id: 'conv-1',
    user_id: userId,
    role: 'user',
    parts: [
      {
        type: 'file',
        url: originalUrl,
        mediaType: 'image/png',
        filename: 'file.png',
        providerMetadata: {
          mindlarp: { storagePath, bucket: 'chat-attachments' },
        },
      },
    ] as MessageRow['parts'],
    provider: '',
    model: '',
    status: 'complete',
    error: '',
    prompt_tokens: 0,
    completion_tokens: 0,
    note_ids: [],
    created_at: '2026-12-31T00:00:00.000Z',
  };
}

describe('validateUserMessageInput', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('accepts bounded text and data attachments', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    expect(() =>
      validateUserMessageInput(
        message([
          { type: 'text', text: 'hello' },
          { type: 'file', url: 'data:text/plain;base64,aGVsbG8=', filename: 'a.txt' },
        ]),
      ),
    ).not.toThrow();
  });

  it('rejects missing or malformed messages', () => {
    expect(() => validateUserMessageInput(null)).toThrow(ChatInputError);
    expect(() => validateUserMessageInput({ id: '', parts: [] })).toThrow(ChatInputError);
    expect(() => validateUserMessageInput({ id: 'm1', parts: 'x' })).toThrow(ChatInputError);
    expect(() => validateUserMessageInput(message([{ type: 'text', text: 3 }]))).toThrow(
      ChatInputError,
    );
  });

  it('caps text length and part count', () => {
    expect(() =>
      validateUserMessageInput(message([{ type: 'text', text: 'x'.repeat(100_001) }])),
    ).toThrow(/too long/i);
    expect(() =>
      validateUserMessageInput(
        message(Array.from({ length: 101 }, () => ({ type: 'text', text: 'x' }))),
      ),
    ).toThrow(/too many parts/i);
  });

  it('rejects oversized, malformed or foreign attachments', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    const big = `data:text/plain;base64,${'A'.repeat(14_000_000)}`;
    expect(() => validateUserMessageInput(message([{ type: 'file', url: big }]))).toThrow(/10 MB/);
    expect(() =>
      validateUserMessageInput(message([{ type: 'file', url: 'data:text/plain;base64,%%%' }])),
    ).toThrow(ChatInputError);
    expect(() =>
      validateUserMessageInput(message([{ type: 'file', url: 'https://evil.example/x.png' }])),
    ).toThrow(/uploaded through the chat/i);
    expect(() => validateUserMessageInput(message([{ type: 'file', url: 'not a url' }]))).toThrow(
      /invalid/i,
    );
    expect(() =>
      validateUserMessageInput(
        message(
          Array.from({ length: 7 }, () => ({
            type: 'file',
            url: 'data:text/plain;base64,aGVsbG8=',
          })),
        ),
      ),
    ).toThrow(/Up to 6 files/);
  });
});

describe('storagePath traversal guard in loadMessages / persistUserMessage', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    mockCreateSignedUrl.mockReset().mockImplementation(async (path: string) => ({
      data: {
        signedUrl: `https://project.supabase.co/storage/v1/object/sign/chat-attachments/${path}?token=signed`,
      },
      error: null,
    }));
    mockUpload.mockReset().mockResolvedValue({ error: null });
    mockMessagesLimit.mockReset();
    mockMaybeSingle.mockReset().mockResolvedValue({ data: null });
    mockUpsert.mockReset().mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['..', 'uid-1/conv-1/../file.png'],
    ['.', 'uid-1/./conv-1/file.png'],
    ['//', 'uid-1//conv-1/file.png'],
    ['\\', 'uid-1\\conv-1\\file.png'],
  ])(
    'drops unsafe storagePath containing %s without creating a signed URL',
    async (_label, badPath) => {
      mockMessagesLimit.mockResolvedValue({
        data: [makeMessageRow('uid-1', badPath, 'https://project.supabase.co/orig.png')],
        error: null,
      });

      const loaded = await loadMessages('conv-1');
      expect(mockCreateSignedUrl).not.toHaveBeenCalled();
      const filePart = loaded[0].parts[0];
      expect(filePart.type === 'file' && filePart.url).toBe('https://project.supabase.co/orig.png');

      const persisted = await persistUserMessage('conv-1', 'uid-1', {
        id: 'm2',
        role: 'user',
        parts: [
          {
            type: 'file',
            url: 'https://project.supabase.co/storage/v1/object/sign/chat-attachments/orig.png',
            mediaType: 'image/png',
            filename: 'file.png',
            providerMetadata: {
              other: { keep: true },
              mindlarp: { storagePath: badPath, bucket: 'chat-attachments' },
            },
          },
        ],
      } as unknown as ChatUIMessage);

      const persistedFile = persisted.parts[0];
      expect(persistedFile.type).toBe('file');
      if (persistedFile.type === 'file') {
        expect(persistedFile.providerMetadata?.mindlarp).toBeUndefined();
        expect(persistedFile.providerMetadata?.other).toEqual({ keep: true });
      }
      expect(mockCreateSignedUrl).not.toHaveBeenCalled();
    },
  );

  it('blocks traversal to another user uid via ../../ without minting a signed URL', async () => {
    const traversal = 'uid-1/conv-1/../../victim-uid/conv-9/secret.png';
    mockMessagesLimit.mockResolvedValue({
      data: [makeMessageRow('uid-1', traversal, 'https://project.supabase.co/orig.png')],
      error: null,
    });

    const loaded = await loadMessages('conv-1');
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
    const loadedPart = loaded[0].parts[0];
    expect(loadedPart.type === 'file' && loadedPart.url).toBe(
      'https://project.supabase.co/orig.png',
    );

    const persisted = await persistUserMessage('conv-1', 'uid-1', {
      id: 'm3',
      role: 'user',
      parts: [
        {
          type: 'file',
          url: 'https://project.supabase.co/storage/v1/object/sign/chat-attachments/orig.png',
          mediaType: 'image/png',
          filename: 'secret.png',
          providerMetadata: {
            mindlarp: { storagePath: traversal, bucket: 'chat-attachments' },
          },
        },
      ],
    } as unknown as ChatUIMessage);

    const persistedPart = persisted.parts[0];
    expect(
      persistedPart.type === 'file' && persistedPart.providerMetadata?.mindlarp,
    ).toBeUndefined();
    const upsertedRow = mockUpsert.mock.calls[0][0];
    expect(upsertedRow.parts[0].providerMetadata?.mindlarp).toBeUndefined();
  });

  it('still signs a legitimate <uid>/<conv>/file.png storagePath', async () => {
    const validPath = 'uid-1/conv-1/file.png';
    mockMessagesLimit.mockResolvedValue({
      data: [makeMessageRow('uid-1', validPath, 'https://project.supabase.co/orig.png')],
      error: null,
    });

    const loaded = await loadMessages('conv-1');
    expect(mockCreateSignedUrl).toHaveBeenCalledTimes(1);
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(validPath, 3600);
    const loadedPart = loaded[0].parts[0];
    expect(loadedPart.type === 'file' && loadedPart.url).toBe(
      `https://project.supabase.co/storage/v1/object/sign/chat-attachments/${validPath}?token=signed`,
    );

    const persisted = await persistUserMessage('conv-1', 'uid-1', {
      id: 'm4',
      role: 'user',
      parts: [
        {
          type: 'file',
          url: 'https://project.supabase.co/storage/v1/object/sign/chat-attachments/uid-1/conv-1/file.png?token=old',
          mediaType: 'image/png',
          filename: 'file.png',
          providerMetadata: {
            mindlarp: { storagePath: validPath, bucket: 'chat-attachments' },
          },
        },
      ],
    } as unknown as ChatUIMessage);

    const persistedPart = persisted.parts[0];
    expect(persistedPart.type === 'file' && persistedPart.providerMetadata?.mindlarp).toEqual({
      storagePath: validPath,
      bucket: 'chat-attachments',
    });
  });
});
