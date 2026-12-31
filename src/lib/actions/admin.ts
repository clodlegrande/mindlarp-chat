'use server';

import { revalidatePath } from 'next/cache';
import type { User } from '@supabase/supabase-js';

import { failure, PublicError, type ActionResult } from '@/lib/action-result';
import { requireAdmin } from '@/lib/admin';
import { writeAdminAudit } from '@/lib/admin-audit';
import { notifyUserOfAdminAction } from '@/lib/admin-notify';
import { removeUserStorage } from '@/lib/chat-store';
import { validatePassword } from '@/lib/password-policy';
import { adminRefundCancel, resolveRefundRequest } from '@/lib/refunds';
import { createAdminClient } from '@/lib/supabase/admin';

const PLAN_IDS = ['pro', 'plus', 'studio'] as const;
export type ManagedPlan = (typeof PLAN_IDS)[number] | 'free';

async function adminContext(): Promise<User> {
  const { user, isAdmin, mfaRequired, freshAuth } = await requireAdmin();
  if (!user) throw new PublicError('Unauthorized');
  if (!isAdmin) {
    if (mfaRequired) {
      throw new PublicError(
        'Two-factor authentication is required for admin actions. Enable and verify it on the admin page.',
      );
    }
    throw new PublicError('Only service accounts can manage users.');
  }
  if (!freshAuth) {
    throw new PublicError(
      'Your admin session is older than 12 hours. Sign out and sign back in to continue.',
    );
  }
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
  fallbackName = '',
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
    const { data: profile } = await admin
      .schema('chat')
      .from('settings')
      .select('display_name')
      .eq('user_id', userId)
      .maybeSingle();
    const rawName =
      (profile?.display_name as string | undefined)?.trim() ||
      fallbackName.trim() ||
      normalized.split('@')[0] ||
      'MindLarp user';
    const displayName = rawName.slice(0, 80) || 'MindLarp user';

    const { data: created, error } = await admin
      .schema('mindlarp')
      .from('users')
      .insert({ email: normalized, display_name: displayName })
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
    const me = await adminContext();
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new PublicError('Invalid subscription update.');
    }
    if (input.plan !== 'free' && !PLAN_IDS.includes(input.plan)) {
      throw new PublicError('Unknown plan.');
    }
    if (typeof input.active !== 'boolean') throw new PublicError('Invalid subscription state.');
    if (typeof input.periodEnd !== 'string') throw new PublicError('Invalid period end.');

    const admin = createAdminClient();
    const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
    if (targetError || !target.user?.email) throw new PublicError('User not found.');

    const fallbackName =
      typeof target.user.user_metadata?.full_name === 'string'
        ? target.user.user_metadata.full_name
        : '';
    const canonicalId = await resolveOrCreateCanonical(
      admin,
      userId,
      target.user.email,
      fallbackName,
    );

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

    await writeAdminAudit(me, 'set_user_subscription', userId, {
      plan: input.plan,
      active: input.active,
      periodEnd: billing?.currentPeriodEnd ?? null,
    });
    await notifyUserOfAdminAction({
      email: target.user.email,
      subject: 'Your MindLarp subscription was changed',
      message: `An administrator changed your plan to ${input.plan}.`,
    });

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function resetUserPassword(userId: string, password: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (userId === me.id) throw new PublicError('Use Settings to change your own password.');
    if (typeof password !== 'string') throw new PublicError('Enter a password.');
    const passwordError = validatePassword(password);
    if (passwordError) throw new PublicError(passwordError);

    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.updateUserById(userId, { password });
    if (error) {
      if (error.status === 404) throw new PublicError('User not found.');
      throw new Error(error.message);
    }

    await writeAdminAudit(me, 'reset_user_password', userId, {});
    await notifyUserOfAdminAction({
      email: data.user?.email,
      subject: 'Your MindLarp password was reset',
      message:
        'An administrator reset the password for your MindLarp chat account. Sign in with the new password you were given and change it in Settings.',
    });
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Remove all enrolled MFA factors so the user can enroll a new authenticator.
 * Supabase revokes the user's active sessions when a verified factor is deleted. */
export async function resetUserMfa(userId: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (typeof userId !== 'string' || !userId) throw new PublicError('User not found.');

    const admin = createAdminClient();
    const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
    if (targetError || !target.user) throw new PublicError('User not found.');

    const { data: list, error: listError } = await admin.auth.admin.mfa.listFactors({ userId });
    if (listError) throw new Error(listError.message);
    const factors = list?.factors ?? [];
    if (factors.length === 0) {
      throw new PublicError('This user has no authenticator app configured.');
    }

    let removed = 0;
    for (const factor of factors) {
      const { error } = await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId });
      if (error) {
        // Deleting the last verified factor can also remove recovery codes.
        if (error.status === 404 || error.code === 'mfa_factor_not_found') continue;
        throw new Error(error.message);
      }
      removed += 1;
    }

    await writeAdminAudit(me, 'reset_user_mfa', userId, {
      removed,
      factorTypes: factors.map((factor) => factor.factor_type),
    });
    await notifyUserOfAdminAction({
      email: target.user.email,
      subject: 'Your MindLarp two-factor authentication was reset',
      message:
        'An administrator removed the authenticator app configured for your MindLarp account. Sign in again and set up a new authenticator on the admin page.',
    });

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function setUserBanned(userId: string, banned: boolean): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (userId === me.id) throw new PublicError('You cannot ban your own account.');
    if (typeof banned !== 'boolean') throw new PublicError('Invalid ban state.');

    const admin = createAdminClient();
    const { data: target } = await admin.auth.admin.getUserById(userId);
    const { error } = await admin.auth.admin.updateUserById(userId, {
      ban_duration: banned ? '876000h' : 'none',
    });
    if (error) throw new Error(error.message);

    await writeAdminAudit(me, banned ? 'ban_user' : 'unban_user', userId, {});
    await notifyUserOfAdminAction({
      email: target.user?.email,
      subject: banned ? 'Your MindLarp account was suspended' : 'Your MindLarp account was restored',
      message: banned
        ? 'An administrator suspended your MindLarp chat account.'
        : 'An administrator restored access to your MindLarp chat account.',
    });

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Admin email change: requires confirmation by the user at the new address. */
export async function setUserEmailAdmin(userId: string, email: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (userId === me.id) throw new PublicError('Use Settings to change your own email.');
    if (typeof email !== 'string') throw new PublicError('Enter a valid email.');
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new PublicError('Enter a valid email.');

    const admin = createAdminClient();
    const { data: target } = await admin.auth.admin.getUserById(userId);
    // Deliberately no email_confirm: the new address must confirm the change.
    const { error } = await admin.auth.admin.updateUserById(userId, { email: normalized });
    if (error) {
      if (error.status === 404) throw new PublicError('User not found.');
      throw new Error(error.message);
    }

    await writeAdminAudit(me, 'change_user_email', userId, {
      oldEmail: target.user?.email ?? null,
      newEmail: normalized,
    });
    await notifyUserOfAdminAction({
      email: target.user?.email,
      subject: 'Your MindLarp email change was requested',
      message: `An administrator requested changing your email to ${normalized}. Follow the confirmation link sent to the new address to complete it.`,
    });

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
    if (userId === me.id) throw new PublicError('You cannot change your own role.');
    if (role !== 'user' && role !== 'admin') throw new PublicError('Invalid role.');

    const admin = createAdminClient();
    const { data: target } = await admin.auth.admin.getUserById(userId);
    const { error } = await admin
      .schema('chat')
      .from('settings')
      .upsert({ user_id: userId, role }, { onConflict: 'user_id' });
    if (error) throw new Error(error.message);

    await writeAdminAudit(me, role === 'admin' ? 'grant_admin' : 'revoke_admin', userId, {});
    await notifyUserOfAdminAction({
      email: target.user?.email,
      subject: 'Your MindLarp role was changed',
      message:
        role === 'admin'
          ? 'An administrator granted you service-account access.'
          : 'An administrator removed your service-account access.',
    });

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Immediate subscription cancellation from the admin panel. */
export async function cancelUserSubscriptionAdmin(userId: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    const admin = createAdminClient();
    const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
    if (targetError || !target.user?.email) throw new PublicError('User not found.');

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
    if (!canonicalId) throw new PublicError('This user has no subscription.');

    const { data: account, error: accountError } = await admin
      .schema('mindlarp')
      .from('users')
      .select('billing')
      .eq('id', canonicalId)
      .single();
    if (accountError) throw new Error(accountError.message);
    const billing = (account?.billing ?? null) as Record<string, unknown> | null;
    if (!billing || !['active', 'trialing'].includes(String(billing.status))) {
      throw new PublicError('This user has no active subscription.');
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

    await writeAdminAudit(me, 'cancel_user_subscription', userId, {});
    await notifyUserOfAdminAction({
      email: target.user.email,
      subject: 'Your MindLarp subscription was canceled',
      message: 'An administrator canceled your MindLarp subscription.',
    });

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
    const me = await adminContext();
    const refund = await resolveRefundRequest(id, true);
    await writeAdminAudit(me, 'approve_refund_request', null, {
      requestId: id,
      amountRub: refund.amountRub,
      daysUnused: refund.daysUnused,
    });
    await notifyUserOfAdminAction({
      email: refund.email,
      subject: 'Your MindLarp refund was approved',
      message: `An administrator approved your pro-rata refund of ${refund.amountRub} ₽ (${refund.daysUnused} unused days). Your subscription has been canceled; the payment provider will process the refund.`,
    });
    revalidatePath('/admin');
    revalidatePath('/billing');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function rejectRefundRequest(id: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    const refund = await resolveRefundRequest(id, false);
    await writeAdminAudit(me, 'reject_refund_request', null, { requestId: id });
    await notifyUserOfAdminAction({
      email: refund.email,
      subject: 'Your MindLarp refund request was declined',
      message: 'An administrator reviewed and declined your refund request. Your plan remains active.',
    });
    revalidatePath('/admin');
    revalidatePath('/billing');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Admin-initiated cancellation with an immediate pro-rata refund request. */
export async function refundCancelUser(userId: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    const admin = createAdminClient();
    const { data: target } = await admin.auth.admin.getUserById(userId);
    await adminRefundCancel(userId);
    await writeAdminAudit(me, 'refund_cancel_user', userId, {});
    await notifyUserOfAdminAction({
      email: target.user?.email,
      subject: 'Your MindLarp subscription was canceled with a refund',
      message: 'An administrator canceled your subscription with a pro-rata refund request.',
    });
    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteUserAccountAdmin(userId: string): Promise<ActionResult> {
  try {
    const me = await adminContext();
    if (userId === me.id) throw new PublicError('You cannot delete your own account here.');

    // Service-role client: storage RLS would otherwise scope the cleanup to
    // the admin's own folder. Chat tables and the identity link cascade from
    // auth.users; the canonical billing account is kept.
    const admin = createAdminClient();
    const { data: target } = await admin.auth.admin.getUserById(userId);
    const targetEmail = target.user?.email ?? null;
    await removeUserStorage(admin, userId);

    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw new Error(error.message);

    await writeAdminAudit(me, 'delete_user_account', userId, { email: targetEmail });
    await notifyUserOfAdminAction({
      email: targetEmail,
      subject: 'Your MindLarp chat account was deleted',
      message: 'An administrator permanently deleted your MindLarp chat account and chat data.',
    });

    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
