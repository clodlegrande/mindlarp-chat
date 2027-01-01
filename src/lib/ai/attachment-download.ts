import { createDownload, type Experimental_DownloadFunction } from 'ai';

import { MAX_ATTACHMENT_TOTAL_BYTES } from '@/lib/limits';

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * The local Supabase origin, but only outside production and only when it is
 * a loopback address. Production attachment URLs are public Supabase signed
 * URLs and always go through the SDK's default SSRF-guarded download.
 */
function localSupabaseOrigin(): string | null {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production') {
    return null;
  }
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    return LOOPBACK_HOSTNAMES.has(hostname) ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * AI SDK 7.1 blocks downloads from private/IP URLs (SSRF guard), which also
 * blocks the local Supabase storage signed URLs used in development. This
 * download function fetches ONLY the exact configured loopback Supabase
 * origin directly (bounded, no redirects); every other URL is delegated to
 * the default guarded download. Returns undefined when no local exemption
 * applies, keeping the SDK default everywhere else.
 */
export function attachmentDownload(): Experimental_DownloadFunction | undefined {
  const trustedOrigin = localSupabaseOrigin();
  if (!trustedOrigin) return undefined;

  const guarded = createDownload({ maxBytes: MAX_ATTACHMENT_TOTAL_BYTES });
  return async (requests) =>
    Promise.all(
      requests.map(async (request) => {
        if (request.isUrlSupportedByModel) return null;
        if (request.url.origin !== trustedOrigin) {
          const [result] = await guarded([request]);
          return result;
        }
        const response = await fetch(request.url, {
          signal: request.abortSignal,
          redirect: 'error',
        });
        if (!response.ok) {
          throw new Error(`Attachment download failed (${response.status}).`);
        }
        const data = new Uint8Array(await response.arrayBuffer());
        if (data.byteLength > MAX_ATTACHMENT_TOTAL_BYTES) {
          throw new Error('Attachment is too large.');
        }
        return { data, mediaType: response.headers.get('content-type') ?? undefined };
      }),
    );
}
