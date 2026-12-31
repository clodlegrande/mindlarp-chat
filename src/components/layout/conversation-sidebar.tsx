'use client';

import {
  CheckSquare,
  MoreHorizontal,
  PanelLeftClose,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { ProjectIcon } from '@/components/project-icon';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { Popover } from '@/components/ui/popover';
import { Spinner } from '@/components/ui/misc';
import {
  createConversation,
  deleteConversation,
  deleteConversations,
  renameConversation,
  toggleConversationPin,
} from '@/lib/actions/conversations';
import { colorClasses } from '@/lib/project-options';
import type { Conversation, Project } from '@/lib/types';
import { cn, dayBucket } from '@/lib/utils';

export function ConversationSidebar({
  conversations,
  projects,
  onNavigate,
  onCollapse,
}: {
  conversations: Conversation[];
  projects: Project[];
  onNavigate?: () => void;
  onCollapse?: () => void;
}) {
  const router = useRouter();
  const rawPathname = usePathname();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
  const pathname =
    basePath && (rawPathname === basePath || rawPathname.startsWith(`${basePath}/`))
      ? rawPathname.slice(basePath.length) || '/'
      : rawPathname;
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
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-2 border-b border-line p-3">
        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            onClick={handleNewChat}
            disabled={creating || selectMode}
            className="flex-1"
          >
            {creating ? <Spinner className="border-paper/40 border-t-paper" /> : <Plus size={15} />}
            New chat
          </Button>
          <button
            type="button"
            onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
            title={selectMode ? 'Exit selection' : 'Select chats to delete'}
            aria-label={selectMode ? 'Exit selection' : 'Select chats to delete'}
            aria-pressed={selectMode}
            className={cn(
              'flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-colors',
              selectMode
                ? 'border-accent/30 bg-accent-soft text-accent'
                : 'border-transparent text-muted hover:bg-raised hover:text-ink',
            )}
          >
            <CheckSquare size={16} />
          </button>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="Hide chats"
              aria-label="Hide chats"
              aria-expanded
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent text-muted transition-colors hover:bg-raised hover:text-ink"
            >
              <PanelLeftClose size={16} />
            </button>
          )}
        </div>
        <div className="relative">
          <Search size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-muted" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
            className="h-8 pl-8 text-[0.8125rem]"
          />
        </div>
        {selectMode && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted">{selected.length} selected</span>
            <button
              type="button"
              onClick={toggleSelectAll}
              className="cursor-pointer font-medium text-accent hover:underline"
            >
              {allVisibleSelected ? 'Clear selection' : 'Select all'}
            </button>
          </div>
        )}
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {groups.length === 0 && (
          <p className="px-2 py-6 text-center text-xs text-muted">
            {search ? 'Nothing found.' : 'No chats yet. Start a new one.'}
          </p>
        )}
        {groups.map((group) => (
          <section key={group.label} className="mb-3">
            <h3 className="label px-2 py-1.5">{group.label}</h3>
            <ul>
              {group.items.map((conversation) => {
                const active = pathname === `/${conversation.id}`;
                const isSelected = selected.includes(conversation.id);
                const project = conversation.project_id
                  ? projectById.get(conversation.project_id)
                  : undefined;
                return (
                  <li key={conversation.id} className="group relative focus-within:z-30 hover:z-30">
                    {selectMode ? (
                      <label
                        className={cn(
                          'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[0.8125rem] transition-colors',
                          isSelected
                            ? 'bg-raised text-ink'
                            : 'text-muted hover:bg-raised hover:text-ink',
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
                            <ProjectIcon icon={project.icon} size={13} />
                          </span>
                        )}
                        <span className="truncate">{conversation.title}</span>
                      </label>
                    ) : (
                      <>
                        <Link
                          href={`/${conversation.id}`}
                          onClick={onNavigate}
                          className={cn(
                            'flex items-center gap-2 rounded-md px-2 py-1.5 pr-8 text-[0.8125rem] transition-colors',
                            active
                              ? 'bg-raised text-ink'
                              : 'text-muted hover:bg-raised hover:text-ink',
                          )}
                        >
                          {project && (
                            <span
                              className={cn('shrink-0', colorClasses(project.color).text)}
                              title={project.name}
                            >
                              <ProjectIcon icon={project.icon} size={13} />
                            </span>
                          )}
                          <span className="truncate">{conversation.title}</span>
                        </Link>
                        <div className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <Popover
                            side="bottom"
                            align="end"
                            panelClassName="w-44"
                            trigger={({ toggle }) => (
                              <button
                                type="button"
                                onClick={toggle}
                                aria-label={`Actions for ${conversation.title}`}
                                className="cursor-pointer rounded-md p-1 text-muted hover:bg-surface hover:text-ink"
                              >
                                <MoreHorizontal size={14} />
                              </button>
                            )}
                          >
                            {(close) => (
                              <>
                                <button
                                  type="button"
                                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[0.8125rem] hover:bg-surface"
                                  onClick={async () => {
                                    close();
                                    await toggleConversationPin(
                                      conversation.id,
                                      !conversation.pinned,
                                    );
                                    startTransition(() => router.refresh());
                                  }}
                                >
                                  {conversation.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                                  {conversation.pinned ? 'Unpin' : 'Pin'}
                                </button>
                                <button
                                  type="button"
                                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[0.8125rem] hover:bg-surface"
                                  onClick={() => {
                                    close();
                                    setRenameValue(conversation.title);
                                    setRenaming(conversation);
                                  }}
                                >
                                  <MoreHorizontal size={13} /> Rename
                                </button>
                                <button
                                  type="button"
                                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[0.8125rem] text-danger hover:bg-surface"
                                  onClick={() => {
                                    close();
                                    setDeleting(conversation);
                                  }}
                                >
                                  <Trash2 size={13} /> Delete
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
        <div className="flex items-center gap-2 border-t border-line p-3">
          <Button
            variant="danger"
            className="flex-1"
            disabled={selected.length === 0 || bulkDeleting}
            onClick={() => setConfirmBulk(true)}
          >
            {bulkDeleting ? (
              <Spinner className="border-paper/40 border-t-paper" />
            ) : (
              <Trash2 size={14} />
            )}
            Delete {selected.length > 0 ? selected.length : ''}
          </Button>
          <Button variant="ghost" onClick={exitSelectMode} aria-label="Cancel selection">
            <X size={14} /> Done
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
