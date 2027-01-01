'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import {
  createCheckout,
  PLAN_IDS,
  readPaymentStatus,
  setSubscriptionCanceled,
  type PlanId,
} from '@/lib/account';
import { failure, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';
import { createRefundRequest } from '@/lib/refunds';

export async function startCheckout(formData: FormData) {
  const planId = String(formData.get('planId') ?? '');
  if (!PLAN_IDS.includes(planId as PlanId)) {
    redirect('/billing?checkout=invalid');
  }

  const { user } = await requireUser();

  let payUrl: string;
  try {
    const result = await createCheckout(user, planId as PlanId);
    payUrl = result.payUrl;
  } catch (error) {
    // Keep the customer-facing message generic, but preserve the actual
    // failure in Vercel runtime logs so checkout problems are diagnosable.
    console.error('[billing] Checkout creation failed', {
      name: error instanceof Error ? error.name : 'UnknownError',
      message: error instanceof Error ? error.message : String(error),
      status:
        typeof error === 'object' && error !== null && 'status' in error
          ? (error as { status?: unknown }).status
          : undefined,
    });
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? (error as { status?: unknown }).status
        : undefined;
    if (status === 429) redirect('/billing?checkout=throttled');
    if (status === 409) redirect('/billing?checkout=in-progress');
    redirect('/billing?checkout=unavailable');
  }

  if (!payUrl || !/^https:\/\//.test(payUrl)) {
    redirect('/billing?checkout=unavailable');
  }
  redirect(payUrl);
}

/**
 * Refresh the locally stored payment status. `POST /api/webhooks/rollypay` on
 * this app is the single verified webhook endpoint that mutates payment state.
 */
export async function refreshPaymentStatus(): Promise<ActionResult<string>> {
  try {
    const { user } = await requireUser();
    const { order } = await readPaymentStatus(user);
    revalidatePath('/billing');
    return { ok: true, data: order?.status ?? 'none' };
  } catch (error) {
    return failure(error);
  }
}

/** User-initiated pro-rata refund request; plan stays active until approved. */
export async function requestRefund(reason: string): Promise<ActionResult> {
  try {
    const { user } = await requireUser();
    await createRefundRequest(user, reason);
    revalidatePath('/billing');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Cancel at period end — access stays until the paid-through date. */
export async function cancelSubscription(): Promise<ActionResult> {
  try {
    const { user } = await requireUser();
    await setSubscriptionCanceled(user, true);
    revalidatePath('/billing');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Undo a scheduled cancellation while the period is still running. */
export async function resumeSubscription(): Promise<ActionResult> {
  try {
    const { user } = await requireUser();
    await setSubscriptionCanceled(user, false);
    revalidatePath('/billing');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
