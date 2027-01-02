export const MAX_AVATAR_BYTES = 4 * 1024 * 1024;
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function profileName(saved: unknown, fullName: unknown, email?: string) {
  for (const value of [saved, fullName, email?.split('@')[0]]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return 'Account';
}
