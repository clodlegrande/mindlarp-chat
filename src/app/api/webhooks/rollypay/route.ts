import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

/**
 * Public RollyPay callback endpoint on chat.mindlarp.com.
 * The raw payload and signature headers are forwarded unchanged to the
 * canonical main-site webhook, where the signing secret remains stored.
 */
export async function POST(request: NextRequest) {
  const mainSiteUrl = process.env.MAIN_SITE_URL || 'https://mindlarp.com';
  const rawBody = await request.text();

  let upstream: Response;
  try {
    upstream = await fetch(new URL('/api/webhooks/rollypay', mainSiteUrl), {
      method: 'POST',
      headers: {
        'Content-Type': request.headers.get('content-type') || 'application/json',
        'x-timestamp': request.headers.get('x-timestamp') || '',
        'x-signature': request.headers.get('x-signature') || '',
      },
      body: rawBody,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return NextResponse.json({ error: 'Payment webhook relay is temporarily unavailable.' }, { status: 502 });
  }

  const body = await upstream.text();
  return new NextResponse(body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}
