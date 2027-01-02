'use server';

import { revalidatePath } from 'next/cache';
import sharp from 'sharp';
import { failure, PublicError, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';
import { AVATAR_BUCKET, avatarPath } from '@/lib/avatar';
import { AVATAR_TYPES, MAX_AVATAR_BYTES } from '@/lib/profile';

async function preparePhoto(file: File) {
  if (!file.size || file.size > MAX_AVATAR_BYTES || !AVATAR_TYPES.includes(file.type)) {
    throw new PublicError('Choose a JPG, PNG or WebP image up to 4 MB.');
  }
  try {
    const image = sharp(await file.arrayBuffer(), { limitInputPixels: 25_000_000 });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) throw new Error('Unsupported format');
    return await image.rotate().resize(192, 192, { fit: 'cover' }).webp({ quality: 85 }).toBuffer();
  } catch {
    throw new PublicError('Could not read this photo. Try a smaller JPG, PNG or WebP image.');
  }
}

export async function changeAvatar(form: FormData): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();
    const bucket = supabase.storage.from(AVATAR_BUCKET);
    const path = avatarPath(user.id);
    if (form.get('action') === 'remove') {
      const { error } = await bucket.remove([path]);
      if (error) throw error;
    } else {
      const file = form.get('photo');
      if (!(file instanceof File)) throw new PublicError('Choose a photo.');
      const { error } = await bucket.upload(path, await preparePhoto(file), {
        contentType: 'image/webp',
        upsert: true,
        cacheControl: '0',
      });
      if (error) throw error;
    }
    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
