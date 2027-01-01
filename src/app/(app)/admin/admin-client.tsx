'use client';

import {
  KeyRound,
  Lock,
  LockOpen,
  Mail,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import {
  approveRefundRequest,
  cancelUserSubscriptionAdmin,
  deleteUserAccountAdmin,
  refundCancelUser,
  rejectRefundRequest,
  resetUserMfa,
  resetUserPassword,
  setUserBanned,
  setUserEmailAdmin,
  setUserRoleAdmin,
  setUserSubscription,
  type ManagedPlan,
} from '@/lib/actions/admin';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { Badge, Spinner } from '@/components/ui/misc';
import { MIN_PASSWORD_LENGTH, validatePassword } from '@/lib/password-policy';
import { formatDate, formatNumber } from '@/lib/utils';

export interface ManagedUser {
  id: string;
  email: string;
  name: string;
  isAdmin: boolean;
  createdAt: string;
  emailConfirmed: boolean;
  banned: boolean;
  plan: string;
  billingActive: boolean;
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  requestsTotal: number;
  requestsToday: number;
  order: {
    orderId: string;
    planId: string;
    status: string;
    amountRub: number;
    testMode: boolean;
    createdAt: string;
  } | null;
}

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  pro: 'Pro',
  plus: 'Plus',
  studio: 'Studio',
};

export interface AdminRefund {
  id: string;
  email: string;
  amountRub: number;
  daysUnused: number;
  daysTotal: number;
  reason: string;
  requestedBy: 'user' | 'admin';
  status: 'pending' | 'approved';
  createdAt: string;
}

export interface AdminAuditRow {
  id: number | string;
  actor_email: string;
  action: string;
  target_user_id: string | null;
  created_at: string;
}

function SubscriptionDialog({ user, onClose }: { user: ManagedUser | null; onClose: () => void }) {
  const router = useRouter();
  const [plan, setPlan] = useState<ManagedPlan>('free');
  const [active, setActive] = useState(true);
  const [periodEnd, setPeriodEnd] = useState('');
  const [pending, setPending] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [refundPending, setRefundPending] = useState(false);
  const [error, setError] = useState('');

  // Reset the form whenever a different user is opened.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (user && user.id !== loadedFor) {
    setLoadedFor(user.id);
    setPlan((user.plan as ManagedPlan) ?? 'free');
    setActive(user.billingActive || user.plan === 'free');
    setPeriodEnd(user.periodEnd ? user.periodEnd.slice(0, 10) : '');
    setError('');
  }

  async function submit() {
    if (!user) return;
    setPending(true);
    setError('');
    const result = await setUserSubscription(user.id, { plan, active, periodEnd });
    setPending(false);
    if (result.ok) {
      onClose();
      router.refresh();
    } else {
      setError(result.error);
    }
  }

  async function cancelNow() {
    if (!user) return;
    setCancelPending(true);
    setError('');
    const result = await cancelUserSubscriptionAdmin(user.id);
    setCancelPending(false);
    if (result.ok) {
      onClose();
      router.refresh();
    } else {
      setError(result.error);
    }
  }

  async function refundNow() {
    if (!user) return;
    setRefundPending(true);
    setError('');
    const result = await refundCancelUser(user.id);
    setRefundPending(false);
    if (result.ok) {
      onClose();
      router.refresh();
    } else {
      setError(result.error);
    }
  }

  return (
    <Dialog open={user !== null} onClose={onClose} title={`Subscription — ${user?.email ?? ''}`}>
      <div className="flex flex-col gap-4">
        {error && <p className="text-xs text-danger">{error}</p>}
        <Field label="Plan" htmlFor="sub-plan">
          <Select
            id="sub-plan"
            value={plan}
            onChange={(event) => setPlan(event.target.value as ManagedPlan)}
          >
            <option value="free">Free — 20 requests / week (5 coding/agent)</option>
            <option value="pro">Pro — 250 / week</option>
            <option value="plus">Plus — 1,000 / week</option>
            <option value="studio">Studio — 2,500 / week</option>
          </Select>
        </Field>
        {plan !== 'free' && (
          <>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={active}
                onChange={(event) => setActive(event.target.checked)}
                className="accent-(--accent)"
              />
              Active (inactive keeps the plan record but enforces Free limits)
            </label>
            <Field label="Paid through" htmlFor="sub-period">
              <Input
                id="sub-period"
                type="date"
                value={periodEnd}
                onChange={(event) => setPeriodEnd(event.target.value)}
              />
            </Field>
          </>
        )}
        {user?.order && (
          <p className="text-xs text-muted">
            Latest order: <span className="font-mono">{user.order.orderId}</span> ·{' '}
            {PLAN_LABELS[user.order.planId] ?? user.order.planId} · {user.order.status}
            {user.order.testMode ? ' · sandbox' : ''} · {user.order.amountRub} ₽
          </p>
        )}
        {user?.plan !== 'free' && (
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={cancelPending} onClick={() => void cancelNow()}>
              {cancelPending && <Spinner />} Cancel subscription now
            </Button>
            {user?.order?.status === 'paid' && !user?.order?.testMode && (
              <Button variant="ghost" disabled={refundPending} onClick={() => void refundNow()}>
                {refundPending && <Spinner />} Cancel with pro-rata refund
              </Button>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={pending}>
            {pending && <Spinner />} Save subscription
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function EmailDialog({ user, onClose }: { user: ManagedUser | null; onClose: () => void }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (user && user.id !== loadedFor) {
    setLoadedFor(user.id);
    setEmail(user.email);
    setError('');
  }

  async function submit() {
    if (!user) return;
    setPending(true);
    setError('');
    const result = await setUserEmailAdmin(user.id, email);
    setPending(false);
    if (result.ok) {
      onClose();
      router.refresh();
    } else {
      setError(result.error);
    }
  }

  return (
    <Dialog open={user !== null} onClose={onClose} title={`Change email — ${user?.email ?? ''}`}>
      <div className="flex flex-col gap-4">
        {error && <p className="text-xs text-danger">{error}</p>}
        <Field label="New email" htmlFor="admin-email">
          <Input
            id="admin-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoFocus
          />
        </Field>
        <p className="text-xs text-muted">
          The new address must confirm the change via the emailed link. The current address stays
          active until confirmation; the user&apos;s plan and chats stay attached.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={pending || !email.trim()}>
            {pending && <Spinner />} Change email
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: ManagedUser | null; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!user) return;
    const passwordError = validatePassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    setPending(true);
    setError('');
    const result = await resetUserPassword(user.id, password);
    setPending(false);
    if (result.ok) {
      setPassword('');
      onClose();
    } else {
      setError(result.error);
    }
  }

  return (
    <Dialog open={user !== null} onClose={onClose} title={`Reset password — ${user?.email ?? ''}`}>
      <div className="flex flex-col gap-4">
        {error && <p className="text-xs text-danger">{error}</p>}
        <Field label="New password" htmlFor="reset-password">
          <Input
            id="reset-password"
            type="text"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={`At least ${MIN_PASSWORD_LENGTH} characters, with letters, numbers and a symbol`}
            minLength={MIN_PASSWORD_LENGTH}
            autoFocus
          />
        </Field>
        <p className="text-xs text-muted">
          No email is sent. Share the new password with the user over a secure channel.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={pending || password.length < MIN_PASSWORD_LENGTH}
          >
            {pending && <Spinner />} Reset password
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function ResetMfaDialog({ user, onClose }: { user: ManagedUser | null; onClose: () => void }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!user) return;
    setPending(true);
    setError('');
    const result = await resetUserMfa(user.id);
    setPending(false);
    if (result.ok) {
      onClose();
      router.refresh();
    } else {
      setError(result.error);
    }
  }

  return (
    <Dialog
      open={user !== null}
      onClose={onClose}
      title={`Reset authenticator — ${user?.email ?? ''}`}
    >
      <div className="flex flex-col gap-4">
        {error && <p className="text-xs text-danger">{error}</p>}
        <p className="text-sm text-muted">
          Removes all authenticator apps configured for this account and signs it out of every
          active session. On the next sign-in the user must set up a new authenticator app. Use this
          if the device was lost, replaced or wiped.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void submit()} disabled={pending}>
            {pending && <Spinner />} Reset authenticator
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function AdminClient({
  users,
  currentUserId,
  refunds,
  audit,
  freshAuth,
}: {
  users: ManagedUser[];
  currentUserId: string;
  refunds: AdminRefund[];
  audit: AdminAuditRow[];
  freshAuth: boolean;
}) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [subscriptionTarget, setSubscriptionTarget] = useState<ManagedUser | null>(null);
  const [resetting, setResetting] = useState<ManagedUser | null>(null);
  const [mfaTarget, setMfaTarget] = useState<ManagedUser | null>(null);
  const [emailTarget, setEmailTarget] = useState<ManagedUser | null>(null);
  const [deleting, setDeleting] = useState<ManagedUser | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const query = search.trim().toLowerCase();
  const visible = users.filter(
    (user) =>
      !query || user.email.toLowerCase().includes(query) || user.name.toLowerCase().includes(query),
  );

  async function toggleBan(user: ManagedUser) {
    setBusyId(user.id);
    setError('');
    const result = await setUserBanned(user.id, !user.banned);
    setBusyId(null);
    if (result.ok) router.refresh();
    else setError(result.error);
  }

  async function toggleRole(user: ManagedUser) {
    setBusyId(user.id);
    setError('');
    const result = await setUserRoleAdmin(user.id, user.isAdmin ? 'user' : 'admin');
    setBusyId(null);
    if (result.ok) router.refresh();
    else setError(result.error);
  }

  async function resolveRefund(id: string, approve: boolean) {
    setBusyId(id);
    setError('');
    const result = approve ? await approveRefundRequest(id) : await rejectRefundRequest(id);
    setBusyId(null);
    if (result.ok) router.refresh();
    else setError(result.error);
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusyId(deleting.id);
    setError('');
    const result = await deleteUserAccountAdmin(deleting.id);
    setBusyId(null);
    if (result.ok) {
      setDeleting(null);
      setDeleteConfirm('');
      router.refresh();
    } else {
      setError(result.error);
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-10 md:px-6">
        <p className="label mb-2">Service account</p>
        <h1 className="mb-2 text-3xl font-semibold tracking-tight">Users & subscriptions</h1>
        <p className="mb-6 max-w-xl text-base text-muted">
          Manage chat accounts, plans and access without opening Supabase. Changes apply
          immediately; the canonical MindLarp billing record is the source of truth.
        </p>

        {error && <p className="mb-4 text-xs text-danger">{error}</p>}
        {!freshAuth && (
          <p className="mb-4 rounded-md border border-danger/30 px-3 py-2 text-xs text-danger">
            Admin actions are locked because your sign-in is older than 12 hours. Sign out and sign
            back in (with 2FA) to continue.
          </p>
        )}

        {refunds.length > 0 && (
          <section className="mb-6 rounded-2xl border border-line bg-raised p-6">
            <h2 className="mb-1 text-sm font-semibold">Refund requests</h2>
            <p className="mb-4 text-xs text-muted">
              Pro-rata for unused full days. Approving cancels the plan immediately; send the money
              in the RollyPay dashboard — the refunded webhook marks the request completed.
            </p>
            <ul className="flex flex-col gap-3">
              {refunds.map((refund) => (
                <li
                  key={refund.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line px-3 py-2.5"
                >
                  <div className="min-w-0 text-sm">
                    <span className="font-medium">{refund.email}</span>
                    <span className="ml-2 tabular-nums">
                      {refund.amountRub.toLocaleString('en-US')} ₽
                    </span>
                    <span className="ml-2 text-xs text-muted">
                      {refund.daysUnused}/{refund.daysTotal} days · {refund.requestedBy}
                      {refund.status === 'approved' && ' · approved — send in RollyPay'}
                    </span>
                    {refund.reason && (
                      <span className="block truncate text-xs text-muted">{refund.reason}</span>
                    )}
                  </div>
                  {refund.status === 'pending' && (
                    <span className="flex gap-2">
                      <Button
                        variant="ghost"
                        disabled={busyId === refund.id}
                        onClick={() => void resolveRefund(refund.id, false)}
                      >
                        Reject
                      </Button>
                      <Button
                        disabled={busyId === refund.id}
                        onClick={() => void resolveRefund(refund.id, true)}
                      >
                        {busyId === refund.id && <Spinner />} Approve
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by email or name…"
          aria-label="Search users"
          className="mb-4 max-w-sm"
        />

        <div className="overflow-x-auto rounded-2xl border border-line bg-raised">
          <table className="w-full min-w-[47.5rem] text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th className="px-4 py-2.5 font-medium">User</th>
                <th className="px-4 py-2.5 font-medium">Plan</th>
                <th className="px-4 py-2.5 text-right font-medium">Requests</th>
                <th className="px-4 py-2.5 font-medium">Joined</th>
                <th className="w-52 px-4 py-2.5 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((user) => {
                const isSelf = user.id === currentUserId;
                return (
                  <tr key={user.id} className="border-b border-line last:border-0 hover:bg-surface">
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-2">
                        <span className="font-medium">{user.name || '—'}</span>
                        {user.isAdmin && <Badge tone="accent">admin</Badge>}
                        {user.banned && <Badge tone="danger">banned</Badge>}
                        {!user.emailConfirmed && <Badge tone="neutral">unverified</Badge>}
                      </span>
                      <span className="block text-xs text-muted">{user.email}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-medium">{PLAN_LABELS[user.plan] ?? user.plan}</span>
                      {user.plan !== 'free' && user.periodEnd && (
                        <span className="block text-xs text-muted">
                          through {formatDate(user.periodEnd)}
                          {!user.billingActive && ' · inactive'}
                          {user.cancelAtPeriodEnd && ' · cancels'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {formatNumber(user.requestsToday)} today
                      <span className="block text-xs text-muted">
                        {formatNumber(user.requestsTotal)} total
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-muted">{formatDate(user.createdAt)}</td>
                    <td className="px-4 py-2.5">
                      <span className="flex justify-end gap-1">
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink"
                          title="Manage subscription"
                          aria-label={`Manage subscription of ${user.email}`}
                          onClick={() => setSubscriptionTarget(user)}
                        >
                          <SlidersHorizontal size={16.5} />
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                          title={isSelf ? 'Use Settings for your own email' : 'Change email'}
                          aria-label={`Change email of ${user.email}`}
                          disabled={isSelf}
                          onClick={() => setEmailTarget(user)}
                        >
                          <Mail size={16.5} />
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                          title={
                            isSelf
                              ? 'You cannot change your own role'
                              : user.isAdmin
                                ? 'Remove admin role'
                                : 'Make admin'
                          }
                          aria-label={`${user.isAdmin ? 'Remove admin role from' : 'Make admin'} ${user.email}`}
                          disabled={isSelf || busyId === user.id}
                          onClick={() => void toggleRole(user)}
                        >
                          {user.isAdmin ? <ShieldOff size={16.5} /> : <ShieldCheck size={16.5} />}
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                          title={isSelf ? 'Use Settings for your own password' : 'Reset password'}
                          aria-label={`Reset password of ${user.email}`}
                          disabled={isSelf}
                          onClick={() => setResetting(user)}
                        >
                          <KeyRound size={16.5} />
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink"
                          title="Reset authenticator app"
                          aria-label={`Reset authenticator app of ${user.email}`}
                          onClick={() => setMfaTarget(user)}
                        >
                          <Smartphone size={16.5} />
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                          title={isSelf ? 'You cannot ban yourself' : user.banned ? 'Unban' : 'Ban'}
                          aria-label={`${user.banned ? 'Unban' : 'Ban'} ${user.email}`}
                          disabled={isSelf || busyId === user.id}
                          onClick={() => void toggleBan(user)}
                        >
                          {user.banned ? <LockOpen size={16.5} /> : <Lock size={16.5} />}
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-danger/10 hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
                          title={isSelf ? 'You cannot delete yourself here' : 'Delete account'}
                          aria-label={`Delete account of ${user.email}`}
                          disabled={isSelf}
                          onClick={() => {
                            setDeleting(user);
                            setDeleteConfirm('');
                          }}
                        >
                          <Trash2 size={16.5} />
                        </button>
                      </span>
                    </td>
                  </tr>
                );
              })}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-sm text-muted">
                    No users match the search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {audit.length > 0 && (
        <section className="mt-8 rounded-2xl border border-line bg-raised p-6">
          <h2 className="mb-1 text-sm font-semibold">Recent admin actions</h2>
          <p className="mb-3 text-xs text-muted">Append-only audit trail of privileged changes.</p>
          <ul className="flex flex-col gap-2">
            {audit.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                <span className="font-mono text-muted">{formatDate(entry.created_at)}</span>
                <span className="font-medium">{entry.action}</span>
                <span className="text-muted">by {entry.actor_email || 'unknown'}</span>
                {entry.target_user_id && (
                  <span className="font-mono text-muted">→ {entry.target_user_id}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <SubscriptionDialog user={subscriptionTarget} onClose={() => setSubscriptionTarget(null)} />
      <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />
      <ResetMfaDialog user={mfaTarget} onClose={() => setMfaTarget(null)} />
      <EmailDialog user={emailTarget} onClose={() => setEmailTarget(null)} />
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete account — ${deleting?.email ?? ''}`}
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            Permanently deletes the account, all chats, projects, files and artifacts. The canonical
            MindLarp billing record is kept. This cannot be undone. Type{' '}
            <span className="font-mono font-semibold">DELETE</span> to confirm.
          </p>
          <Input
            value={deleteConfirm}
            onChange={(event) => setDeleteConfirm(event.target.value)}
            aria-label="Deletion confirmation"
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={deleteConfirm !== 'DELETE' || busyId === deleting?.id}
              onClick={() => void confirmDelete()}
            >
              {busyId === deleting?.id && <Spinner />} Delete account
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
