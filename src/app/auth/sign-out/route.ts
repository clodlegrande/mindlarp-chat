import { NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';

export async function POST(request: Request) {
  const supabase = await createClient();
  await supabase.auth.signOut();

  // Redirect to the host that received the sign-out request. NEXT_PUBLIC_*
  // values are baked into a Next.js build and can be stale on an older
  // deployment after a Vercel environment variable is edited.
  const requestOrigin = new URL(request.url).origin;
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

  return NextResponse.redirect(new URL(`${basePath}/sign-in`, requestOrigin), {
    status: 303,
  });
}
