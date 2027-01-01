import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Production is mounted behind mindlarp.com/chat; previews stay at the root.
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || '',
  experimental: {
    serverActions: {
      bodySizeLimit: '25mb',
    },
  },
  async headers() {
    // HTML page CSP is generated per request with a cryptographic nonce in
    // src/proxy.ts, and /api/artifacts/[id]?preview=1 sets its own strict
    // `Content-Security-Policy: sandbox allow-scripts` without collision.
    const commonHeaders = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ];
    if (process.env.NODE_ENV === 'production') {
      commonHeaders.push({
        key: 'Strict-Transport-Security',
        value: 'max-age=63072000; includeSubDomains; preload',
      });
    }
    return [
      { source: '/(.*)', headers: commonHeaders },
      {
        source: '/api/:path((?!artifacts(?:/|$)).*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "default-src 'none'; frame-ancestors 'none'",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
