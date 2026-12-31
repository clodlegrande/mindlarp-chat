import { notFound } from 'next/navigation';

import { ChatView } from '@/components/chat/chat-view';
import type { NoteOption } from '@/components/chat/notes-picker';
import { loadSettings } from '@/lib/auth';
import { loadConversation, loadMessages } from '@/lib/chat-store';
import { createClient } from '@/lib/supabase/server';
import type { Project, Skill } from '@/lib/types';

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) notFound();

  const conversation = await loadConversation(id);
  if (!conversation) notFound();

  const [messages, settings, skillsResult, projectResult, notesResult] = await Promise.all([
    loadMessages(id),
    loadSettings(user.id),
    supabase
      .schema('chat')
      .from('skills')
      .select('id, name, description')
      .eq('enabled', true)
      .order('created_at')
      .limit(100),
    conversation.project_id
      ? supabase
          .schema('chat')
          .from('projects')
          .select('id, name, icon, color')
          .eq('id', conversation.project_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .schema('chat')
      .from('notes')
      .select('id,title,folder')
      .eq('user_id', user.id)
      .order('pinned', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(300),
  ]);

  return (
    <ChatView
      key={conversation.id}
      conversation={conversation}
      initialMessages={messages}
      customSkills={(skillsResult.data ?? []) as Pick<Skill, 'id' | 'name' | 'description'>[]}
      project={(projectResult.data as Project | null) ?? null}
      notes={(notesResult.data ?? []) as NoteOption[]}
      sendOnEnter={settings.send_on_enter}
    />
  );
}
