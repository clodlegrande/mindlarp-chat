'use client';

import {
  KeyRound,
  Lock,
  LockOpen,
  Mail,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import {
  cancelUserSubscriptionAdmin,
  deleteUserAccountAdmin,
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

function SubscriptionDialog({ user, onClose }: { user: ManagedUser | null; onClose: () => void }) {
  const router = useRouter();
  const [plan, setPlan] = useState<ManagedPlan>('free');
  const [active, setActive] = useState(true);
  const [periodEnd, setPeriodEnd] = useState('');
  const [pending, setPending] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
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
            <option value="free">Free — unlimited regular, 50 coding / week</option>
            <option value="pro">Pro — 500 / day</option>
            <option value="plus">Plus — 2500 / day</option>
            <option value="studio">Studio — 10000 / day</option>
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
          <Button variant="danger" disabled={cancelPending} onClick={() => void cancelNow()}>
            {cancelPending && <Spinner />} Cancel subscription now
          </Button>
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
          Applied immediately, no confirmation email. The user signs in with the new address; their
          plan and chats stay attached.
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
            placeholder="At least 6 characters"
            minLength={6}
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
          <Button onClick={() => void submit()} disabled={pending || password.length < 6}>
            {pending && <Spinner />} Reset password
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function AdminClient({
  users,
  currentUserId,
}: {
  users: ManagedUser[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [subscriptionTarget, setSubscriptionTarget] = useState<ManagedUser | null>(null);
  const [resetting, setResetting] = useState<ManagedUser | null>(null);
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
      <div className="mx-auto w-full max-w-5xl px-4 py-8 md:px-8">
        <p className="label mb-2">Service account</p>
        <h1 className="font-display mb-2 text-4xl">Users & subscriptions</h1>
        <p className="mb-6 max-w-xl text-sm text-muted">
          Manage chat accounts, plans and access without opening Supabase. Changes apply
          immediately; the canonical MindLarp billing record is the source of truth.
        </p>

        {error && <p className="mb-4 text-xs text-danger">{error}</p>}

        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by email or name…"
          aria-label="Search users"
          className="mb-4 max-w-sm"
        />

        <div className="overflow-x-auto rounded-lg border border-line bg-raised">
          <table className="w-full min-w-[760px] text-sm">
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
                          <SlidersHorizontal size={15} />
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                          title={isSelf ? 'Use Settings for your own email' : 'Change email'}
                          aria-label={`Change email of ${user.email}`}
                          disabled={isSelf}
                          onClick={() => setEmailTarget(user)}
                        >
                          <Mail size={15} />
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
                          {user.isAdmin ? <ShieldOff size={15} /> : <ShieldCheck size={15} />}
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                          title={isSelf ? 'Use Settings for your own password' : 'Reset password'}
                          aria-label={`Reset password of ${user.email}`}
                          disabled={isSelf}
                          onClick={() => setResetting(user)}
                        >
                          <KeyRound size={15} />
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                          title={isSelf ? 'You cannot ban yourself' : user.banned ? 'Unban' : 'Ban'}
                          aria-label={`${user.banned ? 'Unban' : 'Ban'} ${user.email}`}
                          disabled={isSelf || busyId === user.id}
                          onClick={() => void toggleBan(user)}
                        >
                          {user.banned ? <LockOpen size={15} /> : <Lock size={15} />}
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
                          <Trash2 size={15} />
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

      <SubscriptionDialog user={subscriptionTarget} onClose={() => setSubscriptionTarget(null)} />
      <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />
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
