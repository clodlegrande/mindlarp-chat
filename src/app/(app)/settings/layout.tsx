'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cn } from '@/lib/utils';

const SECTIONS = [
  { href: '/settings', label: 'General' },
  { href: '/settings/generation', label: 'Generation' },
  { href: '/settings/appearance', label: 'Appearance' },
  { href: '/settings/data', label: 'Data & export' },
  { href: '/settings/integration', label: 'Integration' },
];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const rawPathname = usePathname();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
  const pathname =
    basePath && (rawPathname === basePath || rawPathname.startsWith(`${basePath}/`))
      ? rawPathname.slice(basePath.length) || '/'
      : rawPathname;

  return (
    <div className="workspace-ambient h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:py-10 md:px-6">
        <header className="mb-6">
          <p className="label mb-2">Preferences</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Settings</h1>
        </header>
        <nav
          aria-label="Settings sections"
          className="scrollbar-none -mx-4 mb-8 flex flex-nowrap gap-1 overflow-x-auto border-b border-line px-4 pb-px sm:mx-0 sm:px-0"
        >
          {SECTIONS.map((section) => {
            const active = pathname === section.href;
            return (
              <Link
                key={section.href}
                href={section.href}
                className={cn(
                  '-mb-px shrink-0 rounded-t-lg border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
                  active
                    ? 'border-accent text-ink'
                    : 'border-transparent text-muted hover:text-ink',
                )}
              >
                {section.label}
              </Link>
            );
          })}
        </nav>
        {children}
      </div>
    </div>
  );
}
