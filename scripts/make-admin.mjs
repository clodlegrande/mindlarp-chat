/**
 * Promote a chat account to a service account (admin) — or demote with --off.
 * Uses the service-role key because chat.settings.role is read-only for
 * clients. Works against the local stack and the hosted project.
 *
 *   node scripts/make-admin.mjs you@example.com
 *   node scripts/make-admin.mjs you@example.com --off
 */
import { createClient } from '@supabase/supabase-js';

function envOr(name, fallback) {
  const value = process.env[name];
  return value && !value.startsWith('replace-with') ? value : fallback;
}

const SUPABASE_URL = envOr('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:56321');
const SERVICE_KEY = envOr('SUPABASE_SERVICE_ROLE_KEY', 'sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz');

const email = (process.argv[2] ?? '').trim().toLowerCase();
const demote = process.argv.includes('--off');
if (!email || !email.includes('@')) {
  console.error('Usage: node scripts/make-admin.mjs <email> [--off]');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let user = null;
for (let page = 1; page <= 50 && !user; page += 1) {
  const { data: list, error: listError } = await admin.auth.admin.listUsers({
    page,
    perPage: 1000,
  });
  if (listError) {
    console.error('Cannot reach Supabase Auth:', listError.message);
    process.exit(1);
  }
  user = list.users.find((entry) => entry.email?.toLowerCase() === email) ?? null;
  if (list.users.length < 1000) break;
}
if (!user) {
  console.error(`No auth user with email ${email}`);
  process.exit(1);
}

const role = demote ? 'user' : 'admin';
const { error } = await admin
  .schema('chat')
  .from('settings')
  .upsert({ user_id: user.id, role }, { onConflict: 'user_id' });
if (error) {
  console.error('Failed to set role:', error.message);
  process.exit(1);
}
console.log(
  `${email} is now ${role === 'admin' ? 'a service account (admin)' : 'a regular user'}.`,
);
