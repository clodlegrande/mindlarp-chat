import { Wordmark } from '@/components/wordmark';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="chat-ambient relative flex min-h-dvh flex-col items-center justify-center bg-paper px-4 py-10">
      <div aria-hidden className="sky-band absolute inset-x-1.5 top-1.5 -z-10 h-[40%]" />
      <div className="w-full max-w-[26rem]">
        <p className="mb-3 flex w-fit items-center bg-paper px-4 py-3 text-ink">
          <Wordmark />
        </p>
        <div className="surface-card shadow-pop p-6 sm:p-8">{children}</div>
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
