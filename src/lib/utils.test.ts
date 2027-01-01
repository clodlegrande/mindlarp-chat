import { describe, expect, it } from 'vitest';

import {
  dayBucket,
  formatBytes,
  isUnsafeStoragePath,
  safeRelativePath,
  safeStorageContentType,
  titleFromText,
  truncate,
} from './utils';

describe('truncate / titleFromText', () => {
  it('collapses whitespace and cuts with ellipsis', () => {
    expect(truncate('  hello   world  ', 20)).toBe('hello world');
    expect(truncate('a'.repeat(100), 10)).toBe('aaaaaaaaa…');
  });

  it('falls back to New chat for empty input', () => {
    expect(titleFromText('   ')).toBe('New chat');
    expect(titleFromText('Plan the launch')).toBe('Plan the launch');
  });
});

describe('safeRelativePath', () => {
  const origin = 'https://chat.mindlarp.com';

  it('keeps same-origin paths, query and hash', () => {
    expect(safeRelativePath('/usage?tab=tokens#top', origin)).toBe('/usage?tab=tokens#top');
    expect(safeRelativePath('/', origin)).toBe('/');
  });

  it('rejects protocol-relative and absolute foreign targets', () => {
    expect(safeRelativePath('//evil.com', origin)).toBe('/');
    expect(safeRelativePath('https://evil.com/x', origin)).toBe('/');
  });

  it('rejects backslash targets that WHATWG URL resolves off-origin', () => {
    expect(safeRelativePath('/\\evil.com', origin)).toBe('/');
    expect(safeRelativePath('\\\\evil.com', origin)).toBe('/');
    expect(safeRelativePath('/\t/evil.com', origin)).toBe('/');
  });

  it('falls back for empty input', () => {
    expect(safeRelativePath(null, origin)).toBe('/');
    expect(safeRelativePath('', origin)).toBe('/');
  });
});

describe('isUnsafeStoragePath', () => {
  it('accepts normalized user/conversation object paths', () => {
    expect(isUnsafeStoragePath('uid-1/conv-1/file.png')).toBe(false);
    expect(isUnsafeStoragePath('uid-1/conv-1/1234-report.v2_final.pdf')).toBe(false);
  });

  it('rejects dot segments, empty segments, backslashes and encoded traversals', () => {
    expect(isUnsafeStoragePath('')).toBe(true);
    expect(isUnsafeStoragePath('uid-1/conv-1/..')).toBe(true);
    expect(isUnsafeStoragePath('uid-1/conv-1/../../victim/file.png')).toBe(true);
    expect(isUnsafeStoragePath('uid-1/./conv-1/file.png')).toBe(true);
    expect(isUnsafeStoragePath('uid-1//conv-1/file.png')).toBe(true);
    expect(isUnsafeStoragePath('/uid-1/conv-1/file.png')).toBe(true);
    expect(isUnsafeStoragePath('uid-1/conv-1/file.png/')).toBe(true);
    expect(isUnsafeStoragePath('uid-1\\conv-1\\file.png')).toBe(true);
    expect(isUnsafeStoragePath('uid-1/conv-1/%2e%2e/%2e%2e/victim/file.png')).toBe(true);
    expect(isUnsafeStoragePath('uid-1/conv-1/.\t./victim/file.png')).toBe(true);
    expect(isUnsafeStoragePath('uid-1/conv-1/file.png?download=1')).toBe(true);
  });
});

describe('safeStorageContentType', () => {
  it('neutralizes inline-renderable HTML types', () => {
    expect(safeStorageContentType('text/html')).toBe('text/plain; charset=utf-8');
    expect(safeStorageContentType('text/html; charset=utf-8')).toBe('text/plain; charset=utf-8');
    expect(safeStorageContentType('application/xhtml+xml')).toBe('text/plain; charset=utf-8');
    expect(safeStorageContentType('TEXT/HTML')).toBe('text/plain; charset=utf-8');
  });

  it('keeps safe types and defaults empty ones', () => {
    expect(safeStorageContentType('image/png')).toBe('image/png');
    expect(safeStorageContentType('application/pdf')).toBe('application/pdf');
    expect(safeStorageContentType('')).toBe('application/octet-stream');
    expect(safeStorageContentType(undefined)).toBe('application/octet-stream');
  });
});

describe('formatBytes', () => {
  it('formats across units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});

describe('dayBucket', () => {
  it('buckets recent timestamps', () => {
    const now = new Date();
    expect(dayBucket(now.toISOString())).toBe('Today');
    expect(dayBucket(new Date(now.getTime() - 86_400_000).toISOString())).toBe('Yesterday');
    expect(dayBucket(new Date(now.getTime() - 3 * 86_400_000).toISOString())).toBe(
      'Previous 7 days',
    );
    expect(dayBucket(new Date(now.getTime() - 30 * 86_400_000).toISOString())).toBe('Older');
  });
});
