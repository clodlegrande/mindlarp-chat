function supabaseOrigins(): { http: string; ws: string }[] {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!raw) return [];
  try {
    const url = new URL(raw);
    const ws = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return [{ http: url.origin, ws: `${ws}//${url.host}` }];
  } catch {
    return [];
  }
}

/**
 * Per-request Content-Security-Policy for HTML pages. Uses a cryptographic
 * nonce instead of `'unsafe-inline'` in `script-src`.
 */
export function buildAppCsp(nonce: string, isProd = process.env.NODE_ENV === 'production'): string {
  const supabase = supabaseOrigins();
  const connect = ["'self'", ...supabase.flatMap((origin) => [origin.http, origin.ws])];
  const images = ["'self'", 'data:', 'blob:', ...supabase.map((origin) => origin.http)];
  const scripts = ["'self'", `'nonce-${nonce}'`, ...(isProd ? [] : ["'unsafe-eval'", 'blob:'])];
  const directives = [
    "default-src 'self'",
    `script-src ${scripts.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${images.join(' ')}`,
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "media-src 'self' blob:",
    "object-src 'none'",
    "frame-src 'self' blob:",
    "worker-src 'self' blob:",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    ...(isProd ? ['upgrade-insecure-requests'] : []),
  ];
  return directives.join('; ');
}
