import 'server-only';

/**
 * Best-effort email alert to a user affected by an administrative action.
 * Configure RESEND_API_KEY and ADMIN_NOTIFY_FROM in production to enable it.
 */
export async function notifyUserOfAdminAction(input: {
  email?: string | null;
  subject: string;
  message: string;
}): Promise<void> {
  if (!input.email) return;
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.ADMIN_NOTIFY_FROM;
  if (!apiKey || !from) {
    console.warn('[admin-notify] not configured (RESEND_API_KEY / ADMIN_NOTIFY_FROM missing)');
    return;
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [input.email],
        subject: input.subject,
        text: `${input.message}\n\nIf you did not expect this change, contact support immediately.`,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.error('[admin-notify] provider rejected notification:', response.status);
    }
  } catch (error) {
    console.error('[admin-notify] delivery failed:', error);
  }
}
