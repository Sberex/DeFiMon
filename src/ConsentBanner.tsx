import { useEffect, useRef, useState } from 'react';
import { analyticsEnabled, consentSettingsEvent, readConsent, setConsent, type ConsentChoice } from './analytics';

/** Cookie choice for Google Analytics (Consent Mode). Shown until the visitor chooses; reopened from "Cookie settings". */
export function ConsentBanner() {
  const [open, setOpen] = useState(() => analyticsEnabled() && readConsent() === null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const reopen = () => { setOpen(true); requestAnimationFrame(() => first.current?.focus()); };
    window.addEventListener(consentSettingsEvent, reopen);
    return () => window.removeEventListener(consentSettingsEvent, reopen);
  }, []);
  if (!open) return null;
  const choose = (choice: ConsentChoice) => { setConsent(choice); setOpen(false); };
  const current = readConsent();
  return <section className="consent-banner" role="region" aria-label="Cookie choice">
    <div><strong>Analytics cookies</strong><p>We use Google Analytics cookies to count visits and see which sections are used. Wallet addresses are never sent. No advertising cookies are used.{current && <> Current choice: {current === 'granted' ? 'accepted' : 'declined'}.</>}</p></div>
    <div className="consent-actions"><button ref={first} type="button" className="secondary" onClick={() => choose('denied')}>Decline</button><button type="button" onClick={() => choose('granted')}>Accept</button></div>
  </section>;
}

export function CookieSettingsButton() {
  if (!analyticsEnabled()) return null;
  return <button type="button" className="text-button cookie-settings" onClick={() => window.dispatchEvent(new Event(consentSettingsEvent))}>Cookie settings</button>;
}
