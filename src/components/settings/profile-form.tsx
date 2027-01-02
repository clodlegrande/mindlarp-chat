'use client';

import { useRef, useState, useTransition } from 'react';
import { ProfileAvatar } from '@/components/profile-avatar';
import { SaveBar, useSettingsSave } from '@/components/settings/settings-form';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { changeAvatar } from '@/lib/actions/avatar';
import { AVATAR_TYPES, MAX_AVATAR_BYTES } from '@/lib/profile';

export function ProfileForm({ name, photo }: { name: string; photo: string | null }) {
  const [displayName, setName] = useState(name);
  const input = useRef<HTMLInputElement>(null);
  const [uploading, startUpload] = useTransition();
  const [photoError, setPhotoError] = useState('');
  const { save, pending, saved, error } = useSettingsSave();

  function update(file: File | null) {
    setPhotoError('');
    if (file && (!AVATAR_TYPES.includes(file.type) || file.size > MAX_AVATAR_BYTES)) {
      setPhotoError('Choose a JPG, PNG or WebP image up to 4 MB.');
      return;
    }
    const form = new FormData();
    if (file) form.set('photo', file);
    else form.set('action', 'remove');
    startUpload(async () => {
      try {
        const result = await changeAvatar(form);
        if (!result.ok) setPhotoError(result.error);
      } catch {
        setPhotoError('Could not update your photo. Please try again.');
      }
    });
  }

  return (
    <section className="surface-card mb-6 flex max-w-xl flex-col gap-5 rounded-2xl p-5 sm:p-6">
      <h2 className="text-sm font-semibold">Profile</h2>
      <div className="flex items-center gap-4">
        <ProfileAvatar name={displayName || name} photo={photo} large />
        <div>
          <input
            type="file"
            hidden
            ref={input}
            accept={AVATAR_TYPES.join(',')}
            aria-label="Profile photo"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) update(file);
            }}
          />
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              disabled={uploading || pending}
              onClick={() => input.current?.click()}
            >
              {photo ? 'Change photo' : 'Upload photo'}
            </Button>
            {photo && (
              <Button
                size="sm"
                variant="ghost"
                disabled={uploading || pending}
                onClick={() => update(null)}
              >
                Remove
              </Button>
            )}
          </div>
          <p role="status" className="mt-2 text-xs text-muted">
            {uploading
              ? 'Updating photo…'
              : 'JPG, PNG or WebP up to 4 MB. Photos save automatically.'}
          </p>
          {photoError && (
            <p role="alert" className="mt-1 text-xs text-danger">
              {photoError}
            </p>
          )}
        </div>
      </div>
      <Field label="Display name" htmlFor="display-name">
        <Input
          id="display-name"
          value={displayName}
          disabled={pending}
          onChange={(event) => setName(event.target.value)}
          maxLength={80}
        />
      </Field>
      <SaveBar
        pending={pending || uploading}
        saved={saved}
        error={error}
        onSave={() => void save({ display_name: displayName.trim() })}
      />
    </section>
  );
}
