/**
 * Google Analytics 4 (gtag.js) for the public website.
 *
 * - Off unless the build sets `VITE_GA_MEASUREMENT_ID` (only the GitHub Pages build does),
 *   so local runs, tests and the Render API never load Google's script.
 * - The app is single-page: one `page_view` is sent per opened section (and for the
 *   Morpho vault page). Automatic page views are turned off.
 * - Wallet privacy: the `wallet` and `tokens` query values are removed from every URL sent to
 *   Google, so a looked-up address never reaches Analytics.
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

export function initAnalytics(id: unknown = import.meta.env.VITE_GA_MEASUREMENT_ID, doc: Document = document) {
  if (measurementId || !isMeasurementId(id)) return false;
  const win = doc.defaultView as Window;
  measurementId = id.trim();
  win.dataLayer = win.dataLayer || [];
  // gtag.js reads the `arguments` object, so this must stay a plain function.
  win.gtag = function gtag() { win.dataLayer!.push(arguments); };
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
