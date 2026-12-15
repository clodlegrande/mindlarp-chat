import 'server-only';

import type { User } from '@supabase/supabase-js';

import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

/**
 * Service-account guard for /admin. The role is read with the service-role
 * key so a stale or forged client value can never grant access.
 */
export async function requireAdmin(): Promise<{ user: User | null; isAdmin: boolean }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { user: null, isAdmin: false };

  const { data } = await createAdminClient()
    .schema('chat')
    .from('settings')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle();
  return { user, isAdmin: data?.role === 'admin' };
}
