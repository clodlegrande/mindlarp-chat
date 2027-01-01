import { describe, expect, it, vi, beforeEach } from 'vitest';

const { mockRequireUser, mockAdmin } = vi.hoisted(() => ({
  mockRequireUser: vi.fn(),
  mockAdmin: { storage: { from: vi.fn() } },
}));

vi.mock('@/lib/auth', () => ({ requireUser: mockRequireUser }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mockAdmin }));

import { exportAccountData } from './settings';

const USER_ID = '11111111-1111-1111-1111-111111111111';
const MESSAGE_COUNT = 12_500;

function rows(table: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${table}-${index}`,
    user_id: USER_ID,
    created_at: new Date(Date.UTC(2027, 0, 1, 0, 0, index % 60)).toISOString(),
  }));
}

const TABLE_ROWS: Record<string, Record<string, unknown>[]> = {
  settings: rows('settings', 1),
  projects: rows('projects', 2),
  conversations: rows('conversations', 2),
  messages: rows('messages', MESSAGE_COUNT),
  skills: rows('skills', 2),
  artifacts: rows('artifacts', 2),
  notes: rows('notes', 2),
  note_links: rows('note_links', 2),
  usage_events: rows('usage_events', 2),
};

function userClient() {
  return {
    schema: () => ({
      from: (table: string) => {
        const all = TABLE_ROWS[table] ?? [];
        const q: Record<string, unknown> = {};
        for (const op of ['select', 'eq', 'order']) q[op] = () => q;
        q.range = (from: number, to: number) =>
          Promise.resolve({ data: all.slice(from, to + 1), error: null });
        q.limit = (n: number) => Promise.resolve({ data: all.slice(0, n), error: null });
        return q;
      },
    }),
  };
}

interface UploadCapture {
  path: string;
  contentType?: string;
  content: string;
}

let uploads: UploadCapture[];
let removed: string[];
let uploadError: string | null;

function storageBucket() {
  return {
    list: async () => ({ data: [{ name: 'previous-export.ndjson' }], error: null }),
    remove: async (paths: string[]) => {
      removed.push(...paths);
      return { error: null };
    },
    upload: async (
      path: string,
      stream: AsyncIterable<Buffer | string>,
      opts: { contentType?: string },
    ) => {
      if (uploadError) return { error: { message: uploadError } };
      let content = '';
      for await (const chunk of stream) content += chunk.toString();
      uploads.push({ path, contentType: opts.contentType, content });
      return { error: null };
    },
    createSignedUrl: async (path: string, ttl: number, opts: { download?: string }) => ({
      data: { signedUrl: `https://storage.example/${path}?ttl=${ttl}&download=${opts.download}` },
      error: null,
    }),
  };
}

beforeEach(() => {
  uploads = [];
  removed = [];
  uploadError = null;
  mockRequireUser.mockReset().mockResolvedValue({
    supabase: userClient(),
    user: { id: USER_ID, email: 'u@example.com' },
  });
  mockAdmin.storage.from.mockReset().mockImplementation(() => storageBucket());
});

describe('streaming account export', () => {
  it('streams a large account to NDJSON and returns a 24h signed URL', async () => {
    const result = await exportAccountData();
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.fileName).toMatch(/^mindlarp-chat-export-.*\.ndjson$/);
    expect(result.data.downloadUrl).toContain(`ttl=86400`);
    expect(Date.parse(result.data.expiresAt)).toBeGreaterThan(Date.now() + 23 * 3600_000);

    expect(uploads).toHaveLength(1);
    expect(uploads[0].path).toBe(`${USER_ID}/${result.data.fileName}`);
    expect(uploads[0].contentType).toBe('application/x-ndjson');

    const lines = uploads[0].content
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const manifest = lines[0];
    expect(manifest.type).toBe('manifest');
    expect(manifest.format).toBe('ndjson');
    expect(manifest.account).toEqual({ id: USER_ID, email: 'u@example.com' });
    expect(manifest.tables).toContain('messages');

    const dataLines = lines.slice(1);
    const messages = dataLines.filter((line) => line.table === 'messages');
    expect(messages).toHaveLength(MESSAGE_COUNT);
    expect(messages[0].row.id).toBe('messages-0');
    expect(messages[MESSAGE_COUNT - 1].row.id).toBe(`messages-${MESSAGE_COUNT - 1}`);
    expect(dataLines.filter((line) => line.table === 'settings')).toHaveLength(1);
    // 8 streamed tables: messages 12500 + 7 tables x 2 rows + 1 settings row.
    expect(dataLines).toHaveLength(MESSAGE_COUNT + 14 + 1);
    expect(removed).toEqual([`${USER_ID}/previous-export.ndjson`]);
  });

  it('surfaces storage upload failures instead of returning a broken link', async () => {
    uploadError = 'bucket unavailable';
    const result = await exportAccountData();
    expect(result.ok).toBe(false);
  });
});
