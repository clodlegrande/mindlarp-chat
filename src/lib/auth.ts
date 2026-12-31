import 'server-only';

import { PublicError } from '@/lib/action-result';
import { DEFAULT_MODEL } from '@/lib/models';
import { createClient } from '@/lib/supabase/server';
import type { ChatSettings } from '@/lib/types';

export async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new PublicError('Please sign in to continue.');
  return { supabase, user };
}

export const DEFAULT_SETTINGS: Omit<ChatSettings, 'user_id' | 'created_at' | 'updated_at'> = {
  display_name: '',
  response_language: 'en',
  theme: 'system',
  default_model: DEFAULT_MODEL,
  temperature: 0.7,
  max_tokens: 4096,
  top_p: 1,
  system_prompt: '',
  mode: 'chat',
  enabled_skills: [],
  send_on_enter: true,
  role: 'user',
};

export async function loadSettings(userId: string): Promise<ChatSettings> {
  const supabase = await createClient();
  const { data } = await supabase
    .schema('chat')
    .from('settings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (data) return data as ChatSettings;
  return {
    ...DEFAULT_SETTINGS,
    user_id: userId,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}
