import { describe, expect, it } from 'vitest';

import { buildAppCsp } from './csp';

describe('buildAppCsp', () => {
  it('uses a per-request nonce without unsafe-inline in script-src', () => {
    const csp = buildAppCsp('testNonce123==', true);
    expect(csp).toContain("script-src 'self' 'nonce-testNonce123=='");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/);
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('allows eval only outside production for Next.js HMR', () => {
    const devCsp = buildAppCsp('devNonce==', false);
    expect(devCsp).toContain("'nonce-devNonce=='");
    expect(devCsp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(devCsp).toContain("'unsafe-eval'");
  });
});
