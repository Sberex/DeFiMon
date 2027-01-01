import { apiUrl, liveApiMissing } from './api';
import type { UsagePage } from './usage';
/**
 * Tells our own server that a page of the public website was opened, so that the admin page can show which ones people use
 * (docs/website/admin.md). Only the page's name and, once for each visit, the website that led here. No address, no number for the person, nothing kept.
 */
export const NOT_COUNTED = 'defimon-not-counted';
let visited = false;
/** Set in the browser of whoever runs DeFiMon, by the admin page. */
const ownBrowser = () => { try { return localStorage.getItem(NOT_COUNTED) !== null; } catch { return false; } };
export function countPage(page: UsagePage) {
  if (import.meta.env.VITE_STATIC_HOSTING !== 'true' || liveApiMissing || ownBrowser()) return;
  const more = new URLSearchParams();
  if (!visited) { visited = true; more.set('visit', '1'); try { more.set('from', new URL(document.referrer).hostname); } catch { /* Typed in, or not said. */ } }
  void fetch(apiUrl(`/api/page-opened/${page}${more.size ? `?${more}` : ''}`), { method: 'POST', keepalive: true }).catch(() => undefined);
}
