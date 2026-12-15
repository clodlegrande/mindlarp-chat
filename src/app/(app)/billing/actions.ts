'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { createCheckout, PLAN_IDS, readPaymentStatus, type PlanId } from '@/lib/account';
import { failure, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';

export async function startCheckout(formData: FormData) {
  const planId = String(formData.get('planId') ?? '');
  if (!PLAN_IDS.includes(planId as PlanId)) {
    redirect('/billing?checkout=invalid');
  }

  let payUrl: string | undefined;
  try {
    const { user } = await requireUser();
    const result = await createCheckout(user, planId as PlanId);
    payUrl = result.payUrl;
  } catch {
    redirect('/billing?checkout=unavailable');
  }

  if (!payUrl || !/^https:\/\//.test(payUrl)) {
    redirect('/billing?checkout=unavailable');
  }
  redirect(payUrl);
}

/**
 * Reconcile the latest order with RollyPay. Used when the customer is back
 * from the pay page but the webhook has not landed.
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
