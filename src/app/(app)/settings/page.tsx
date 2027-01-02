import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { EmailForm } from '@/components/settings/email-form';
import { GeneralForm } from '@/components/settings/general-form';
import { PasswordForm } from '@/components/settings/password-form';
import { ProfileForm } from '@/components/settings/profile-form';
import { loadAvatar } from '@/lib/avatar';
import { profileName } from '@/lib/profile';
import { loadSettings } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Settings' };

export default async function GeneralSettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');

  const [settings, photo] = await Promise.all([loadSettings(user.id), loadAvatar(user.id)]);
  const name = profileName(settings.display_name, user.user_metadata?.full_name, user.email);
  const hasPassword = Boolean(user.identities?.some((identity) => identity.provider === 'email'));
  return (
    <>
      <ProfileForm key={name} name={name} photo={photo} />
      <EmailForm currentEmail={user.email ?? ''} />
      <PasswordForm currentEmail={user.email ?? ''} hasPassword={hasPassword} />
      <GeneralForm settings={settings} />
    </>
  );
}
