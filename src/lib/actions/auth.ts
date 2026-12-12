'use server';

import { redirect } from 'next/navigation';

import { createClient } from '@/lib/supabase/server';

/**
 * Sign-in is Supabase OAuth (Google / GitHub / Discord) plus email/password.
 * Accounts are provisioned automatically on first sign-in.
 */
export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect('/sign-in');
}
