'use client';

import {
  BarChart3,
  FolderKanban,
  CreditCard,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Moon,
  NotebookPen,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Sun,
  Wand2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import { ConversationSidebar } from '@/components/layout/conversation-sidebar';
import { Popover } from '@/components/ui/popover';
import { useMounted, useTheme } from '@/components/theme-provider';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/contact';
import type { Conversation, Project } from '@/lib/types';
import { cn } from '@/lib/utils';

function readStoredSidebar(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem('mindlarp.sidebarCollapsed') === '1';
  } catch {
    return false;
  }
}

const NAV = [
  { href: '/', label: 'Chats', icon: MessageSquare },
  { href: '/overview', label: 'Overview', icon: LayoutDashboard },
  { href: '/projects', label: 'Projects', icon: FolderKanban },
  { href: '/notes', label: 'Notes', icon: NotebookPen },
  { href: '/skills', label: 'Skills', icon: Wand2 },
  { href: '/usage', label: 'Usage', icon: BarChart3 },
  { href: '/billing', label: 'Billing', icon: CreditCard },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell({
  userEmail,
  userName,
  conversations,
  projects,
  isAdmin = false,
  children,
}: {
  userEmail: string;
  userName: string;
  conversations: Conversation[];
  projects: Project[];
  isAdmin?: boolean;
  children: React.ReactNode;
}) {
  const nav = isAdmin ? [...NAV, { href: '/admin', label: 'Admin', icon: ShieldCheck }] : NAV;
  const rawPathname = usePathname();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
  const pathname =
    basePath && (rawPathname === basePath || rawPathname.startsWith(`${basePath}/`))
      ? rawPathname.slice(basePath.length) || '/'
      : rawPathname;
  const { resolved, setTheme } = useTheme();
  const mounted = useMounted();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readStoredSidebar);

  // Mobile browsers can change the visual viewport independently of 100dvh
  // when their browser chrome or virtual keyboard changes. Keep the app shell
  // anchored to the actually visible viewport so the composer stays at the bottom.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const updateViewportHeight = () => {
      document.documentElement.style.setProperty(
        '--app-viewport-height',
        `${Math.round(viewport.height)}px`,
      );
    };

    updateViewportHeight();
    viewport.addEventListener('resize', updateViewportHeight);
    viewport.addEventListener('scroll', updateViewportHeight);
    window.addEventListener('resize', updateViewportHeight);

    return () => {
      viewport.removeEventListener('resize', updateViewportHeight);
      viewport.removeEventListener('scroll', updateViewportHeight);
      window.removeEventListener('resize', updateViewportHeight);
      document.documentElement.style.removeProperty('--app-viewport-height');
    };
  }, []);

  const isChatArea = pathname === '/' || /^\/[0-9a-f-]{36}$/i.test(pathname);

  function setSidebar(next: boolean) {
    setSidebarCollapsed(next);
    try {
      localStorage.setItem('mindlarp.sidebarCollapsed', next ? '1' : '0');
    } catch {
      // Private mode: collapse stays for this session only.
    }
  }

  return (
    <div
      className="flex min-h-0 min-w-0 overflow-hidden"
      style={{ height: 'var(--app-viewport-height, 100dvh)' }}
    >
      {/* Icon rail */}
      <nav className="hidden w-14 shrink-0 flex-col items-center border-r border-line bg-surface py-3 lg:flex">
        <Link
          href="/"
          className="font-display mb-4 flex h-9 w-9 items-center justify-center rounded-lg bg-accent-soft text-xl text-accent"
          aria-label="MindLarp Chat home"
        >
          M
        </Link>
        <div className="flex flex-col gap-1">
          {nav.map((item) => {
            const active =
              item.href === '/'
                ? pathname === '/' || /^\/[0-9a-f-]{36}$/i.test(pathname)
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.label}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-md transition-colors',
                  active
                    ? 'bg-accent-soft text-accent'
                    : 'text-muted hover:bg-raised hover:text-ink',
                )}
              >
                <item.icon size={17} />
              </Link>
            );
          })}
        </div>
        <div className="mt-auto flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}
            title="Toggle theme"
            aria-label="Toggle theme"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
          >
            {mounted && resolved === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <Popover
            side="top"
            align="start"
            trigger={({ toggle }) => (
              <button
                type="button"
                onClick={toggle}
                title={userEmail}
                aria-label="Account menu"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-line bg-raised text-xs font-semibold uppercase text-ink"
              >
                {(userName || userEmail || '?').slice(0, 1)}
              </button>
            )}
          >
            <div className="px-2.5 py-2">
              <p className="truncate text-sm font-medium">{userName || 'Account'}</p>
              <p className="truncate text-xs text-muted">{userEmail}</p>
            </div>
            <div className="my-1 border-t border-line" />
            <Link
              href="/settings"
              className="block rounded-md px-2.5 py-1.5 text-sm hover:bg-surface"
            >
              Settings
            </Link>
            <a
              href="https://mindlarp.com/legal/ru/offer"
              target="_blank"
              rel="noopener noreferrer"
              className="block rounded-md px-2.5 py-1.5 text-sm hover:bg-surface"
            >
              Публичная оферта
            </a>
            <a
              href="https://mindlarp.com/legal/ru/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="block rounded-md px-2.5 py-1.5 text-sm hover:bg-surface"
            >
              Политика конфиденциальности
            </a>
            <a
              href={SUPPORT_MAILTO}
              className="block rounded-md px-2.5 py-1.5 text-sm hover:bg-surface"
            >
              Поддержка · {SUPPORT_EMAIL}
            </a>
            {process.env.NEXT_PUBLIC_MAIN_SITE_URL && (
              <a
                href={process.env.NEXT_PUBLIC_MAIN_SITE_URL}
                className="block rounded-md px-2.5 py-1.5 text-sm hover:bg-surface"
              >
                mindlarp.com ↗
              </a>
            )}
            <form action={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/auth/sign-out`} method="post">
              <button
                type="submit"
                className="w-full cursor-pointer rounded-md px-2.5 py-1.5 text-left text-sm text-danger hover:bg-surface"
              >
                Sign out
              </button>
            </form>
          </Popover>
        </div>
      </nav>

      {/* Conversation sidebar (desktop) — width animates on collapse/expand */}
      {isChatArea && (
        <aside
          className={cn(
            'relative hidden shrink-0 overflow-hidden border-r border-line bg-surface transition-[width] duration-300 ease-in-out motion-reduce:transition-none lg:block',
            mounted && sidebarCollapsed ? 'w-12' : 'w-72',
          )}
        >
          <div
            className={cn(
              'absolute inset-0 w-72 transition-opacity duration-200 motion-reduce:transition-none',
              mounted && sidebarCollapsed ? 'pointer-events-none opacity-0' : 'opacity-100',
            )}
          >
            <ConversationSidebar
              conversations={conversations}
              projects={projects}
              onCollapse={() => setSidebar(true)}
            />
          </div>
          <div
            className={cn(
              'absolute inset-0 flex w-12 flex-col items-center py-3 transition-opacity duration-200 motion-reduce:transition-none',
              mounted && sidebarCollapsed ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
          >
            <button
              type="button"
              onClick={() => setSidebar(false)}
              title="Show chats"
              aria-label="Show chats"
              aria-expanded={mounted && sidebarCollapsed ? false : true}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink"
            >
              <PanelLeftOpen size={17} />
            </button>
          </div>
        </aside>
      )}

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="drawer-in flex h-[100dvh] w-80 max-w-[85vw] flex-col border-r border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-3 py-2">
              <span className="font-display text-lg">MindLarp Chat</span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
                className="cursor-pointer rounded-md p-1.5 text-muted hover:bg-raised"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1">
                <ConversationSidebar
                  conversations={conversations}
                  projects={projects}
                  onNavigate={() => setDrawerOpen(false)}
                />
              </div>
              <div className="max-h-[38dvh] shrink-0 overflow-y-auto border-t border-line p-3">
                {nav
                  .filter((item) => item.href !== '/')
                  .map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setDrawerOpen(false)}
                      className="flex items-center gap-2 rounded-md px-2 py-2 text-sm text-ink hover:bg-raised"
                    >
                      <item.icon size={15} /> {item.label}
                    </Link>
                  ))}
                <div className="my-2 border-t border-line pt-2">
                  <a
                    href="https://mindlarp.com/legal/ru/offer"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block rounded-md px-2 py-2 text-sm text-muted hover:bg-raised hover:text-ink"
                  >
                    Публичная оферта
                  </a>
                  <a
                    href="https://mindlarp.com/legal/ru/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block rounded-md px-2 py-2 text-sm text-muted hover:bg-raised hover:text-ink"
                  >
                    Политика конфиденциальности
                  </a>
                  <a
                    href={SUPPORT_MAILTO}
                    className="block rounded-md px-2 py-2 text-sm text-muted hover:bg-raised hover:text-ink"
                  >
                    Поддержка · {SUPPORT_EMAIL}
                  </a>
                </div>
                <form
                  action={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/auth/sign-out`}
                  method="post"
                >
                  <button
                    type="submit"
                    className="mt-1 w-full cursor-pointer rounded-md px-2 py-2 text-left text-sm text-danger hover:bg-raised"
                  >
                    Sign out
                  </button>
                </form>
              </div>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close menu overlay"
            className="fade-in flex-1 cursor-default bg-black/40"
            onClick={() => setDrawerOpen(false)}
          />
        </div>
      )}

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-line bg-surface px-3 py-2 lg:hidden">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
            className="cursor-pointer rounded-md p-1.5 text-muted hover:bg-raised"
          >
            <Menu size={18} />
          </button>
          <Link href="/" className="font-display text-lg">
            MindLarp Chat
          </Link>
        </header>
        <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
      </div>
    </div>
  );
}
