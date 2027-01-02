'use client';

import { Wordmark } from '@/components/wordmark';

import {
  ArrowUpRight,
  BarChart3,
  ChevronsUpDown,
  CreditCard,
  FileText,
  FolderKanban,
  Globe,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Moon,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Shield,
  ShieldCheck,
  Sparkles,
  SquarePen,
  Sun,
  Wand2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';

import { QuotaMeters } from '@/components/billing/quota-meters';
import { UpgradeDialog, type ShellQuotaSummary } from '@/components/billing/upgrade-dialog';
import { ConversationSidebar, type SidebarNavItem } from '@/components/layout/conversation-sidebar';
import { useMounted, useTheme } from '@/components/theme-provider';
import { Badge } from '@/components/ui/misc';
import { Popover } from '@/components/ui/popover';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/contact';
import type { Conversation, Project } from '@/lib/types';
import { cn } from '@/lib/utils';

const DEFAULT_QUOTA: ShellQuotaSummary = {
  active: false,
  planName: 'Free',
  meters: null,
};

type ShellContextValue = {
  openDrawer: () => void;
  sidebarCollapsed: boolean;
  expandSidebar: () => void;
  quota: ShellQuotaSummary;
  openUpgrade: (reason?: string) => void;
};

const ShellContext = createContext<ShellContextValue>({
  openDrawer: () => {},
  sidebarCollapsed: false,
  expandSidebar: () => {},
  quota: DEFAULT_QUOTA,
  openUpgrade: () => {},
});

export function useShell() {
  return useContext(ShellContext);
}

function readStoredSidebar(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem('mindlarp.sidebarCollapsed') === '1';
  } catch {
    return false;
  }
}

const NAV = [
  { href: '/overview', label: 'Overview', icon: LayoutDashboard },
  { href: '/projects', label: 'Projects', icon: FolderKanban },
  { href: '/notes', label: 'Notes', icon: NotebookPen },
  { href: '/skills', label: 'Skills', icon: Wand2 },
];

const SIDEBAR_WIDTH = 284;
const CHAT_PATH_RE = /^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function AppShell({
  userEmail,
  userName,
  conversations,
  projects,
  isAdmin = false,
  quota = DEFAULT_QUOTA,
  children,
}: {
  userEmail: string;
  userName: string;
  conversations: Conversation[];
  projects: Project[];
  isAdmin?: boolean;
  quota?: ShellQuotaSummary;
  children: React.ReactNode;
}) {
  const router = useRouter();
  // Refresh both the sidebar and the open page when a window releases tokens.
  useEffect(() => {
    if (!quota.meters) return;
    const { week, fiveHour } = quota.meters;
    const next = Math.min(
      ...[week.nextAt, fiveHour.nextAt].filter((v): v is string => !!v).map(Date.parse),
    );
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(
      () => router.refresh(),
      Math.max(15000, next - Date.now() + 1000),
    );
    return () => window.clearTimeout(timer);
  }, [quota.meters, router]);
  const rawPathname = usePathname();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
  const pathname =
    basePath && (rawPathname === basePath || rawPathname.startsWith(`${basePath}/`))
      ? rawPathname.slice(basePath.length) || '/'
      : rawPathname;
  const isChatRoute = CHAT_PATH_RE.test(pathname);
  const { resolved, setTheme } = useTheme();
  const mounted = useMounted();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readStoredSidebar);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState<string | undefined>(undefined);

  const openUpgrade = useCallback((reason?: string) => {
    setUpgradeReason(reason);
    setUpgradeOpen(true);
  }, []);

  useEffect(() => {
    function search(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      if (window.matchMedia('(min-width: 1024px)').matches) setSidebar(false);
      else setDrawerOpen(true);
      requestAnimationFrame(() => {
        const fields = document.querySelectorAll<HTMLInputElement>(
          '.studio-sidebar input[aria-label="Search chats"]',
        );
        Array.from(fields)
          .find((input) => input.getClientRects().length)
          ?.focus();
      });
    }
    window.addEventListener('keydown', search);
    return () => window.removeEventListener('keydown', search);
  }, []);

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

  const nav: SidebarNavItem[] = (
    isAdmin ? [...NAV, { href: '/admin', label: 'Admin', icon: ShieldCheck }] : NAV
  ).map((item) => ({ ...item, active: pathname.startsWith(item.href) }));

  function setSidebar(next: boolean) {
    setSidebarCollapsed(next);
    try {
      localStorage.setItem('mindlarp.sidebarCollapsed', next ? '1' : '0');
    } catch {
      // Private mode: collapse stays for this session only.
    }
  }

  // Theme flips expand as a circle from the toggle button; browsers without
  // the View Transitions API (or reduced motion) get an instant switch.
  function toggleTheme(event: React.MouseEvent<HTMLButtonElement>) {
    const next = resolved === 'dark' ? 'light' : 'dark';
    const startViewTransition = (
      document as Document & {
        startViewTransition?: (callback: () => void) => { ready: Promise<void> };
      }
    ).startViewTransition;
    if (!startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTheme(next);
      return;
    }
    const x = event.clientX || window.innerWidth / 2;
    const y = event.clientY || window.innerHeight / 2;
    const transition = startViewTransition.call(document, () => {
      document.documentElement.dataset.theme = next;
      flushSync(() => setTheme(next));
    });
    transition.ready
      .then(() => {
        const radius = Math.hypot(
          Math.max(x, window.innerWidth - x),
          Math.max(y, window.innerHeight - y),
        );
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`],
          },
          { duration: 450, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' },
        );
      })
      .catch(() => {});
  }

  const shellContext = useMemo<ShellContextValue>(
    () => ({
      openDrawer: () => setDrawerOpen(true),
      sidebarCollapsed: Boolean(mounted && sidebarCollapsed),
      expandSidebar: () => setSidebar(false),
      quota,
      openUpgrade,
    }),
    [mounted, sidebarCollapsed, quota, openUpgrade],
  );

  const initial = (userName || userEmail || '?').slice(0, 1);
  const renderAccountMenu = (close: () => void, onNavigate?: () => void) => {
    const handleFollow = () => {
      close();
      onNavigate?.();
    };
    const itemClass =
      'flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[0.8125rem] text-ink/90 transition-colors hover:bg-well hover:text-ink';

    return (
      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-ink">{userName || 'Account'}</p>
            <p className="truncate text-[0.71875rem] text-muted">{userEmail}</p>
          </div>
          <Badge tone={quota.active ? 'accent' : 'neutral'}>{quota.planName}</Badge>
        </div>

        {!quota.active && (
          <button
            type="button"
            onClick={() => {
              close();
              onNavigate?.();
              openUpgrade();
            }}
            className="mx-1 mt-1 mb-0.5 flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-accent/25 bg-accent/10 px-2.5 py-2 text-left text-xs font-medium text-accent transition-colors hover:bg-accent/15"
          >
            <span className="inline-flex items-center gap-1.5">
              <Sparkles size={14.3} className="shrink-0" />
              Upgrade to Pro
            </span>
            <span className="text-[0.6875rem] opacity-80">from $19/mo</span>
          </button>
        )}

        <div className="my-1 border-t border-line/70" />

        <Link href="/settings" onClick={handleFollow} className={itemClass}>
          <Settings size={16.5} className="shrink-0 text-muted" />
          <span className="truncate">Settings</span>
        </Link>
        <Link href="/usage" onClick={handleFollow} className={itemClass}>
          <BarChart3 size={16.5} className="shrink-0 text-muted" />
          <span>Usage</span>
        </Link>
        <Link href="/billing" onClick={handleFollow} className={itemClass}>
          <CreditCard size={16.5} className="shrink-0 text-muted" />
          <span className="truncate">Plan & billing</span>
        </Link>

        <div className="my-1 border-t border-line/70" />

        <a href={SUPPORT_MAILTO} title={SUPPORT_EMAIL} onClick={close} className={itemClass}>
          <Mail size={16.5} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">Поддержка</span>
          <span className="max-w-26 truncate text-[0.6875rem] text-muted/80">Email</span>
        </a>
        <a
          href="https://mindlarp.com/legal/ru/offer"
          target="_blank"
          rel="noopener noreferrer"
          onClick={close}
          className={itemClass}
        >
          <FileText size={16.5} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">Публичная оферта</span>
          <ArrowUpRight size={14.3} className="shrink-0 text-muted/60" />
        </a>
        <a
          href="https://mindlarp.com/legal/ru/privacy"
          target="_blank"
          rel="noopener noreferrer"
          onClick={close}
          className={itemClass}
        >
          <Shield size={16.5} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">Конфиденциальность</span>
          <ArrowUpRight size={14.3} className="shrink-0 text-muted/60" />
        </a>
        {process.env.NEXT_PUBLIC_MAIN_SITE_URL && (
          <a
            href={process.env.NEXT_PUBLIC_MAIN_SITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={close}
            className={itemClass}
          >
            <Globe size={16.5} className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">mindlarp.com</span>
            <ArrowUpRight size={14.3} className="shrink-0 text-muted/60" />
          </a>
        )}

        <div className="my-1 border-t border-line/70" />

        <form action={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/auth/sign-out`} method="post">
          <button
            type="submit"
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[0.8125rem] font-medium text-danger transition-colors hover:bg-danger/10"
          >
            <LogOut size={16.5} className="shrink-0" />
            <span>Sign out</span>
          </button>
        </form>
      </div>
    );
  };

  const sidebarBody = (onNavigate?: () => void, onCollapse?: () => void, glass = false) => (
    <div
      className={cn(
        'studio-sidebar flex h-full min-h-0 flex-col border-r border-line',
        glass ? 'glass-strong rounded-none border-y-0 border-l-0' : 'bg-surface',
      )}
    >
      <div className="flex items-center justify-between px-3 py-3">
        <Link
          href="/"
          onClick={onNavigate}
          className="rounded-lg px-1.5 py-1 text-[0.9375rem] font-semibold tracking-tight text-ink transition-colors hover:bg-well/70"
        >
          <Wordmark />
        </Link>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={toggleTheme}
            title="Toggle theme"
            aria-label="Toggle theme"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-well hover:text-ink"
          >
            {mounted && resolved === 'dark' ? <Sun size={17.6} /> : <Moon size={17.6} />}
          </button>
          {onCollapse ? (
            <button
              type="button"
              onClick={onCollapse}
              title="Hide sidebar"
              aria-label="Hide sidebar"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-well hover:text-ink"
            >
              <PanelLeftClose size={17.6} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close menu"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-well hover:text-ink"
            >
              <X size={17.6} />
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1">
        <ConversationSidebar
          conversations={conversations}
          projects={projects}
          nav={nav}
          onNavigate={onNavigate}
        />
      </div>

      {pathname !== '/billing' && (
        <div className="px-2.5 pb-2">
          <div className="surface-card plan-summary p-3">
            <div className="mb-2 flex items-center justify-between text-xs font-medium">
              <Link href="/usage" onClick={onNavigate} className="hover:text-accent">
                Token usage
              </Link>
              {!quota.active && (
                <button
                  type="button"
                  onClick={() => {
                    onNavigate?.();
                    openUpgrade();
                  }}
                  className="cursor-pointer text-accent hover:underline"
                >
                  View plans ↗
                </button>
              )}
            </div>
            <Link
              href="/usage"
              aria-label="View token usage"
              onClick={onNavigate}
              className="block"
            >
              <QuotaMeters meters={quota.meters} compact />
            </Link>
          </div>
        </div>
      )}

      <div className="relative z-30 border-t border-line/60 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <Popover
          side="top"
          align="start"
          solid
          className="w-full"
          panelClassName="inset-x-0 w-full"
          trigger={({ open, toggle }) => (
            <button
              type="button"
              onClick={toggle}
              title={userEmail}
              aria-label="Account menu"
              aria-expanded={open}
              className={cn(
                'flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-well',
                open && 'bg-well',
              )}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-well text-xs font-semibold uppercase text-ink">
                {initial}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium">{userName || 'Account'}</span>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-1.5 py-px text-[0.625rem] font-medium',
                      quota.active
                        ? 'bg-accent/15 text-accent'
                        : 'border border-line bg-well text-muted',
                    )}
                  >
                    {quota.planName}
                  </span>
                </span>
                <span className="block truncate text-xs text-muted">{userEmail}</span>
              </span>
              <ChevronsUpDown size={15.4} className="shrink-0 text-muted" />
            </button>
          )}
        >
          {(close) => renderAccountMenu(close, onNavigate)}
        </Popover>
      </div>
    </div>
  );

  const isCollapsed = Boolean(mounted && sidebarCollapsed);

  return (
    <ShellContext.Provider value={shellContext}>
      <div
        className="flex min-h-0 min-w-0 overflow-hidden"
        style={{ height: 'var(--app-viewport-height, 100dvh)' }}
      >
        {/* Single sidebar: actions, navigation and chat history. */}
        <aside
          className={cn(
            'relative hidden shrink-0 transition-[width] duration-300 ease-in-out motion-reduce:transition-none lg:block',
            isCollapsed ? 'overflow-hidden' : 'overflow-visible',
          )}
          style={{ width: isCollapsed ? 0 : SIDEBAR_WIDTH }}
        >
          <div className="absolute inset-0" style={{ width: SIDEBAR_WIDTH }}>
            {sidebarBody(undefined, () => setSidebar(true))}
          </div>
        </aside>

        {/* Mobile drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div className="drawer-in h-full w-80 max-w-[84vw]">
              {sidebarBody(() => setDrawerOpen(false), undefined, true)}
            </div>
            <button
              type="button"
              aria-label="Close menu overlay"
              className="fade-in flex-1 cursor-default bg-black/45 backdrop-blur-[2px]"
              onClick={() => setDrawerOpen(false)}
            />
          </div>
        )}

        {/* Main column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {!isChatRoute && (
            <header className="glass flex h-13 shrink-0 items-center gap-2 rounded-none border-x-0 border-t-0 px-3 lg:hidden">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open menu"
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-muted transition-colors hover:bg-well hover:text-ink"
              >
                <Menu size={19.8} />
              </button>
              <Link href="/" className="text-sm font-semibold tracking-tight">
                <Wordmark />
              </Link>
              <div className="ml-auto flex items-center gap-1">
                {!quota.active && pathname !== '/billing' && (
                  <button
                    type="button"
                    onClick={() => openUpgrade()}
                    className="mr-0.5 inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2.5 text-xs font-medium text-accent transition-colors hover:bg-accent/15"
                  >
                    <Sparkles size={13.2} />
                    Pro
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label="Toggle theme"
                  className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-muted transition-colors hover:bg-well hover:text-ink"
                >
                  {mounted && resolved === 'dark' ? <Sun size={17.6} /> : <Moon size={17.6} />}
                </button>
                <Link
                  href="/"
                  aria-label="New chat"
                  title="New chat"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-muted transition-colors hover:bg-well hover:text-ink"
                >
                  <SquarePen size={17.6} />
                </Link>
              </div>
            </header>
          )}
          {!isChatRoute && isCollapsed && (
            <div className="hidden items-center px-3 pt-3 lg:flex">
              <button
                type="button"
                onClick={() => setSidebar(false)}
                title="Show sidebar"
                aria-label="Show sidebar"
                aria-expanded={false}
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-muted transition-colors hover:bg-well hover:text-ink"
              >
                <PanelLeftOpen size={18.7} />
              </button>
            </div>
          )}
          <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
        </div>
      </div>

      <UpgradeDialog
        open={upgradeOpen}
        reason={upgradeReason}
        quota={quota}
        onClose={() => setUpgradeOpen(false)}
      />
    </ShellContext.Provider>
  );
}
