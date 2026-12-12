import { NextResponse, type NextRequest } from 'next/server';

import { createClient } from '@/lib/supabase/server';
import { safeRelativePath } from '@/lib/utils';

function appPath(path: string) {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
  return `${basePath}${path === '/' ? '' : path}` || '/';
}

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get('code');
  const next = safeRelativePath(url.searchParams.get('next'), url.origin);

  if (!code) {
    const target = new URL(appPath('/sign-in'), url.origin);
    target.searchParams.set('error', 'auth');
    return NextResponse.redirect(target);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    const target = new URL(appPath('/sign-in'), url.origin);
    target.searchParams.set('error', 'auth');
    return NextResponse.redirect(target);
  }

  return NextResponse.redirect(new URL(appPath(next), url.origin));
}
