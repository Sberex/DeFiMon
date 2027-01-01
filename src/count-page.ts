import { readConsent } from './analytics';
import { apiUrl, liveApiMissing } from './api';
import { tagKeys, type Arrival, type How } from './arrival';
import type { UsagePage } from './usage';
/**
 * Tells our own server that a page of the public website was opened, and how a visitor came who looks up a wallet, so that the admin
 * page can show what people use and what brings them (docs/website/admin.md, docs/website/where-people-come-from.md). Nothing is kept in
 * the browser for it: what is known about the way here lives as long as the page is open.
 */
export const NOT_COUNTED = 'defimon-not-counted';
/** Set in the browser of whoever runs DeFiMon, by the admin page. */
const ownBrowser = () => { try { return localStorage.getItem(NOT_COUNTED) !== null; } catch { return false; } };
const text = (came: Arrival) => new URLSearchParams(Object.entries(came).filter(([, v]) => v !== undefined)).toString();
/** What the address and the browser say about the way to this page. `inside`: from another page of DeFiMon, so it is no new visit. */
export function readArrival({ search, hostname }: Pick<Location, 'search' | 'hostname'>, referrer: string): { came: Arrival; inside: boolean } {
  const query = new URLSearchParams(search), came: Record<string, string> = {}; let site = ''; try { site = new URL(referrer).hostname; } catch { /* Typed in, or not said. */ }
  const inside = site === hostname, carried = query.get('came'); if (inside && carried) return { came: Object.fromEntries(new URLSearchParams(carried)), inside };
  if (site) came.site = site; for (const [key, name] of Object.entries(tagKeys)) { const value = query.get(key)?.trim(); if (value && !came[name]) came[name] = value; }
  return { came, inside };
}
const start = typeof window === 'undefined' ? { came: {} as Arrival, inside: false } : readArrival(window.location, document.referrer);
let visited = start.inside, page: UsagePage | undefined;
if (typeof window !== 'undefined') {
  // Read once and taken out of the address, so that it does not go along when somebody copies the link.
  const url = new URL(window.location.href); if (url.searchParams.has('came')) { url.searchParams.delete('came'); window.history.replaceState(window.history.state, '', url); }
  // A link to another page of DeFiMon that loads anew takes the way here along, because nothing else would remember it.
  document.addEventListener('click', e => {
    const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null; if (!link || link.hasAttribute('download') || refused() || ownBrowser()) return;
    const before = link.getAttribute('href')!, to = new URL(link.href, window.location.href); if (to.origin !== window.location.origin || !to.pathname.startsWith(import.meta.env.BASE_URL) || /\.\w+$/.test(to.pathname) || before.startsWith('#')) return;
    to.searchParams.set('came', text({ ...start.came, landing: start.came.landing ?? page })); link.href = to.href; setTimeout(() => link.setAttribute('href', before));
  }, true);
}
/** Somebody who declined the cookies is asked nothing more, and nothing about them is joined with an address. */
const refused = () => readConsent() === 'denied';
export function countPage(opened: UsagePage) {
  page = opened; start.came.landing ??= opened; if (import.meta.env.VITE_STATIC_HOSTING !== 'true' || liveApiMissing || ownBrowser()) return;
  const more = new URLSearchParams(); if (!visited) { visited = true; more.set('visit', '1'); more.set('came', text(start.came)); }
  void fetch(apiUrl(`/api/page-opened/${opened}${more.size ? `?${more}` : ''}`), { method: 'POST', keepalive: true }).catch(() => undefined);
}
/** Called just before the server is asked for a wallet. The server keeps it for the record of this address only. */
export function tellArrival(address: string, how: How) {
  const own = ownBrowser(); if (liveApiMissing || (!own && refused())) return;
  const body = new URLSearchParams({ address, ...(own ? { own: '1' } : { ...start.came, ...(page ? { page } : {}), how }) });
  void fetch(apiUrl('/api/came'), { method: 'POST', keepalive: true, body }).catch(() => undefined);
}
