import parameters from '../config/config.json' with { type: 'json' };
import type { AdminUsage, AdminWallet } from './admin';
import { howNames, placeName, wayName } from './arrival';
import { MARKET_OUTLOOK } from './market-report';
import type { FirstSeen } from './wallet-history';
import { addDay, emptyDay, gmtDay, ownWork, peopleSources, pluginTools, sourceNames, usagePages, type Counts, type UsageDay } from './usage';
/** The figures of the admin page, worked out from what the server sends (docs/website/admin.md). */
const DAY = 86_400_000, NOTED = '2026-12-29';
export type Row = { name: string; n: number };
export const ranked = (counts: Counts, names: Record<string, string> = {}): Row[] => Object.entries(counts).map(([name, n]) => ({ name: names[name] ?? name, n })).filter(r => r.n > 0).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
const sum = (counts: Counts, names: readonly string[]) => names.reduce((n, name) => n + (counts[name] ?? 0), 0);
/** The days of a period that ends today (GMT), oldest first. `back`: how many periods earlier. */
export const daysOf = (now: number, period: number, back = 0) => Array.from({ length: period }, (_, i) => gmtDay(now - (period * (back + 1) - 1 - i) * DAY));
export const isOurs = (w: AdminWallet) => w.firstSeen ? ownWork.has(w.firstSeen.from) && !lastByPeople(w) : !!w.checkedFrom && !lastByPeople(w);
/** The latest check by somebody who was not one of our tests. */
export const lastByPeople = (w: AdminWallet): string | null => peopleSources.map(s => w.checkedFrom?.[s]).filter(at => at !== undefined).sort().at(-1) ?? null;

/** The lists of the tab Wallets that are not about one source. */
export const walletLists = {
  people: (w: AdminWallet) => !!lastByPeople(w) || (!!w.firstSeen && !ownWork.has(w.firstSeen.from)), ours: isOurs, history: (w: AdminWallet) => !!w.history, signed: (w: AdminWallet) => !!w.signedInAt, closed: (w: AdminWallet) => !!w.closed, alerts: (w: AdminWallet) => !!w.alerts, all: (_w: AdminWallet) => true,
} as const satisfies Record<string, (w: AdminWallet) => boolean>;

const pageNames: Record<string, string> = { ...usagePages, /* A public page until 1 January 2027. */ protocols: 'Unsupported protocols' };
/** Adds up under the names people see: `t.co` and `x.com` are both X. A name that stands already for people stays as it is. */
const named = (counts: Counts, name: (key: string) => string): Counts => Object.entries(counts).reduce<Counts>((all, [key, n]) => { const to = name(key); all[to] = (all[to] ?? 0) + n; return all; }, {});
const byWebsite = (from: FirstSeen['from']) => from === 'web' || from === MARKET_OUTLOOK;
/** What brought a new wallet, in the same words as its visit, so that the two can stand in one row. */
export const broughtBy = (f: FirstSeen): string => byWebsite(f.from) ? f.came ? wayName(f.came) : 'Website, not known how' : f.from === 'other' && f.came?.app ? `${sourceNames.other} · ${f.came.app}` : f.from === 'claude' || f.from === 'chatgpt' ? `${sourceNames[f.from]} plugin` : sourceNames[f.from];
/** The rest that is known about it, for a second line. */
export const moreAbout = ({ came: c, from }: FirstSeen): string => c ? [[c.medium, c.content, c.term].filter(Boolean).join(', '), c.source && c.site && placeName(c.site) !== placeName(c.source) ? `from ${placeName(c.site)}` : '', c.app && (c.source || c.site) ? `in ${c.app}` : from === 'claude' || from === 'chatgpt' ? c.app : '', c.landing && `first page: ${pageNames[c.landing] ?? c.landing}`, c.page && c.page !== c.landing ? `address given on: ${pageNames[c.page] ?? c.page}` : '', c.how && howNames[c.how], c.tool && (pluginTools[c.tool] ?? c.tool)].filter(Boolean).join(' · ') : '';
/** One row of "What brings people". `visits`: null where DeFiMon is asked by a program and nobody opens the website. */
export interface WayRow { name: string; visits: number | null; wallets: number; /** Checked by people again on a later day. */ back: number; /** Has alerts or the daily History on. */ on: number }
function wayRows(from: Counts, fresh: readonly AdminWallet[]): WayRow[] {
  const rows = new Map<string, WayRow>(), row = (name: string, visits: number | null) => { let r = rows.get(name); if (!r) rows.set(name, r = { name, visits, wallets: 0, back: 0, on: 0 }); return r; };
  for (const [name, n] of Object.entries(from)) row(name, 0).visits = n;
  for (const w of fresh) { const r = row(broughtBy(w.firstSeen!), byWebsite(w.firstSeen!.from) && w.firstSeen!.came ? 0 : null); r.wallets++; if ((lastByPeople(w)?.slice(0, 10) ?? '') > w.firstSeen!.at.slice(0, 10)) r.back++; if (w.history || w.alerts) r.on++; }
  return [...rows.values()].sort((a, b) => b.wallets - a.wallets || (b.visits ?? 0) - (a.visits ?? 0) || a.name.localeCompare(b.name));
}

export interface Figures {
  visits: number; newWallets: number; checked: number; back: number;
  /** Against the period before. Null when that one was not counted in full. */ visitsBefore: number | null; newBefore: number | null; backBefore: number | null;
  perDay: { day: string; n: number }[]; bySource: Row[]; pages: Row[]; from: Row[];
  /** What brought visitors and new wallets, without our own tests. */ ways: WayRow[]; /** First page and way of giving the address, of the new wallets for which it is known. */ landings: Row[]; hows: Row[];
  /** The first day of the period with counts, when it did not begin with one. */ countedFrom: string | null; /** All days of the period together. */ all: UsageDay;
}
export function figures(usage: AdminUsage, wallets: readonly AdminWallet[], period: number, withOurs: boolean, now = Date.parse(usage.at)): Figures {
  const days = daysOf(now, period), earlier = daysOf(now, period, 1), counts = new Map(usage.days.map(d => [d.day, d.counts])), firstCounted = usage.days.find(d => d.counts)?.day ?? null;
  const total = (list: string[]) => list.reduce((all, day) => addDay(all, counts.get(day) ?? emptyDay()), emptyDay()), all = total(days), before = firstCounted && firstCounted <= earlier[0]! ? total(earlier) : null;
  const fresh = (list: string[], ours = withOurs) => wallets.filter(w => { const at = w.firstSeen?.at.slice(0, 10); return at && at >= list[0]! && at <= list.at(-1)! && (ours || !ownWork.has(w.firstSeen!.from)); });
  const now_ = fresh(days), sources: Counts = {}, each = new Map(days.map(day => [day, 0])); for (const w of now_) { sources[w.firstSeen!.from] = (sources[w.firstSeen!.from] ?? 0) + 1; const at = w.firstSeen!.at.slice(0, 10); each.set(at, each.get(at)! + 1); }
  const people = fresh(days, false), led = named(all.from, placeName), count = (key: 'landing' | 'how') => people.reduce<Counts>((n, w) => { const v = w.firstSeen!.came?.[key]; if (v) n[v] = (n[v] ?? 0) + 1; return n; }, {});
  const checked = wallets.filter(w => { const at = withOurs && w.checkedFrom ? Object.values(w.checkedFrom).sort().at(-1) : lastByPeople(w); return !!at && at.slice(0, 10) >= days[0]!; }).length;
  return {
    visits: all.visits, newWallets: now_.length, checked, back: sum(all.back, peopleSources), visitsBefore: before?.visits ?? null, newBefore: earlier[0]! >= NOTED ? fresh(earlier).length : null, backBefore: before ? sum(before.back, peopleSources) : null,
    perDay: [...each].map(([day, n]) => ({ day, n })), bySource: ranked(sources, sourceNames), pages: ranked(all.pages, pageNames), from: ranked(led), ways: wayRows(led, people), landings: ranked(count('landing'), pageNames), hows: ranked(count('how'), howNames), countedFrom: firstCounted && firstCounted > days[0]! ? firstCounted : null, all,
  };
}
export interface FeatureRow { name: string; used: number; busy: number; failed: number; left: number; asked: number; average: number | null; slowest: number | null }
export function featureRows(d: UsageDay): FeatureRow[] {
  return [...new Set([d.used, d.busy, d.failed, d.left].flatMap(c => Object.keys(c)))].map(name => {
    const [used, busy, failed, left] = [d.used, d.busy, d.failed, d.left].map(c => c[name] ?? 0) as [number, number, number, number], t = d.time[name];
    return { name, used, busy, failed, left, asked: used + busy + failed + left, average: t ? t[1] / t[0] : null, slowest: t?.[2] ?? null };
  }).sort((a, b) => b.asked - a.asked || a.name.localeCompare(b.name));
}
const LIMITS = parameters.admin, many = (n: number) => n.toLocaleString('en-US'), percent = (n: number) => `${Math.round(n * 100)}%`;
/** Plain sentences about what people ran into, the worst first. Nothing is said about something that happened only a few times. */
export function standsOut(d: UsageDay): string[] {
  const rows = featureRows(d).filter(r => r.asked >= LIMITS.leastTimes), said: [number, string][] = [], bad = LIMITS.problemPercent / 100;
  for (const r of rows) {
    if (r.failed / r.asked >= bad) said.push([3 + r.failed / r.asked, `${r.name}: no answer ${many(r.failed)} of ${many(r.asked)} times (${percent(r.failed / r.asked)}).`]);
    if (r.busy / r.asked >= bad) said.push([2 + r.busy / r.asked, `${r.name}: refused as busy ${many(r.busy)} of ${many(r.asked)} times. The limit is in Settings, group ${r.name.startsWith('Plugin:') ? 'plugins' : 'server'}.`]);
    if (r.average !== null && r.average >= LIMITS.slowSeconds) said.push([1 + Math.min(r.average / 1000, 0.9), `${r.name}: an answer takes ${Math.round(r.average)} seconds on average, and ${many(r.left)} of ${many(r.asked)} times the visitor left before it.`]);
  }
  const checks = d.used['Wallet check'] ?? 0;
  if (checks >= LIMITS.leastTimes) for (const { name, n } of ranked(d.gaps).slice(0, 3)) if (n / checks >= bad) said.push([1.5 + n / checks / 10, `${name.replace(' · ', ' on ')} could not be read in full in ${many(n)} of ${many(checks)} wallet checks.`]);
  const opened = Object.values(d.pages).reduce((n, x) => n + x, 0), unused = Object.entries(usagePages).filter(([id]) => !['options', 'vault', 'marketoutlook'].includes(id) && !d.pages[id]).map(([, name]) => name);
  if (opened >= LIMITS.leastTimes * 10 && unused.length) said.push([0.5, `Nobody opened ${unused.join(', ')}.`]);
  return said.sort((a, b) => b[0] - a[0]).slice(0, 8).map(([, text]) => text);
}
