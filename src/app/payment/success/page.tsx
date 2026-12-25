import Link from 'next/link';

export const metadata = {
  title: 'Payment status | MindLarp',
  robots: { index: false, follow: false },
};

export default function PaymentSuccessPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-16">
      <section className="w-full max-w-xl rounded-2xl border border-white/10 bg-white/[0.04] p-8 text-center sm:p-10">
        <p className="mb-3 text-xs uppercase tracking-[0.2em] text-white/50">MindLarp · Payment</p>
        <h1 className="text-3xl font-semibold text-white">Payment submitted</h1>
        <p className="mx-auto mt-4 max-w-md text-sm leading-6 text-white/65">
          We are waiting for RollyPay to confirm the payment. Your subscription will be updated only after the verified webhook arrives.
        </p>
        <Link href="/billing" className="mt-8 inline-flex rounded-lg bg-white px-5 py-3 text-sm font-medium text-black">
          Return to billing
        </Link>
      </section>
    </main>
  );
}
