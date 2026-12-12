/**
 * Google Analytics 4 (gtag.js) for the public website.
 *
 * - Off unless the build sets `VITE_GA_MEASUREMENT_ID` (only the GitHub Pages build does),
 *   so local runs, tests and the Render API never load Google's script.
 * - The app is single-page: one `page_view` is sent per opened section (and for the
 *   Morpho vault page). Automatic page views are turned off.
 * - Wallet privacy: the `wallet` and `tokens` query values are removed from every URL sent to
 *   Google, so a looked-up address never reaches Analytics.
 * - Google Consent Mode v2: in the EEA, UK and Switzerland Analytics storage starts denied until the
 *   visitor accepts in the cookie banner; elsewhere it starts granted. Advertising storage is always
 *   denied (the site shows no ads). The choice is kept in localStorage and can be changed from
 *   "Cookie settings" in the footer.
 */
type Gtag = (...args: unknown[]) => void;
declare global { interface Window { dataLayer?: unknown[]; gtag?: Gtag } }

/** Query keys that identify a wallet (or its extra tokens) and must never be sent. */
export const privateQueryKeys = ['wallet', 'tokens'] as const;
const measurementPattern = /^G-[A-Z0-9]{4,20}$/;

export function isMeasurementId(value: unknown): value is string { return typeof value === 'string' && measurementPattern.test(value.trim()); }

/** The page address with wallet-identifying query values removed. */
export function analyticsPageLocation(href: string) {
  const url = new URL(href);
  for (const key of privateQueryKeys) url.searchParams.delete(key);
  url.hash = '';
  return url.toString();
}

let measurementId: string | null = null;

export type ConsentChoice = 'granted' | 'denied';
export const consentStorageKey = 'defimon-analytics-consent';
/** Opens the cookie banner again (dispatched by the footer's "Cookie settings" button). */
export const consentSettingsEvent = 'defimon:cookie-settings';
/** EEA member states, Iceland, Liechtenstein, Norway, United Kingdom and Switzerland (ISO 3166-1). */
export const consentRequiredRegions = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB', 'CH'] as const;
const adsDenied = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' } as const;

export function analyticsEnabled() { return measurementId !== null; }

export function readConsent(win: Window = window): ConsentChoice | null {
  try { const value = win.localStorage.getItem(consentStorageKey); return value === 'granted' || value === 'denied' ? value : null; } catch { return null; }
}

/** Saves the visitor's choice and tells Google Analytics about it. */
export function setConsent(choice: ConsentChoice, win: Window = window) {
  try { win.localStorage.setItem(consentStorageKey, choice); } catch { /* storage blocked: the choice applies to this visit only */ }
  win.gtag?.('consent', 'update', { ...adsDenied, analytics_storage: choice });
}

export function initAnalytics(id: unknown = import.meta.env.VITE_GA_MEASUREMENT_ID, doc: Document = document) {
  if (measurementId || !isMeasurementId(id)) return false;
  const win = doc.defaultView as Window;
  measurementId = id.trim();
  win.dataLayer = win.dataLayer || [];
  // gtag.js reads the `arguments` object, so this must stay a plain function.
  win.gtag = function gtag() { win.dataLayer!.push(arguments); };
  // Consent defaults must come before 'config'. Region-specific default first, then the global one.
  win.gtag('consent', 'default', { ...adsDenied, analytics_storage: 'denied', region: [...consentRequiredRegions], wait_for_update: 500 });
  win.gtag('consent', 'default', { ...adsDenied, analytics_storage: 'granted' });
  const saved = readConsent(win);
  if (saved) win.gtag('consent', 'update', { ...adsDenied, analytics_storage: saved });
  win.gtag('js', new Date());
  win.gtag('config', measurementId, { send_page_view: false, page_location: analyticsPageLocation(win.location.href) });
  const script = doc.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  doc.head.appendChild(script);
  return true;
}

/** Sends one page view for the section on screen, using the wallet-free page address. */
export function trackPageView(title: string, win: Window = window) {
  if (!measurementId || !win.gtag) return;
  const page_location = analyticsPageLocation(win.location.href);
  // Also sets the address for any later automatic events (engagement, scroll…).
  win.gtag('set', { page_location, page_title: title });
  win.gtag('event', 'page_view', { page_location, page_title: title });
}
