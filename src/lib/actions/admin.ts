'use server';

import { revalidatePath } from 'next/cache';

import { failure, type ActionResult } from '@/lib/action-result';
import { requireAdmin } from '@/lib/admin';
import { removeUserStorage } from '@/lib/chat-store';
import { adminRefundCancel, resolveRefundRequest } from '@/lib/refunds';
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

/** Admin email change: immediate, no confirmation round-trip. */
export async function setUserEmailAdmin(userId: string, email: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (userId === me.id) throw new Error('Use Settings to change your own email.');
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new Error('Enter a valid email.');

    const admin = createAdminClient();
    const { error } = await admin.auth.admin.updateUserById(userId, {
      email: normalized,
      email_confirm: true,
    });
    if (error) throw new Error(error.message);

    // Keep the identity link's email in sync; the canonical billing account
    // itself stays attached to the same user.
    await admin.from('sso_identity_links').update({ email: normalized }).eq('auth_user_id', userId);

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Appoint or dismiss a service account. Role writes go through the service
 * key — the trigger guard rejects them from any client session. */
export async function setUserRoleAdmin(
  userId: string,
  role: 'user' | 'admin',
): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (userId === me.id) throw new Error('You cannot change your own role.');

    const { error } = await createAdminClient()
      .schema('chat')
      .from('settings')
      .upsert({ user_id: userId, role }, { onConflict: 'user_id' });
    if (error) throw new Error(error.message);

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Immediate subscription cancellation from the admin panel. */
export async function cancelUserSubscriptionAdmin(userId: string): Promise<ActionResult> {
  try {
    await adminContext();
    const admin = createAdminClient();
    const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
    if (targetError || !target.user?.email) throw new Error('User not found.');

    const { data: link } = await admin
      .from('sso_identity_links')
      .select('site_user_id')
      .eq('auth_user_id', userId)
      .maybeSingle();
    let canonicalId = link?.site_user_id as string | undefined;
    if (!canonicalId) {
      const { data: byEmail } = await admin
        .schema('mindlarp')
        .from('users')
        .select('id')
        .eq('email', target.user.email.trim().toLowerCase())
        .maybeSingle();
      canonicalId = byEmail?.id as string | undefined;
    }
    if (!canonicalId) throw new Error('This user has no subscription.');

    const { data: account, error: accountError } = await admin
      .schema('mindlarp')
      .from('users')
      .select('billing')
      .eq('id', canonicalId)
      .single();
    if (accountError) throw new Error(accountError.message);
    const billing = (account?.billing ?? null) as Record<string, unknown> | null;
    if (!billing || !['active', 'trialing'].includes(String(billing.status))) {
      throw new Error('This user has no active subscription.');
    }

    const { error } = await admin
      .schema('mindlarp')
      .from('users')
      .update({
        billing: { ...billing, status: 'canceled', cancelAtPeriodEnd: false },
        updated_at: new Date().toISOString(),
      })
      .eq('id', canonicalId);
    if (error) throw new Error(error.message);

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Approve a refund: plan cancels now; send the money in the RollyPay
 * dashboard — the refunded webhook marks the request completed. */
export async function approveRefundRequest(id: string): Promise<ActionResult> {
  try {
    await adminContext();
    await resolveRefundRequest(id, true);
    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function rejectRefundRequest(id: string): Promise<ActionResult> {
  try {
    await adminContext();
    await resolveRefundRequest(id, false);
    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Admin-initiated cancellation with an immediate pro-rata refund request. */
export async function refundCancelUser(userId: string): Promise<ActionResult> {
  try {
    await adminContext();
    await adminRefundCancel(userId);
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
