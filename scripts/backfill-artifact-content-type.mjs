/**
 * Backfill Storage Content-Type for legacy HTML and SVG artifacts in the
 * `chat-artifacts` bucket so signed download URLs can never render active
 * content inline on the Supabase Storage origin.
 *
 * The `chat.artifacts.mime_type` database column is intentionally left
 * untouched so `/api/artifacts/[id]?preview=1` continues serving the original
 * MIME type under `Content-Security-Policy: sandbox allow-scripts`.
 *
 * Defaults to `--dry-run` (read-only metadata check). Pass `--apply` to update
 * affected objects in place.
 *
 *   node scripts/backfill-artifact-content-type.mjs              # dry-run (default)
 *   node scripts/backfill-artifact-content-type.mjs --dry-run    # dry-run
 *   node scripts/backfill-artifact-content-type.mjs --apply      # re-upload unsafe objects
 */
import { createClient } from '@supabase/supabase-js';

const BUCKET = 'chat-artifacts';
const PAGE_SIZE = 500;
const TARGET_DB_TYPES = new Set(['text/html', 'image/svg+xml']);
const UNSAFE_STORAGE_TYPES = new Set(['text/html', 'application/xhtml+xml', 'image/svg+xml']);

function printUsage() {
  console.log(
    'Usage: node scripts/backfill-artifact-content-type.mjs [--dry-run | --apply]\n' +
      '  --dry-run   Inspect metadata and list affected artifact IDs without modifying storage (default)\n' +
      '  --apply     Download and re-upload affected objects with a neutralized Content-Type',
  );
}

function parseFlags(argv) {
  const allowed = new Set(['--dry-run', '--apply', '--no-dry-run', '--help', '-h']);
  for (const arg of argv) {
    if (!allowed.has(arg)) {
      console.error(`Unknown flag: ${arg}`);
      printUsage();
      process.exit(1);
    }
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    printUsage();
    process.exit(0);
  }
  const wantsApply = argv.includes('--apply') || argv.includes('--no-dry-run');
  if (argv.includes('--dry-run') && wantsApply) {
    console.error('Cannot combine --dry-run with --apply.');
    process.exit(1);
  }
  return { dryRun: !wantsApply };
}

function baseMime(mediaType) {
  return (mediaType ?? '').split(';')[0].trim().toLowerCase();
}

function safeStorageContentType(mediaType) {
  const type = baseMime(mediaType);
  if (UNSAFE_STORAGE_TYPES.has(type)) {
    return 'text/plain; charset=utf-8';
  }
  return mediaType || 'application/octet-stream';
}

function isAlreadySafeContentType(currentContentType) {
  const base = baseMime(currentContentType);
  return Boolean(base) && !UNSAFE_STORAGE_TYPES.has(base);
}

function isUnsafeStoragePath(p) {
  if (!p || p.includes('\\') || p.includes('?') || p.includes('#')) return true;
  for (let index = 0; index < p.length; index += 1) {
    const code = p.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return p.split('/').some((segment) => {
    if (segment === '' || segment === '.' || segment === '..') return true;
    if (!segment.includes('%')) return false;
    try {
      const decoded = decodeURIComponent(segment);
      return (
        decoded === '.' ||
        decoded === '..' ||
        decoded.includes('/') ||
        decoded.includes('\\') ||
        decoded.includes('%')
      );
    } catch {
      return true;
    }
  });
}

function sanitizeMessage(message) {
  return String(message ?? 'unknown error').replace(
    /\b(sb_secret_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,
    '[REDACTED]',
  );
}

async function readStoredContentType(bucket, supabaseUrl, serviceKey, storagePath) {
  const { data, error } = await bucket.info(storagePath);
  if (!error && data) {
    const contentType = data.contentType || data.metadata?.mimetype || '';
    if (contentType) return { status: 'ok', contentType };
  }
  if (
    error &&
    (error.status === 404 ||
      error.statusCode === '404' ||
      error.code === 'NoSuchKey' ||
      /not[_ ]found/i.test(error.message ?? ''))
  ) {
    return { status: 'missing', contentType: '' };
  }

  const encodedPath = storagePath.split('/').map(encodeURIComponent).join('/');
  const headResponse = await fetch(`${supabaseUrl}/storage/v1/object/${BUCKET}/${encodedPath}`, {
    method: 'HEAD',
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
    },
  });
  if (headResponse.status === 400 || headResponse.status === 404) {
    return { status: 'missing', contentType: '' };
  }
  if (!headResponse.ok) {
    throw new Error(`HEAD status ${headResponse.status}`);
  }
  return {
    status: 'ok',
    contentType: headResponse.headers.get('content-type') ?? '',
  };
}

const { dryRun } = parseFlags(process.argv.slice(2));

const rawUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
const supabaseUrl = (
  rawUrl && !rawUrl.startsWith('replace-with') ? rawUrl : 'http://127.0.0.1:56321'
).replace(/\/+$/, '');
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

if (!serviceKey || serviceKey.startsWith('replace-with')) {
  console.error('Missing SUPABASE_SERVICE_ROLE_KEY environment variable.');
  process.exit(1);
}

const admin = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const bucket = admin.storage.from(BUCKET);

const modeLabel = dryRun ? 'dry-run' : 'apply';
console.log(`Starting artifact Content-Type backfill (mode=${modeLabel}, bucket=${BUCKET})`);

let scanned = 0;
let skipped = 0;
let missing = 0;
let updated = 0;
let failed = 0;
const affectedIds = [];

for (let offset = 0; ; offset += PAGE_SIZE) {
  const { data: rows, error } = await admin
    .schema('chat')
    .from('artifacts')
    .select('id, storage_path, mime_type')
    .or('mime_type.ilike.text/html%,mime_type.ilike.image/svg+xml%')
    .order('id', { ascending: true })
    .range(offset, offset + PAGE_SIZE - 1);

  if (error) {
    console.error(`Query failed: ${sanitizeMessage(error.message)}`);
    process.exit(1);
  }
  const batch = rows ?? [];
  if (batch.length === 0) break;

  for (const row of batch) {
    if (!TARGET_DB_TYPES.has(baseMime(row.mime_type))) continue;
    scanned += 1;

    if (typeof row.storage_path !== 'string' || isUnsafeStoragePath(row.storage_path)) {
      failed += 1;
      console.error(`[error] id=${row.id} unsafe storage_path skipped`);
      continue;
    }

    const nextContentType = safeStorageContentType(row.mime_type);

    try {
      const head = await readStoredContentType(bucket, supabaseUrl, serviceKey, row.storage_path);
      if (head.status === 'missing') {
        missing += 1;
        console.warn(`[missing] id=${row.id} path=${row.storage_path}`);
        continue;
      }

      const oldContentType = head.contentType || '(unknown)';
      if (isAlreadySafeContentType(head.contentType)) {
        skipped += 1;
        console.log(
          `[skip] id=${row.id} path=${row.storage_path} contentType="${oldContentType}" (already safe)`,
        );
        continue;
      }

      affectedIds.push(row.id);

      if (dryRun) {
        console.log(
          `[dry-run] id=${row.id} path=${row.storage_path} contentType="${oldContentType}" -> "${nextContentType}"`,
        );
        continue;
      }

      const { data: blob, error: downloadError } = await bucket.download(row.storage_path);
      if (downloadError || !blob) {
        throw new Error(downloadError?.message ?? 'empty download');
      }
      const bytes = Buffer.from(await blob.arrayBuffer());

      const { error: uploadError } = await bucket.upload(row.storage_path, bytes, {
        upsert: true,
        contentType: nextContentType,
      });
      if (uploadError) {
        throw new Error(uploadError.message);
      }

      updated += 1;
      console.log(
        `[updated] id=${row.id} path=${row.storage_path} contentType="${oldContentType}" -> "${nextContentType}"`,
      );
    } catch (err) {
      failed += 1;
      console.error(
        `[error] id=${row.id} path=${row.storage_path} reason="${sanitizeMessage(err?.message ?? err)}"`,
      );
    }
  }

  if (batch.length < PAGE_SIZE) break;
}

if (dryRun) {
  console.log(
    `Affected artifact IDs (${affectedIds.length}): ${affectedIds.length > 0 ? affectedIds.join(', ') : 'none'}`,
  );
}
console.log(
  `Done (mode=${modeLabel}): scanned=${scanned} affected=${affectedIds.length} updated=${updated} skipped=${skipped} missing=${missing} errors=${failed}`,
);

if (failed > 0) {
  process.exit(1);
}
