import 'server-only';

import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';

export const AVATAR_BUCKET = 'chat-attachments';
export const avatarPath = (userId: string) => `${userId}/profile/avatar.webp`;

// Share one private read between the layout and settings for this request.
export const loadAvatar = cache(async (userId: string) => {
  try {
    const supabase = await createClient();
    const { data } = await supabase.storage.from(AVATAR_BUCKET).download(avatarPath(userId));
    if (!data || data.size > 128 * 1024 || data.type !== 'image/webp') return null;
    return 'data:image/webp;base64,' + Buffer.from(await data.arrayBuffer()).toString('base64');
  } catch {
    // Storage outages shouldn't block access to chat.
    return null;
  }
});
