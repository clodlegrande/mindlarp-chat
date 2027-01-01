import Link from 'next/link';

export const metadata = {
  title: 'Payment not completed | MindLarp',
  robots: { index: false, follow: false },
};

export default function PaymentFailedPage() {
  return (
    <main className="chat-ambient flex min-h-dvh items-center justify-center px-4 py-12">
      <section className="surface-card flex w-full max-w-xl flex-col items-center rounded-3xl p-7 text-center sm:p-10">
        <p className="label mb-2">MindLarp · Payment</p>
        <h1 className="text-3xl font-semibold tracking-tight text-ink">
          Payment was not completed
        </h1>
        <p className="mx-auto mt-4 max-w-md text-base leading-7 text-muted">
          RollyPay did not return a completed payment. No subscription is activated from this page.
        </p>
        <Link
          href="/billing"
          className="mt-8 inline-flex rounded-full bg-ink px-6 py-3 text-sm font-medium text-paper transition-opacity hover:opacity-85"
        >
          Return to billing
        </Link>
      </section>
    </main>
  );
}
