import { Wordmark } from '@/components/wordmark';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-layout">
      <div aria-hidden className="auth-art" />
      <div className="auth-panel">
        <p className="mb-8 text-center text-ink">
          <Wordmark />
        </p>
        <div className="auth-form">{children}</div>
        <nav
          aria-label="Legal documents"
          className="mt-8 flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-muted"
        >
          <a
            href="https://mindlarp.com/legal/ru/offer"
            target="_blank"
            rel="noopener noreferrer"
            className="underline-offset-4 hover:text-ink hover:underline"
          >
            Публичная оферта
          </a>
          <a
            href="https://mindlarp.com/legal/ru/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="underline-offset-4 hover:text-ink hover:underline"
          >
            Политика конфиденциальности
          </a>
        </nav>
      </div>
    </div>
  );
}
