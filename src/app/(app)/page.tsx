import Link from 'next/link';
import { redirect } from 'next/navigation';

import { EmptyState } from '@/components/ui/misc';
import { createConversationRow } from '@/lib/chat-store';
import { createClient } from '@/lib/supabase/server';

/**
 * "New chat" entry: reuse the most recent empty conversation when one exists,
 * otherwise create a fresh row and redirect to it.
 */
export default async function NewChatPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');

  const { data: recent } = await supabase
    .schema('chat')
    .from('conversations')
    .select('id, messages(count)')
    .eq('archived', false)
    .order('created_at', { ascending: false })
    .limit(10);

  const empty = (recent ?? []).find((row) => {
    const counts = row.messages as unknown as { count: number }[];
    return (counts?.[0]?.count ?? 0) === 0;
  });
  if (empty) redirect(`/${empty.id}`);

  // Plain insert (no revalidatePath): this runs during render, where
  // revalidation is not allowed. The layout re-queries on the redirect anyway.
  let newId: string | null = null;
  let createError = '';
  try {
    newId = await createConversationRow(supabase, user.id);
  } catch (error) {
    console.error('[new-chat] creation failed:', error);
    createError = 'Could not create the chat. Please try again.';
  }
  if (newId) redirect(`/${newId}`);

  // Redirecting back to '/' would re-enter this page and loop until the
  // browser gives up, so render the failure instead.
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto px-4">
      <EmptyState
        title="Could not start a new chat"
        description={createError}
        action={
          <Link
            href="/"
            className="rounded-md border border-line px-4 py-2 text-sm hover:bg-surface"
          >
            Try again
          </Link>
        }
      />
    </div>
  );
}
