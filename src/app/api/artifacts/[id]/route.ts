import { NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const url = new URL(request.url);
  const preview = url.searchParams.get('preview') === '1';

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data: artifact } = await supabase
    .schema('chat')
    .from('artifacts')
    .select('storage_path, title, mime_type')
    .eq('id', id)
    .maybeSingle();

  if (!artifact) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Model-authored HTML must never execute on the storage origin. Previews are
  // served from this origin under a CSP sandbox, so even a top-level tab gets an
  // opaque origin with no cookies, storage or same-origin access.
  if (preview) {
    const { data: blob, error: downloadError } = await supabase.storage
      .from('chat-artifacts')
      .download(artifact.storage_path);
    if (downloadError || !blob) {
      return NextResponse.json({ error: 'Could not read the artifact.' }, { status: 500 });
    }
    return new NextResponse(blob, {
      headers: {
        'Content-Type': artifact.mime_type,
        'Content-Security-Policy': 'sandbox allow-scripts',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
        'Cache-Control': 'private, no-store',
      },
    });
  }

  const { data, error } = await supabase.storage
    .from('chat-artifacts')
    .createSignedUrl(artifact.storage_path, 3600, {
      download: `${artifact.title.replace(/[^\w.\- ]+/g, '_')}`,
    });

  if (error || !data) {
    return NextResponse.json({ error: 'Could not sign the download.' }, { status: 500 });
  }

  return NextResponse.redirect(data.signedUrl);
}
