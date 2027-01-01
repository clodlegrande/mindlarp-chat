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

  return (
    values.find(
      (value) => value === `${CONSENT_VERSION}:all` || value === `${CONSENT_VERSION}:necessary`,
    ) ?? null
  );
}

function saveConsent(choice: Choice) {
  const value = encodeURIComponent(`${CONSENT_VERSION}:${choice}`);
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  const attributes = `Max-Age=${MAX_AGE}; Path=/; SameSite=Lax${secure}`;

  // A Domain attribute is only accepted on the domain it names, so scope the
  // shared cookie to mindlarp.com and stay host-only on localhost / previews.
  const host = window.location.hostname;
  const domain =
    host === SHARED_DOMAIN || host.endsWith(`.${SHARED_DOMAIN}`) ? `; Domain=${SHARED_DOMAIN}` : '';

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
        padding: 'clamp(16px, 4vw, 20px)',
        borderRadius: 16,
        border: '1px solid rgba(255,255,255,0.12)',
        background: 'rgba(23,23,23,0.72)',
        color: '#ececec',
        backdropFilter: 'blur(24px) saturate(180%)',
        WebkitBackdropFilter: 'blur(24px) saturate(180%)',
        boxShadow:
          'inset 0 1px 0 rgba(255,255,255,0.1), 0 8px 24px rgba(0,0,0,.5), 0 2px 6px rgba(0,0,0,.4)',
        fontFamily: 'inherit',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          fontSize: 12,
          color: '#b4b4b4',
          marginBottom: 8,
        }}
      >
        MindLarp · Privacy
      </div>
      <h2
        id="cookie-consent-title"
        style={{
          fontSize: 16,
          lineHeight: 1.3,
          margin: '0 0 6px',
          fontWeight: 600,
          letterSpacing: '-0.015em',
        }}
      >
        Your cookie preferences
      </h2>
      <p
        id="cookie-consent-description"
        style={{ fontSize: 13, lineHeight: 1.55, color: '#b4b4b4', margin: '0 0 16px' }}
      >
        Essential cookies keep the service secure and working. Optional analytics cookies are used
        only if you accept all. Your choice is stored for 180 days.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button
          type="button"
          onClick={() => choose('all')}
          style={{
            border: 0,
            borderRadius: 9999,
            padding: '10px 18px',
            background: '#ececec',
            color: '#171717',
            fontSize: 13,
            fontWeight: 500,
            cursor: 'pointer',
          }}
        >
          Accept all
        </button>
        <button
          type="button"
          onClick={() => choose('necessary')}
          style={{
            border: '1px solid #373737',
            borderRadius: 9999,
            padding: '10px 18px',
            background: 'transparent',
            color: '#ececec',
            fontSize: 13,
            fontWeight: 500,
            cursor: 'pointer',
          }}
        >
          Necessary only
        </button>
      </div>
    </section>
  );
}
