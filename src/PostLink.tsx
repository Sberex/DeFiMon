import { useState } from 'react';
import { MARKET_OUTLOOK } from './market-report';
import { SITE } from './site';
import { usagePages, type UsagePage } from './usage';
import { firstSection, routeSections } from './wallet-route';
/** Where a link can be posted: the word in the link, its name for people, and the kind of place as Google Analytics calls it. */
const PLACES = [['x', 'X', 'social'], ['reddit', 'Reddit', 'social'], ['telegram', 'Telegram', 'social'], ['discord', 'Discord', 'social'], ['linkedin', 'LinkedIn', 'social'], ['youtube', 'YouTube', 'social'], ['farcaster', 'Farcaster', 'social'], ['github', 'GitHub', 'referral'], ['email', 'Email', 'email'], ['', 'Somewhere else', 'referral']] as const;
const PAGES: readonly UsagePage[] = [MARKET_OUTLOOK, ...routeSections];
/** A word as it stands in a link: small letters and numbers with dashes between them. */
const slug = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40);
export function postLink(page: UsagePage, source: string, medium: string, campaign: string) {
  const url = new URL(page === MARKET_OUTLOOK ? `/${MARKET_OUTLOOK}` : '/', SITE); if (page !== MARKET_OUTLOOK && page !== firstSection) url.searchParams.set('section', page);
  url.searchParams.set('utm_source', slug(source) || 'other'); url.searchParams.set('utm_medium', medium); if (slug(campaign)) url.searchParams.set('utm_campaign', slug(campaign)); return url.href;
}
/** On /admin: makes a link whose visits and wallets are counted on their own. */
export function PostLink() {
  const [page, setPage] = useState<UsagePage>(MARKET_OUTLOOK), [place, setPlace] = useState('x'), [other, setOther] = useState(''), [name, setName] = useState(''), [copied, setCopied] = useState('');
  const link = postLink(page, place || other, PLACES.find(([id]) => id === place)![2], name), change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setCopied(''); };
  return <><div className="admin-filters"><label>Page it opens<select value={page} onChange={e => change(setPage)(e.target.value as UsagePage)}>{PAGES.map(p => <option key={p} value={p}>{usagePages[p]}</option>)}</select></label>
    <label>Where you post it<select value={place} onChange={e => change(setPlace)(e.target.value)}>{PLACES.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>
    {!place && <label>Name of the place<input value={other} onChange={e => change(setOther)(e.target.value)} placeholder="crypto-forum" /></label>}
    <label>Name of the post<input value={name} onChange={e => change(setName)(e.target.value)} placeholder="2027 report" /></label></div>
    <p className="admin-link"><code>{link}</code><button type="button" className="secondary" onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied('Copied'), () => setCopied('Select the link and copy it')); }}>Copy the link</button><span role="status">{copied}</span></p></>;
}
