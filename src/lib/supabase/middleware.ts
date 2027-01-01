import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { buildAppCsp } from '@/lib/csp';

const AUTH_PAGES = ['/sign-in', '/sign-up'];
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || '';

function stripBasePath(pathname: string) {
  if (BASE_PATH && (pathname === BASE_PATH || pathname.startsWith(`${BASE_PATH}/`))) {
    return pathname.slice(BASE_PATH.length) || '/';
  }
  return pathname;
}

function appPath(pathname: string) {
  return `${BASE_PATH}${pathname === '/' ? '' : pathname}` || '/';
}

export async function updateSession(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = buildAppCsp(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const makeNextResponse = () => {
    const next = NextResponse.next({ request: { headers: requestHeaders } });
    next.headers.set('Content-Security-Policy', csp);
    return next;
  };

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    console.error('Supabase public environment is not configured.');
    return makeNextResponse();
  }

  let response = makeNextResponse();
  let refreshHeaders: Record<string, string> = {};

  const projectRef = new URL(supabaseUrl).hostname.split('.')[0];
  const legacyCookieNames = [
    ...new Set(
      request.cookies
        .getAll()
        .map((cookie) => cookie.name)
        .filter((name) => name.startsWith(`sb-${projectRef}-auth-token`)),
    ),
  ];

  const expireLegacyCookies = (target: NextResponse) => {
    for (const name of legacyCookieNames) {
      target.headers.append(
        'Set-Cookie',
        `${name}=; Domain=.mindlarp.com; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`,
      );
    }
  };

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        refreshHeaders = { ...(headers ?? {}) };

        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        const cookieHeader = request.cookies
          .getAll()
          .map(({ name, value }) => `${name}=${value}`)
          .join('; ');
        if (cookieHeader) requestHeaders.set('cookie', cookieHeader);

        response = makeNextResponse();

        for (const { name, value, options } of cookiesToSet) {
          // Active sessions are host-only. A sibling app must never receive
          // this app's auth cookie through Domain=.mindlarp.com.
          const { domain: _ignoredDomain, ...cookieOptions } = options ?? {};
          response.cookies.set(name, value, {
            ...cookieOptions,
            path: '/',
            sameSite: 'lax',
            secure: request.nextUrl.protocol === 'https:',
          });
        }

        for (const [name, value] of Object.entries(headers ?? {})) {
          response.headers.set(name, value);
        }
        response.headers.set('Content-Security-Policy', csp);
      },
    },
  });

  // getUser() verifies the user with Supabase Auth and refreshes the session
  // when needed. Do not treat an unverified local session as authorization.
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  // A missing session is the normal anonymous case, not a validation failure.
  if (error && error.message !== 'Auth session missing!') {
    console.warn('Supabase session validation failed:', error.message);
  }

  expireLegacyCookies(response);
  const pathname = stripBasePath(request.nextUrl.pathname);

  const redirectWithCookies = (url: URL) => {
    const redirectResponse = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) {
      redirectResponse.cookies.set(cookie);
    }
    for (const [name, value] of Object.entries(refreshHeaders)) {
      redirectResponse.headers.set(name, value);
    }
    redirectResponse.headers.set('Content-Security-Policy', csp);
    expireLegacyCookies(redirectResponse);
    return redirectResponse;
  };

  if (user && AUTH_PAGES.includes(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = appPath('/');
    url.search = '';
    return redirectWithCookies(url);
  }

  // Route-level authorization remains in the app's existing server guards;
  // middleware only synchronizes and validates the Supabase session.
  return response;
}
