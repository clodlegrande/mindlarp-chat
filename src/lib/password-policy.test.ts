import { describe, expect, it } from 'vitest';

import { MIN_PASSWORD_LENGTH, validatePassword } from './password-policy';

describe('validatePassword', () => {
  it('accepts the seeded and audit passwords', () => {
    expect(validatePassword('demo-password-123')).toBeNull();
    expect(validatePassword('audit-password-123')).toBeNull();
  });

  it('requires the documented minimum length', () => {
    expect(validatePassword('Ab1!'.repeat(Math.floor((MIN_PASSWORD_LENGTH - 1) / 4)))).toMatch(
      /at least/,
    );
  });

  it('requires letters, digits and a symbol', () => {
    expect(validatePassword('abcdefghijkl')).toMatch(/letters and numbers/);
    expect(validatePassword('123456789012')).toMatch(/letters and numbers/);
    expect(validatePassword('abcdefghij12')).toMatch(/symbol/);
  });

  it('rejects excessively long passwords and non-strings', () => {
    expect(validatePassword(`${'a'.repeat(71)}1!`)).toMatch(/at most/);
    expect(validatePassword(null as unknown as string)).toMatch(/at least/);
  });
});
