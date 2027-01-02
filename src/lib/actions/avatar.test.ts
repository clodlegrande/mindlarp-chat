import sharp from 'sharp';
import { beforeEach, expect, it, vi } from 'vitest';
import { profileName, MAX_AVATAR_BYTES } from '@/lib/profile';
import { changeAvatar } from './avatar';

const { requireUser, upload, remove, revalidatePath } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ requireUser }));
vi.mock('next/cache', () => ({ revalidatePath }));

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({
    user: { id: 'owner' },
    supabase: {
      storage: {
        from: (bucket: string) => {
          expect(bucket).toBe('chat-attachments');
          return { upload, remove };
        },
      },
    },
  });
  upload.mockResolvedValue({ error: null });
  remove.mockResolvedValue({ error: null });
});

it('prefers a saved nickname and safely falls back when it is blank', () => {
  expect(profileName('  Мира  ', 'Other', 'mia@example.org')).toBe('Мира');
  expect(profileName(' ', ' Alex ', 'mia@example.org')).toBe('Alex');
  expect(profileName(null, {}, 'mia@example.org')).toBe('mia');
  expect(profileName(undefined, null)).toBe('Account');
});

it('stores a square WebP without EXIF in the signed-in user folder and refreshes the shell', async () => {
  const data = await sharp({ create: { width: 320, height: 240, channels: 3, background: 'red' } })
    .withMetadata()
    .png()
    .toBuffer();
  const form = new FormData();
  form.set('photo', new Blob([new Uint8Array(data)], { type: 'image/png' }), 'original.png');
  form.set('userId', 'other');
  expect(await changeAvatar(form)).toEqual({ ok: true });
  const [path, bytes, options] = upload.mock.calls[0];
  expect(path).toBe('owner/profile/avatar.webp');
  expect(options).toMatchObject({ contentType: 'image/webp', upsert: true });
  const metadata = await sharp(bytes).metadata();
  expect(metadata).toMatchObject({ format: 'webp', width: 192, height: 192 });
  expect(metadata.exif).toBeUndefined();
  expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');
});

it('rejects disguised and oversized images without replacing the current photo', async () => {
  for (const bytes of [
    '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>',
    'broken',
    new Uint8Array(MAX_AVATAR_BYTES + 1),
  ]) {
    const form = new FormData();
    form.set('photo', new Blob([bytes], { type: 'image/png' }), 'avatar.png');
    expect((await changeAvatar(form)).ok).toBe(false);
  }
  expect(upload).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it('removes only the signed-in user photo', async () => {
  const form = new FormData();
  form.set('action', 'remove');
  form.set('path', 'other/profile/avatar.webp');
  expect(await changeAvatar(form)).toEqual({ ok: true });
  expect(remove).toHaveBeenCalledWith(['owner/profile/avatar.webp']);
  expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');
});
