'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Spinner } from '@/components/ui/misc';
import { createClient } from '@/lib/supabase/client';

/**
 * Admin pages require a verified second factor (AAL2). When an administrator
 * signs in with only a password/OAuth factor, enroll or challenge TOTP here
 * before the management table is rendered.
 */
export function AdminMfaGate() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const [qrCode, setQrCode] = useState('');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    createClient()
      .auth.mfa.listFactors()
      .then(({ data, error: listError }) => {
        if (!active) return;
        if (listError) {
          setError('Could not load your two-factor settings. Please try again.');
        } else {
          const verified = (data?.totp ?? []).find((factor) => factor.status === 'verified');
          if (verified) setFactorId(verified.id);
        }
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError('Could not load your two-factor settings. Please try again.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function startEnroll() {
    setEnrolling(true);
    setBusy(true);
    setError('');
    try {
      const supabase = createClient();
      const { data: list } = await supabase.auth.mfa.listFactors();
      for (const factor of list?.totp ?? []) {
        if (factor.status !== 'verified') {
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
        }
      }
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'MindLarp Admin',
      });
      if (enrollError || !data || !('totp' in data)) {
        setError('Could not start two-factor enrollment. Please try again.');
        return;
      }
      setFactorId(data.id);
      setQrCode(data.totp.qr_code);
      setSecret(data.totp.secret);
      setEnrolling(false);
    } catch {
      setError('Could not start two-factor enrollment. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    const trimmed = code.replace(/\s+/g, '');
    if (!factorId || trimmed.length < 6) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { error: verifyError } = await createClient().auth.mfa.challengeAndVerify({
        factorId,
        code: trimmed,
      });
      if (verifyError) {
        setError('Invalid or expired code. Please try again.');
        return;
      }
      router.refresh();
    } catch {
      setError('Could not verify the code. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-md px-4 py-12 md:px-8">
        <p className="label mb-2">Service account</p>
        <h1 className="font-display mb-2 text-3xl">Two-factor authentication required</h1>
        <p className="mb-6 text-sm text-muted">
          Admin tools are locked until this session is verified with an authenticator app.
        </p>

        {error && (
          <p role="alert" className="mb-4 rounded-md border border-danger/30 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        {loading ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Spinner /> Checking your factors…
          </p>
        ) : factorId ? (
          <div className="flex flex-col gap-4 rounded-lg border border-line bg-raised p-5">
            <Field label="Authenticator code" htmlFor="admin-totp-code">
              <Input
                id="admin-totp-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={10}
                placeholder="123456"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void verify();
                }}
              />
            </Field>
            <Button onClick={() => void verify()} disabled={busy}>
              {busy && <Spinner />} Verify and continue
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4 rounded-lg border border-line bg-raised p-5">
            {enrolling && qrCode ? (
              <>
                <p className="text-sm text-muted">
                  Scan this QR code with an authenticator app, then enter the 6-digit code it
                  shows.
                </p>
                {/* TOTP QR codes are local data URLs generated by Supabase Auth. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrCode}
                  alt="Authenticator QR code"
                  width={192}
                  height={192}
                  className="mx-auto rounded-md border border-line bg-white p-2"
                />
                <p className="text-center font-mono text-xs break-all text-muted">{secret}</p>
                <Field label="Authenticator code" htmlFor="admin-totp-code">
                  <Input
                    id="admin-totp-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={10}
                    placeholder="123456"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void verify();
                    }}
                  />
                </Field>
                <Button onClick={() => void verify()} disabled={busy}>
                  {busy && <Spinner />} Verify and enable
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted">
                  Set up a TOTP authenticator app for this service account. You will need it on
                  every new sign-in.
                </p>
                <Button onClick={() => void startEnroll()} disabled={busy}>
                  {busy && <Spinner />} Set up authenticator
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
