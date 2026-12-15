'use server';

import { revalidatePath } from 'next/cache';

import { failure, type ActionResult } from '@/lib/action-result';
import { requireAdmin } from '@/lib/admin';
import { removeUserStorage } from '@/lib/chat-store';
import { createAdminClient } from '@/lib/supabase/admin';

const PLAN_IDS = ['pro', 'plus', 'studio'] as const;
export type ManagedPlan = (typeof PLAN_IDS)[number] | 'free';

async function adminContext() {
  const { user, isAdmin } = await requireAdmin();
  if (!user) throw new Error('Unauthorized');
  if (!isAdmin) throw new Error('Only service accounts can manage users.');
  return user;
}

/**
 * Map a chat auth user to the canonical mindlarp account, creating the account
 * and identity link on first admin intervention (admin-driven counterpart of
 * the chat's verified-email linking).
 */
async function resolveOrCreateCanonical(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  email: string,
): Promise<string> {
  const { data: link } = await admin
    .from('sso_identity_links')
    .select('site_user_id')
    .eq('auth_user_id', userId)
    .maybeSingle();
  if (link?.site_user_id) return link.site_user_id as string;

  const normalized = email.trim().toLowerCase();
  const { data: existing, error: lookupError } = await admin
    .schema('mindlarp')
    .from('users')
    .select('id')
    .eq('email', normalized)
    .maybeSingle();
  if (lookupError) throw new Error('The mindlarp billing schema is not available.');

  let canonicalId = existing?.id as string | undefined;
  if (!canonicalId) {
    const { data: created, error } = await admin
      .schema('mindlarp')
      .from('users')
      .insert({ email: normalized })
      .select('id')
      .single();
    const createdId = created?.id as string | undefined;
    if (error || !createdId) {
      throw new Error(error?.message ?? 'Could not create the account.');
    }
    canonicalId = createdId;
  }

  await admin
    .from('sso_identity_links')
    .upsert(
      { site_user_id: canonicalId, auth_user_id: userId, email: normalized },
      { onConflict: 'auth_user_id', ignoreDuplicates: true },
    );
  return canonicalId;
}

export async function setUserSubscription(
  userId: string,
  input: { plan: ManagedPlan; active: boolean; periodEnd: string },
): Promise<ActionResult> {
  try {
    await adminContext();
    if (input.plan !== 'free' && !PLAN_IDS.includes(input.plan)) {
      throw new Error('Unknown plan.');
    }

    const admin = createAdminClient();
    const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
    if (targetError || !target.user?.email) throw new Error('User not found.');

    const canonicalId = await resolveOrCreateCanonical(admin, userId, target.user.email);

    let billing: Record<string, unknown> | null = null;
    if (input.plan !== 'free') {
      const parsed = input.periodEnd ? Date.parse(input.periodEnd) : NaN;
      const periodEnd = Number.isFinite(parsed)
        ? new Date(parsed).toISOString()
        : new Date(Date.now() + 30 * 86_400_000).toISOString();
      billing = {
        status: input.active ? 'active' : 'inactive',
        planId: input.plan,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        provider: 'admin',
      };
    }

    const { error } = await admin
      .schema('mindlarp')
      .from('users')
      .update({ billing, updated_at: new Date().toISOString() })
      .eq('id', canonicalId);
    if (error) throw new Error(error.message);

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function resetUserPassword(userId: string, password: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (userId === me.id) throw new Error('Use Settings to change your own password.');
    // The chat's own password policy is 6+ characters.
    if (password.length < 6) throw new Error('Password must be at least 6 characters.');

    const { error } = await createAdminClient().auth.admin.updateUserById(userId, { password });
    if (error) throw new Error(error.message);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function setUserBanned(userId: string, banned: boolean): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (userId === me.id) throw new Error('You cannot ban your own account.');

    const { error } = await createAdminClient().auth.admin.updateUserById(userId, {
      ban_duration: banned ? '876000h' : 'none',
    });
    if (error) throw new Error(error.message);

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteUserAccountAdmin(userId: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (userId === me.id) throw new Error('You cannot delete your own account here.');

    // Service-role client: storage RLS would otherwise scope the cleanup to
    // the admin's own folder. Chat tables and the identity link cascade from
    // auth.users; the canonical billing account is kept.
    const admin = createAdminClient();
    await removeUserStorage(admin, userId);

    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw new Error(error.message);

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
