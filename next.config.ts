import type { NextConfig } from 'next';

function supabaseOrigins(): { http: string; ws: string }[] {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!raw) return [];
  try {
    const url = new URL(raw);
    const ws = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return [
      {
        http: url.origin,
        ws: `${ws}//${url.host}`,
      },
    ];
  } catch {
    return [];
  }
}

function contentSecurityPolicy(): string {
  const isProd = process.env.NODE_ENV === 'production';
  const supabase = supabaseOrigins();
  const connect = ["'self'", ...supabase.flatMap((origin) => [origin.http, origin.ws])];
  const images = ["'self'", 'data:', 'blob:', ...supabase.map((origin) => origin.http)];
  // Next.js dev mode needs eval for HMR/source maps; production does not.
  const scripts = ["'self'", "'unsafe-inline'", ...(isProd ? [] : ["'unsafe-eval'", 'blob:'])];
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

const nextConfig: NextConfig = {
  // Production is mounted behind mindlarp.com/chat; previews stay at the root.
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || '',
  experimental: {
    serverActions: {
      bodySizeLimit: '25mb',
    },
  },
  async headers() {
    const headers = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ];
    if (process.env.NODE_ENV === 'production') {
      headers.push({
        key: 'Strict-Transport-Security',
        value: 'max-age=63072000; includeSubDomains; preload',
      });
    }
    return [{ source: '/(.*)', headers }];
  },
};

export default nextConfig;
