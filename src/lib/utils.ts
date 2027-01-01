import { clsx, type ClassValue } from 'clsx';

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

export function truncate(text: string, maxLength: number) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

export function titleFromText(text: string) {
  const title = truncate(text, 64);
  return title || 'New chat';
}

export function formatNumber(value: number) {
  return new Intl.NumberFormat('en-US').format(value);
}

export function formatCompact(value: number) {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(
    value,
  );
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(iso: string) {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(iso);
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

/** Group items by a day bucket label: Today / Yesterday / Previous 7 days / Older. */
export function dayBucket(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfYesterday = new Date(startOfToday.getTime() - 86_400_000);
  const startOfWeek = new Date(startOfToday.getTime() - 7 * 86_400_000);
  if (date >= startOfToday) return 'Today';
  if (date >= startOfYesterday) return 'Yesterday';
  if (date >= startOfWeek) return 'Previous 7 days';
  return 'Older';
}

/**
 * Reject storage object keys that could traverse folders (`..`, `.`, `\`,
 * empty segments, query/fragment delimiters, ASCII control chars, or
 * percent-encoded dot/separator segments) before passing them to a prefix check
 * or URL builder.
 */
export function isUnsafeStoragePath(p: string): boolean {
  if (!p || p.includes('\\') || p.includes('?') || p.includes('#')) return true;
  for (let index = 0; index < p.length; index += 1) {
    const code = p.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return p.split('/').some((s) => {
    if (s === '' || s === '.' || s === '..') return true;
    if (!s.includes('%')) return false;
    try {
      const decoded = decodeURIComponent(s);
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

/**
 * HTML/XHTML must never be stored inline-renderable: a signed URL opened at
 * the top level would execute scripts on the Supabase storage origin.
 */
export function safeStorageContentType(mediaType: string | undefined): string {
  const type = (mediaType ?? '').split(';')[0].trim().toLowerCase();
  if (type === 'text/html' || type === 'application/xhtml+xml') {
    return 'text/plain; charset=utf-8';
  }
  return mediaType || 'application/octet-stream';
}

/**
 * Normalize a user-supplied redirect target to a same-origin relative path.
 * A prefix check is not enough: WHATWG URL parses "\" as "/", so "/\evil.com"
 * resolves to a foreign origin.
 */
export function safeRelativePath(value: string | null | undefined, origin: string): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/';
  const target = new URL(value, origin);
  if (target.origin !== origin) return '/';
  return `${target.pathname}${target.search}${target.hash}`;
}
