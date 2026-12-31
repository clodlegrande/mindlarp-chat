import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatInputError, validateUserMessageInput } from './chat-store';

function message(parts: unknown[]) {
  return { id: 'm1', role: 'user', parts };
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
    expect(() => validateUserMessageInput(message([{ type: 'file', url: big }]))).toThrow(
      /10 MB/,
    );
    expect(() =>
      validateUserMessageInput(message([{ type: 'file', url: 'data:text/plain;base64,%%%' }])),
    ).toThrow(ChatInputError);
    expect(() =>
      validateUserMessageInput(message([{ type: 'file', url: 'https://evil.example/x.png' }])),
    ).toThrow(/uploaded through the chat/i);
    expect(() =>
      validateUserMessageInput(message([{ type: 'file', url: 'not a url' }])),
    ).toThrow(/invalid/i);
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
