'use client';

import { useState, useSyncExternalStore } from 'react';

const CONSENT_COOKIE = 'mindlarp_consent_v4';
const CONSENT_VERSION = 'v4';
const MAX_AGE = 60 * 60 * 24 * 180;
const SHARED_DOMAIN = 'mindlarp.com';

type Choice = 'all' | 'necessary';

function readConsent(): string | null {
  if (typeof document === 'undefined') return null;

  // Prefer a valid current-version value if duplicate host-only cookies exist.
  const values = document.cookie.split(';').flatMap((part) => {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== CONSENT_COOKIE) return [];
    try {
      return [decodeURIComponent(part.slice(separator + 1).trim())];
    } catch {
      return [];
    }
  });

  return values.find((value) =>
    value === `${CONSENT_VERSION}:all` || value === `${CONSENT_VERSION}:necessary`,
  ) ?? null;
}

function saveConsent(choice: Choice) {
  const value = encodeURIComponent(`${CONSENT_VERSION}:${choice}`);
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  const attributes = `Max-Age=${MAX_AGE}; Path=/; SameSite=Lax${secure}`;

  // A Domain attribute is only accepted on the domain it names, so scope the
  // shared cookie to mindlarp.com and stay host-only on localhost / previews.
  const host = window.location.hostname;
  const domain =
    host === SHARED_DOMAIN || host.endsWith(`.${SHARED_DOMAIN}`)
      ? `; Domain=${SHARED_DOMAIN}`
      : '';

  document.cookie = `${CONSENT_COOKIE}=${value}; ${attributes}${domain}`;
}

const noopSubscribe = () => () => {};

function consentMissing() {
  return readConsent() === null;
}

export function CookieConsent() {
  const missing = useSyncExternalStore(noopSubscribe, consentMissing, () => false);
  const [dismissed, setDismissed] = useState(false);

  if (!missing || dismissed) return null;

  const choose = (choice: Choice) => {
    saveConsent(choice);
    setDismissed(true);
  };

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby="cookie-consent-title"
      aria-describedby="cookie-consent-description"
      style={{
        position: 'fixed',
        zIndex: 10000,
        left: 'max(12px, env(safe-area-inset-left))',
        right: 'max(12px, env(safe-area-inset-right))',
        bottom: 'max(12px, env(safe-area-inset-bottom))',
        width: 'auto',
        maxWidth: 620,
        marginLeft: 'auto',
        padding: 'clamp(16px, 4vw, 24px)',
        borderRadius: 16,
        border: '1px solid rgba(255,255,255,.18)',
        background: '#111311',
        color: '#f5f7f5',
        boxShadow: '0 18px 70px rgba(0,0,0,.48)',
        fontFamily: 'inherit',
        boxSizing: 'border-box',
      }}
    >
      <div style={{ fontSize: 11, letterSpacing: '.12em', textTransform: 'uppercase', color: '#9aa69c', marginBottom: 9 }}>
        MindLarp · Privacy
      </div>
      <h2 id="cookie-consent-title" style={{ fontSize: 20, lineHeight: 1.25, margin: '0 0 9px', fontWeight: 600 }}>
        Your cookie preferences
      </h2>
      <p id="cookie-consent-description" style={{ fontSize: 14, lineHeight: 1.55, color: '#c2c9c3', margin: '0 0 18px' }}>
        Essential cookies keep the service secure and working. Optional analytics cookies are used only if you accept all. Your choice is stored for 180 days.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <button type="button" onClick={() => choose('all')} style={{ border: 0, borderRadius: 9, padding: '11px 16px', background: '#d8f36a', color: '#10130a', fontWeight: 650, cursor: 'pointer' }}>
          Accept all
        </button>
        <button type="button" onClick={() => choose('necessary')} style={{ border: '1px solid rgba(255,255,255,.28)', borderRadius: 9, padding: '11px 16px', background: 'transparent', color: '#f5f7f5', fontWeight: 550, cursor: 'pointer' }}>
          Necessary only
        </button>
      </div>
    </section>
  );
}
