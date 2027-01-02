'use client';

import {
  CheckSquare,
  MoreHorizontal,
  Plus,
  Pencil,
  Pin,
  PinOff,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMounted } from '@/components/theme-provider';
import { useMemo, useState, useTransition } from 'react';

import { ProjectIcon } from '@/components/project-icon';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { Spinner } from '@/components/ui/misc';
import { Popover } from '@/components/ui/popover';
import {
  createConversation,
  deleteConversation,
  deleteConversations,
  renameConversation,
  toggleConversationPin,
} from '@/lib/actions/conversations';
import { colorClasses } from '@/lib/project-options';
import type { Conversation, Project } from '@/lib/types';
import { cn, dayBucket, formatRelativeTime } from '@/lib/utils';

export type SidebarNavItem = {
  href: string;
  label: string;
  icon: typeof Search;
  active: boolean;
};

export function ConversationSidebar({
  conversations,
  projects,
  nav = [],
  onNavigate,
}: {
  conversations: Conversation[];
  projects: Project[];
  nav?: SidebarNavItem[];
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const rawPathname = usePathname();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
  const pathname =
    basePath && (rawPathname === basePath || rawPathname.startsWith(`${basePath}/`))
      ? rawPathname.slice(basePath.length) || '/'
      : rawPathname;
  const mounted = useMounted();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Conversation | null>(null);
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [error, setError] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [, startTransition] = useTransition();

  const projectById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );

  const groups = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = query
      ? conversations.filter((conversation) => conversation.title.toLowerCase().includes(query))
      : conversations;

    const pinned = filtered.filter((conversation) => conversation.pinned);
    const rest = filtered.filter((conversation) => !conversation.pinned);

    const buckets = new Map<string, Conversation[]>();
    for (const conversation of rest) {
      const bucket = dayBucket(conversation.last_message_at);
      const list = buckets.get(bucket) ?? [];
      list.push(conversation);
      buckets.set(bucket, list);
    }

    const result: { label: string; items: Conversation[] }[] = [];
    if (pinned.length > 0) result.push({ label: 'Pinned', items: pinned });
    for (const label of ['Today', 'Yesterday', 'Previous 7 days', 'Older']) {
      const items = buckets.get(label);
      if (items?.length) result.push({ label, items });
    }
    return result;
  }, [conversations, search]);

  const visibleIds = useMemo(
    () => groups.flatMap((group) => group.items.map((item) => item.id)),
    [groups],
  );
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));

  function toggleSelected(id: string) {
    setSelected((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  }

  function toggleSelectAll() {
    setSelected((current) =>
      allVisibleSelected
        ? current.filter((id) => !visibleIds.includes(id))
        : [...new Set([...current, ...visibleIds])],
    );
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelected([]);
    setConfirmBulk(false);
  }

  async function handleNewChat() {
    setCreating(true);
    setError('');
    const result = await createConversation();
    setCreating(false);
    if (result.ok && result.data) {
      router.push(`/${result.data}`);
      onNavigate?.();
    } else if (!result.ok) {
      setError(result.error);
    }
  }

  async function handleRename() {
    if (!renaming) return;
    const result = await renameConversation(renaming.id, renameValue);
    if (result.ok) {
      setRenaming(null);
      startTransition(() => router.refresh());
    } else {
      setError(result.error);
    }
  }

  async function handleDelete() {
    if (!deleting) return;
    const result = await deleteConversation(deleting.id);
    if (result.ok) {
      const wasActive = pathname === `/${deleting.id}`;
      setDeleting(null);
      startTransition(() => router.refresh());
      if (wasActive) router.push('/');
    } else {
      setError(result.error);
    }
  }

  async function handleBulkDelete() {
    if (selected.length === 0) return;
    setBulkDeleting(true);
    setError('');
    const result = await deleteConversations(selected);
    setBulkDeleting(false);
    if (result.ok) {
      const activeId = /^\/[0-9a-f-]{36}$/i.test(pathname) ? pathname.slice(1) : '';
      const activeDeleted = selected.includes(activeId);
      exitSelectMode();
      startTransition(() => router.refresh());
      if (activeDeleted) router.push('/');
    } else {
      setConfirmBulk(false);
      setError(result.error);
    }
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="flex flex-col gap-2 px-3 pb-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleNewChat}
            disabled={creating || selectMode}
            className="flex w-full cursor-pointer items-center justify-center gap-2 bg-action px-2.5 py-2 text-sm font-medium text-white transition-colors hover:bg-[#10569f] disabled:opacity-50"
          >
            {creating ? (
              <Spinner className="border-ink/30 border-t-ink" />
            ) : (
              <Plus size={18} className="shrink-0" />
            )}
            New chat
          </button>
        </div>
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <Search size={15.4} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search chats"
              aria-label="Search chats"
              className="h-9 rounded-none border-line bg-paper pl-9 pr-8 text-sm focus:border-line"
            />
            {!search && (
              <kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 text-[.65rem] text-muted lg:block">
                {mounted && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}
              </kbd>
            )}
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer rounded-full p-0.5 text-muted hover:text-ink"
              >
                <X size={14.3} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
            title={selectMode ? 'Exit selection' : 'Select chats to delete'}
            aria-label={selectMode ? 'Exit selection' : 'Select chats to delete'}
            aria-pressed={selectMode}
            className={cn(
              'flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors',
              selectMode ? 'bg-well text-ink' : 'text-muted hover:bg-well hover:text-ink',
            )}
          >
            <CheckSquare size={17.6} />
          </button>
        </div>
        {selectMode && (
          <div className="flex items-center justify-between px-2 pt-1 text-xs">
            <span className="text-muted">{selected.length} selected</span>
            <button
              type="button"
              onClick={toggleSelectAll}
              className="cursor-pointer font-medium text-ink hover:underline"
            >
              {allVisibleSelected ? 'Clear selection' : 'Select all'}
            </button>
          </div>
        )}
        {error && <p className="px-2 text-xs text-danger">{error}</p>}
      </div>

      {nav.length > 0 && (
        <nav className="workspace-links" aria-label="Workspace">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={item.active ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition-colors',
                item.active
                  ? 'bg-well font-medium text-ink'
                  : 'text-ink/85 hover:bg-well/70 hover:text-ink',
              )}
            >
              <item.icon
                size={17.6}
                className={cn('shrink-0', item.active ? 'text-accent' : 'text-muted')}
              />
              {item.label}
            </Link>
          ))}
        </nav>
      )}

      <div className="min-h-24 flex-1 overflow-y-auto px-2.5 pb-2">
        {groups.length === 0 && (
          <p className="px-2 py-6 text-center text-xs text-muted">
            {search ? 'Nothing found.' : 'No chats yet. Start a new one.'}
          </p>
        )}
        {groups.map((group) => (
          <section key={group.label} className="mb-1">
            <h3 className="label px-2.5 pt-3 pb-1">{group.label}</h3>
            <ul className="flex flex-col gap-0.5">
              {group.items.map((conversation) => {
                const active = pathname === `/${conversation.id}`;
                const isSelected = selected.includes(conversation.id);
                const project = conversation.project_id
                  ? projectById.get(conversation.project_id)
                  : undefined;
                return (
                  <li
                    key={conversation.id}
                    className="group relative focus-within:z-30 hover:z-30 has-[[aria-expanded=true]]:z-30"
                  >
                    {selectMode ? (
                      <label
                        className={cn(
                          'flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-sm transition-colors',
                          isSelected ? 'bg-well text-ink' : 'text-ink hover:bg-well/70',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelected(conversation.id)}
                          aria-label={`Select ${conversation.title}`}
                          className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-(--accent)"
                        />
                        {project && (
                          <span
                            className={cn('shrink-0', colorClasses(project.color).text)}
                            title={project.name}
                          >
                            <ProjectIcon icon={project.icon} size={14.3} />
                          </span>
                        )}
                        <span className="truncate">{conversation.title}</span>
                      </label>
                    ) : (
                      <>
                        <Link
                          aria-current={active ? 'page' : undefined}
                          href={`/${conversation.id}`}
                          onClick={onNavigate}
                          className={cn(
                            'flex items-center gap-2 rounded-xl px-2.5 py-2 pr-8 text-sm transition-colors',
                            active
                              ? 'bg-accent-soft font-medium text-accent shadow-[inset_2px_0_var(--accent)]'
                              : 'text-ink/90 hover:bg-well/70 hover:text-ink',
                          )}
                        >
                          {project && (
                            <span
                              className={cn('shrink-0', colorClasses(project.color).text)}
                              title={project.name}
                            >
                              <ProjectIcon icon={project.icon} size={14.3} />
                            </span>
                          )}
                          <span className="truncate">{conversation.title}</span>
                          <span className="ml-auto hidden shrink-0 text-[0.6875rem] text-muted lg:group-hover:inline">
                            {formatRelativeTime(conversation.last_message_at)}
                          </span>
                        </Link>
                        <div className="absolute top-1/2 right-1 -translate-y-1/2 opacity-100 transition-opacity focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 lg:opacity-0 lg:group-hover:opacity-100">
                          <Popover
                            side="bottom"
                            align="end"
                            solid
                            panelClassName="w-40"
                            trigger={({ open, toggle }) => (
                              <button
                                type="button"
                                onClick={toggle}
                                aria-label={`Actions for ${conversation.title}`}
                                aria-expanded={open}
                                className={cn(
                                  'cursor-pointer rounded-lg p-1.5 text-muted hover:bg-well hover:text-ink',
                                  open && 'bg-well text-ink',
                                )}
                              >
                                <MoreHorizontal size={15.4} />
                              </button>
                            )}
                          >
                            {(close) => (
                              <>
                                <button
                                  type="button"
                                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[0.8125rem] hover:bg-well"
                                  onClick={async () => {
                                    close();
                                    await toggleConversationPin(
                                      conversation.id,
                                      !conversation.pinned,
                                    );
                                    startTransition(() => router.refresh());
                                  }}
                                >
                                  {conversation.pinned ? (
                                    <PinOff size={15.4} className="shrink-0 text-muted" />
                                  ) : (
                                    <Pin size={15.4} className="shrink-0 text-muted" />
                                  )}
                                  <span>{conversation.pinned ? 'Unpin' : 'Pin'}</span>
                                </button>
                                <button
                                  type="button"
                                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[0.8125rem] hover:bg-well"
                                  onClick={() => {
                                    close();
                                    setRenameValue(conversation.title);
                                    setRenaming(conversation);
                                  }}
                                >
                                  <Pencil size={15.4} className="shrink-0 text-muted" />
                                  <span>Rename</span>
                                </button>
                                <div className="my-1 border-t border-line/70" />
                                <button
                                  type="button"
                                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[0.8125rem] font-medium text-danger hover:bg-danger/10"
                                  onClick={() => {
                                    close();
                                    setDeleting(conversation);
                                  }}
                                >
                                  <Trash2 size={15.4} className="shrink-0" />
                                  <span>Delete</span>
                                </button>
                              </>
                            )}
                          </Popover>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {selectMode && (
        <div className="flex items-center gap-2 border-t border-line/60 p-2">
          <Button
            variant="danger"
            className="flex-1"
            disabled={selected.length === 0 || bulkDeleting}
            onClick={() => setConfirmBulk(true)}
          >
            {bulkDeleting ? (
              <Spinner className="border-paper/40 border-t-paper" />
            ) : (
              <Trash2 size={15.4} />
            )}
            Delete {selected.length > 0 ? selected.length : ''}
          </Button>
          <Button variant="ghost" onClick={exitSelectMode} aria-label="Cancel selection">
            <X size={15.4} /> Done
          </Button>
        </div>
      )}

      <Dialog open={!!renaming} onClose={() => setRenaming(null)} title="Rename chat">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleRename();
          }}
          className="flex flex-col gap-3"
        >
          <Input
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            autoFocus
            maxLength={120}
            aria-label="Chat title"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRenaming(null)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit">
              Save
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={!!deleting} onClose={() => setDeleting(null)} title="Delete chat?">
        <p className="text-sm text-muted">
          “{deleting?.title}” and all of its messages will be permanently removed.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleting(null)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void handleDelete()}>
            Delete
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={confirmBulk}
        onClose={() => setConfirmBulk(false)}
        title={`Delete ${selected.length} ${selected.length === 1 ? 'chat' : 'chats'}?`}
      >
        <p className="text-sm text-muted">
          The selected chats and all of their messages will be permanently removed. This cannot be
          undone.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmBulk(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void handleBulkDelete()} disabled={bulkDeleting}>
            {bulkDeleting && <Spinner className="border-paper/40 border-t-paper" />}
            Delete selected
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
