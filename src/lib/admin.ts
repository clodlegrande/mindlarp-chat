import 'server-only';

import type { User } from '@supabase/supabase-js';

import { ADMIN_SESSION_MAX_AGE_SECONDS } from '@/lib/limits';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

export interface AdminGuard {
  user: User | null;
  /** True when the account has the admin role AND passed MFA. */
  isAdmin: boolean;
  /** True when the account is an admin but the session is not at AAL2. */
  mfaRequired: boolean;
  /** True when the admin authenticated recently enough for destructive actions. */
  freshAuth: boolean;
}

interface SessionClaims {
  aal?: unknown;
  amr?: unknown;
}

async function readSessionClaims(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<SessionClaims | null> {
  try {
    const { data, error } = await supabase.auth.getClaims();
    if (!error && data?.claims) return data.claims as SessionClaims;
  } catch {
    // Fall through to the MFA helper below.
  }
  try {
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (!error && data) return { aal: data.currentLevel, amr: [] };
  } catch {
    // Fail closed below.
  }
  return null;
}

function latestAmrTimestamp(amr: unknown): number | null {
  if (!Array.isArray(amr)) return null;
  let latest: number | null = null;
  for (const entry of amr) {
    if (!entry || typeof entry !== 'object' || !('timestamp' in entry)) continue;
    const timestamp = Number((entry as { timestamp?: unknown }).timestamp);
    if (Number.isFinite(timestamp)) latest = Math.max(latest ?? 0, timestamp);
  }
  return latest;
}

function isRecentAuth(user: User, amr: unknown): boolean {
  const latest =
    latestAmrTimestamp(amr) ??
    (user.last_sign_in_at ? Math.floor(Date.parse(user.last_sign_in_at) / 1000) : null);
  if (latest === null || !Number.isFinite(latest)) return false;
  return Math.floor(Date.now() / 1000) - latest <= ADMIN_SESSION_MAX_AGE_SECONDS;
}

/**
 * Service-account guard for /admin. The role is read with the service-role
 * key so a stale or forged client value can never grant access, and admins
 * must have completed a second authentication factor (AAL2) on this session.
 */
export async function requireAdmin(): Promise<AdminGuard> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { user: null, isAdmin: false, mfaRequired: false, freshAuth: false };

  const { data } = await createAdminClient()
    .schema('chat')
    .from('settings')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle();
  const roleAdmin = data?.role === 'admin';
  if (!roleAdmin) {
    return { user, isAdmin: false, mfaRequired: false, freshAuth: false };
  }

  const claims = await readSessionClaims(supabase);
  const mfaRequired = claims?.aal !== 'aal2';
  const freshAuth = isRecentAuth(user, claims?.amr);
  return { user, isAdmin: !mfaRequired, mfaRequired, freshAuth };
}
