'use server';

import { redirect } from 'next/navigation';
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
