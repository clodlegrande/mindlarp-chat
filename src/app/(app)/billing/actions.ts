'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { failure, type ActionResult } from '@/lib/action-result';
import { callMainSite } from '@/lib/main-site-bridge';

export async function startCheckout(formData: FormData) {
  const planId = String(formData.get('planId') ?? '');
  if (!['pro', 'plus', 'studio'].includes(planId)) {
    redirect('/billing?checkout=invalid');
  }

  let payUrl: string | undefined;
  try {
    const result = await callMainSite<{ payUrl?: string }>({ action: 'checkout', planId });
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
 * Ask the account service to reconcile the latest order with RollyPay. Used
 * when the customer is back from the pay page but the webhook has not landed.
 */
export async function refreshPaymentStatus(): Promise<ActionResult<string>> {
  try {
    const { order } = await callMainSite<{ order: { status?: string } | null }>({
      action: 'payment_status',
    });
    revalidatePath('/billing');
    return { ok: true, data: order?.status ?? 'none' };
  } catch (error) {
    return failure(error);
  }
}
