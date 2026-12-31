import 'server-only';

import type { User } from '@supabase/supabase-js';

import { createAdminClient } from '@/lib/supabase/admin';

export interface AdminAuditEntry {
  id: number | string;
  actor_id: string | null;
  actor_email: string;
  action: string;
  target_user_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

/** Append an immutable record of a privileged admin mutation. */
export async function writeAdminAudit(
  actor: Pick<User, 'id' | 'email'>,
  action: string,
  targetUserId: string | null,
  details: Record<string, unknown> = {},
): Promise<void> {
  try {
    const { error } = await createAdminClient()
      .schema('chat')
      .from('admin_audit_log')
      .insert({
        actor_id: actor.id,
        actor_email: actor.email ?? '',
        action,
        target_user_id: targetUserId,
        details,
      });
    if (error) console.error('[admin-audit] insert failed:', error.message);
  } catch (error) {
    console.error('[admin-audit] insert failed:', error);
  }
}

export async function listAdminAudit(limit = 100): Promise<AdminAuditEntry[]> {
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 200);
  try {
    const { data, error } = await createAdminClient()
      .schema('chat')
      .from('admin_audit_log')
      .select('id, actor_id, actor_email, action, target_user_id, details, created_at')
      .order('created_at', { ascending: false })
      .limit(safeLimit);
    if (error) {
      console.error('[admin-audit] read failed:', error.message);
      return [];
    }
    return (data ?? []) as AdminAuditEntry[];
  } catch (error) {
    console.error('[admin-audit] read failed:', error);
    return [];
  }
}
