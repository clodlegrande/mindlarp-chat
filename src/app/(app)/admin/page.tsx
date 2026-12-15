import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import type { User } from '@supabase/supabase-js';

import { requireAdmin } from '@/lib/admin';
import { listOpenRefundRequests } from '@/lib/refunds';
import { createAdminClient } from '@/lib/supabase/admin';
import { AdminClient, type ManagedUser } from './admin-client';

export const metadata: Metadata = { title: 'Admin' };

interface BillingRecord {
  status?: string;
  planId?: string;
  currentPeriodEnd?: string;
  cancelAtPeriodEnd?: boolean;
}

interface PaymentOrderRow {
  user_id: string;
  order_id: string;
  plan_id: string;
  status: string;
  amount_rub: number;
  test_mode: boolean;
  created_at: string;
}

export default async function AdminPage() {
  const { user, isAdmin } = await requireAdmin();
  if (!user) redirect('/sign-in');
  if (!isAdmin) notFound();

  const admin = createAdminClient();
  const authUsers: User[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    authUsers.push(...data.users);
    if (data.users.length < 200) break;
  }

  const startOfUtcDay = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const [settings, links, canonical, totals, today, orders] = await Promise.all([
    admin
      .schema('chat')
      .from('settings')
      .select('user_id, display_name, role')
      .then((r) => r.data ?? []),
    admin
      .from('sso_identity_links')
      .select('auth_user_id, site_user_id')
      .then((r) => r.data ?? []),
    admin
      .schema('mindlarp')
      .from('users')
      .select('id, billing')
      .then((r) => r.data ?? []),
    admin
      .from('chat_usage_totals')
      .select('user_id, requests')
      .then((r) => r.data ?? []),
    admin
      .schema('chat')
      .from('usage_events')
      .select('user_id')
      .gte('created_at', startOfUtcDay)
      .then((r) => r.data ?? []),
    admin
      .schema('mindlarp')
      .from('payment_orders')
      .select('user_id, order_id, plan_id, status, amount_rub, test_mode, created_at')
      .order('created_at', { ascending: false })
      .limit(300)
      .then((r) => (r.data ?? []) as PaymentOrderRow[]),
  ]);

  const canonicalByAuth = new Map(links.map((row) => [row.auth_user_id, row.site_user_id]));
  const users = buildManagedUsers(authUsers, {
    settingsByUser: new Map(settings.map((row) => [row.user_id, row])),
    canonicalByAuth,
    billingByCanonical: new Map(
      canonical.map((row) => [row.id, row.billing as BillingRecord | null]),
    ),
    totalsByUser: new Map(totals.map((row) => [row.user_id, Number(row.requests)])),
    todayByUser: countToday(today),
    orderByCanonical: firstOrderPerUser(orders),
  });

  const refundRows = await listOpenRefundRequests().catch(() => []);
  const authByCanonical = new Map([...canonicalByAuth].map(([auth, canon]) => [canon, auth]));
  const emailByAuth = new Map(authUsers.map((entry) => [entry.id, entry.email ?? '']));
  const refunds = refundRows.map((row) => ({
    id: row.id,
    email: emailByAuth.get(authByCanonical.get(row.user_id) ?? '') ?? row.user_id,
    amountRub: Number(row.amount_rub),
    daysUnused: row.days_unused,
    daysTotal: row.days_total,
    reason: row.reason,
    requestedBy: row.requested_by,
    status: row.status as 'pending' | 'approved',
    createdAt: row.created_at,
  }));

  return <AdminClient users={users} currentUserId={user.id} refunds={refunds} />;
}

function countToday(rows: { user_id: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.user_id, (counts.get(row.user_id) ?? 0) + 1);
  }
  return counts;
}

function firstOrderPerUser(orders: PaymentOrderRow[]): Map<string, PaymentOrderRow> {
  const byUser = new Map<string, PaymentOrderRow>();
  for (const order of orders) {
    if (!byUser.has(order.user_id)) byUser.set(order.user_id, order);
  }
  return byUser;
}

interface AdminData {
  settingsByUser: Map<string, { display_name: string; role: string }>;
  canonicalByAuth: Map<string, string>;
  billingByCanonical: Map<string, BillingRecord | null>;
  totalsByUser: Map<string, number>;
  todayByUser: Map<string, number>;
  orderByCanonical: Map<string, PaymentOrderRow>;
}

function buildManagedUsers(
  authUsers: {
    id: string;
    email?: string;
    created_at: string;
    email_confirmed_at?: string;
    banned_until?: string;
    user_metadata: Record<string, unknown>;
  }[],
  data: AdminData,
): ManagedUser[] {
  const now = Date.now();
  return authUsers.map((authUser) => {
    const canonicalId = data.canonicalByAuth.get(authUser.id) ?? null;
    const billing = canonicalId ? (data.billingByCanonical.get(canonicalId) ?? null) : null;
    const periodEnd = billing?.currentPeriodEnd ?? null;
    const active =
      (billing?.status === 'active' || billing?.status === 'trialing') &&
      !!periodEnd &&
      Date.parse(periodEnd) > now;
    const order = canonicalId ? (data.orderByCanonical.get(canonicalId) ?? null) : null;
    const profile = data.settingsByUser.get(authUser.id);
    return {
      id: authUser.id,
      email: authUser.email ?? '',
      name: profile?.display_name || ((authUser.user_metadata?.full_name as string) ?? ''),
      isAdmin: profile?.role === 'admin',
      createdAt: authUser.created_at,
      emailConfirmed: !!authUser.email_confirmed_at,
      banned: !!authUser.banned_until && Date.parse(authUser.banned_until) > now,
      plan: active && billing?.planId ? billing.planId : 'free',
      billingActive: active,
      periodEnd,
      cancelAtPeriodEnd: Boolean(billing?.cancelAtPeriodEnd),
      requestsTotal: data.totalsByUser.get(authUser.id) ?? 0,
      requestsToday: data.todayByUser.get(authUser.id) ?? 0,
      order: order
        ? {
            orderId: order.order_id,
            planId: order.plan_id,
            status: order.status,
            amountRub: order.amount_rub,
            testMode: order.test_mode,
            createdAt: order.created_at,
          }
        : null,
    };
  });
}
