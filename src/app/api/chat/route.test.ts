import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  history: vi.fn(),
  save: vi.fn(),
  finish: vi.fn(),
  reserve: vi.fn(),
  stream: vi.fn(),
}));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText: mocks.stream,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
  }),
}));
vi.mock('@/lib/auth', () => ({ loadSettings: async () => ({}) }));
vi.mock('@/lib/ai/gateway', () => ({ resolveGatewayKey: () => ({ apiKey: 'test' }) }));
vi.mock('@/lib/ai/providers', () => ({ resolveLanguageModel: () => ({}) }));
vi.mock('@/lib/ai/system-prompt', () => ({ buildSystemPrompt: () => 'test' }));
vi.mock('@/lib/ai/tools', () => ({ buildTools: () => ({}) }));
vi.mock('@/lib/subscription', () => ({
  reserveRequest: mocks.reserve,
  effectiveMaxOutputTokens: () => 500,
  maxModelSteps: () => 1,
}));
vi.mock('@/lib/chat-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/chat-store')>()),
  loadConversation: async () => ({ id: 'chat', model: 'larp-1', mode: 'chat' }),
  loadMessages: mocks.history,
  persistUserMessage: async (_chat: string, _user: string, message: unknown) => message,
  persistAssistantMessage: mocks.save,
  finishUsage: mocks.finish,
  touchConversation: vi.fn(),
}));

const user = { id: 'question', role: 'user', parts: [{ type: 'text', text: 'Question' }] };
const answer = { id: 'answer', role: 'assistant', parts: [{ type: 'text', text: 'Original' }] };
function request(messageId?: string) {
  return POST(
    new Request('https://example.org/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        id: 'chat',
        messages: [user],
        ...(messageId ? { messageId, trigger: 'regenerate-message' } : {}),
      }),
    }),
  );
}
function stream(end = 'finish') {
  return {
    totalUsage: Promise.resolve({ inputTokens: 10, outputTokens: 5 }),
    stream: new ReadableStream({
      start(controller) {
        for (const part of [
          { type: 'start' },
          { type: 'text-start', id: '1' },
          { type: 'text-delta', id: '1', text: 'New answer' },
          { type: 'text-end', id: '1' },
          { type: end, finishReason: 'stop' },
        ])
          controller.enqueue(part);
        controller.close();
      },
    }),
  };
}

describe('chat response persistence', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.history.mockResolvedValue([]);
    mocks.reserve.mockResolvedValue({ ok: true, usageId: 42, budget: 10000, subscription: {} });
    mocks.finish.mockResolvedValue(undefined);
    mocks.stream.mockImplementation(() => stream());
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it('streams the same unique id it inserts for each answer', async () => {
    const ids = new Set();
    for (let i = 0; i < 2; i++) {
      const body = await (await request()).text();
      const saved = mocks.save.mock.calls[i][2];
      expect(saved.id).toBeTruthy();
      expect(body).toContain('"messageId":"' + saved.id + '"');
      ids.add(saved.id);
    }
    expect(ids.size).toBe(2);
  });
  it('replaces only the last answer after streaming succeeds', async () => {
    mocks.history.mockResolvedValue([user, answer]);
    const result = await request('answer');
    expect(await result.text()).toContain('"messageId":"answer"');
    expect(mocks.save).toHaveBeenCalledWith(
      'chat',
      'owner',
      expect.objectContaining({ id: 'answer' }),
      expect.objectContaining({ replace: true, status: 'complete' }),
    );
    expect(mocks.stream.mock.calls[0][0].messages).toHaveLength(1);
  });
  it('rejects stale regeneration without charging', async () => {
    mocks.history.mockResolvedValue([user, answer, user]);
    expect((await request('answer')).status).toBe(409);
    expect(mocks.reserve).not.toHaveBeenCalled();
  });
  it.each([
    ['abort', 'stopped'],
    ['error', 'error'],
  ])('keeps the old answer on %s', async (end, status) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.history.mockResolvedValue([user, answer]);
    mocks.stream.mockImplementation(() => stream(end));
    await (await request('answer')).text();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledWith(42, expect.objectContaining({ status }));
  });
  it('releases a reservation if model setup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.stream.mockImplementation(() => {
      throw new Error('unavailable');
    });
    expect((await request()).status).toBe(503);
    expect(mocks.finish).toHaveBeenCalledExactlyOnceWith(
      42,
      expect.objectContaining({ status: 'error' }),
    );
  });

  it('does not stream or write when the weekly quota is exhausted', async () => {
    mocks.history.mockResolvedValue([user, answer]);
    mocks.reserve.mockResolvedValue({
      ok: false,
      reason: 'quota_exceeded',
      window: 'week',
      retryAt: new Date(Date.now() + 60000).toISOString(),
      limit: 20,
      used: 20,
      subscription: { planName: 'Free' },
    });
    expect((await request('answer')).status).toBe(429);
    expect(mocks.stream).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.finish).not.toHaveBeenCalled();
  });
  it('releases quota if persistence fails after a successful stream', async () => {
    mocks.save.mockRejectedValue(new Error('database unavailable'));
    const response = await request();
    await expect(response.text()).rejects.toThrow();
    expect(mocks.finish).toHaveBeenCalledExactlyOnceWith(
      42,
      expect.objectContaining({ status: 'error' }),
    );
  });

  it('returns the correct window, percentage and retry time for a short-window block', async () => {
    const retryAt = new Date(Date.now() + 120000).toISOString();
    mocks.reserve.mockResolvedValue({
      ok: false,
      reason: 'quota_exceeded',
      window: '5h',
      retryAt,
      cap: 'total',
      used: 19000,
      limit: 20000,
      subscription: { planName: 'Free' },
    });
    const result = await request();
    expect(result.status).toBe(429);
    expect(Number(result.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await result.json()).toMatchObject({ window: '5h', percent: 95, retryAt });
    expect(mocks.stream).not.toHaveBeenCalled();
  });
  it('settles the gateway token counts instead of the estimate', async () => {
    await (await request()).text();
    expect(mocks.reserve.mock.calls[0][0].inputTokens).toBeGreaterThan(0);
    expect(mocks.finish).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ promptTokens: 10, completionTokens: 5 }),
    );
  });
});
