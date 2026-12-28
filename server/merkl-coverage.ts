import settings from '../config/config.json' with { type: 'json' };
import { applyMerklApr } from '../src/merkl-rates.js';
import { chainOfNumber, merklUnknownOn, type MerklLine } from '../src/merkl-wallet.js';
import { networkNames, networkOrder } from '../src/networks.js';
import type { ChainName, MerklRewards, NetworkId, Portfolio } from '../src/types.js';
import type { MerklReading } from './merkl-list.js';
import { readPaid } from './merkl-own.js';
/**
 * The daily check of Merkl rewards (docs/rewards/merkl-rewards-specification.md, "Not missing anything"): how much of the money that
 * Merkl pays goes to places that DeFiMon does not know, and what it does not find in some public test wallets.
 */
interface Missing { type: string; why: string; dailyUsd: number; programmes: { name: string; url: string; chain: ChainName | null; dailyUsd: number }[] }
export interface MerklCoverage { totalUsd: number; missingUsd: number; /** 0 to 100. */ percent: number; kinds: Missing[]; /** Networks whose list could not be read. */ unread: ChainName[] }
export const coverageLimit: number = settings.merkl.unplacedAlertPercent;

export function merklCoverage(lists: Partial<Record<NetworkId, MerklReading>>): MerklCoverage {
  const kinds = new Map<string, Missing>();
  const add = (type: string, why: string, p: { name: string; url: string; chainId: number; dailyUsd: number }) => {
    const kind = kinds.get(`${type}:${why}`) ?? { type, why, dailyUsd: 0, programmes: [] };
    kind.dailyUsd += p.dailyUsd; kind.programmes.push({ name: p.name, url: p.url, chain: chainOfNumber(p.chainId), dailyUsd: p.dailyUsd }); kinds.set(`${type}:${why}`, kind);
  };
  for (const list of Object.values(lists)) {
    const placeless = new Set(list.unplaced.map(p => p.id));
    for (const p of list.unplaced) add(p.type, 'Its place is not known', p);
    // Money that Merkl shows at two levels is in the total once, at the upper one.
    for (const p of list.programmes) if (p.access === 'unknown' && !p.above.length && !placeless.has(p.id)) add('Known place', p.why ?? 'Its condition is not known', p);
  }
  const all = [...kinds.values()].sort((a, b) => b.dailyUsd - a.dailyUsd);
  const totalUsd = Object.values(lists).reduce((sum, l) => sum + l.dailyUsd, 0), missingUsd = all.reduce((sum, k) => sum + k.dailyUsd, 0);
  for (const k of all) k.programmes.sort((a, b) => b.dailyUsd - a.dailyUsd);
  return { totalUsd, missingUsd, percent: totalUsd > 0 ? missingUsd / totalUsd * 100 : 0, kinds: all, unread: networkOrder.filter(n => !lists[n]).map(n => networkNames[n]) };
}

export interface PaidReward { id: string; name: string; usd: number }
/** What Merkl paid a wallet on one network on a whole day. Points and tiny amounts are left out. */
export const paidOn = async (day: string, wallet: string, chainId: number, fetcher: typeof fetch = fetch): Promise<PaidReward[]> =>
  (await readPaid(day, wallet, [chainId], fetcher)).filter(r => r.usd >= settings.merkl.dailyCheckLeastUsd);
export interface CheckedWallet { address: string; chain: ChainName; /** Dollars a day that DeFiMon counts too. Null when the wallet or Merkl's list could not be read. */ foundUsd: number | null; found: number; missed: (PaidReward & { why: string })[] }
/** The amount stands beside it already, so the page's longer sentence about it is not repeated. */
const whyMissed = (line?: MerklLine) => !line ? 'The programme has ended, or its place is not known' : line.elsewhere ? 'No position was found' : line.reason ?? 'It is not counted';
/** What Merkl paid this wallet on one network yesterday, against the programmes that DeFiMon counts now. */
export function checkedWallet(portfolio: Portfolio, rewards: MerklRewards, chain: ChainName, paid: PaidReward[]): CheckedWallet {
  if (rewards.aprStatus !== 'ok' || !portfolio.merkl || merklUnknownOn(portfolio).includes(chain)) return { address: portfolio.address, chain, foundUsd: null, found: 0, missed: [] };
  const lines = new Map(applyMerklApr(portfolio, rewards).lines.map(l => [l.id, l])), counted = new Set([...lines.values()].filter(l => l.positions).map(l => l.id));
  // Merkl names the upper level of a reward that it shows at two. DeFiMon counts the lower one, and it is the same money.
  for (const p of portfolio.merkl.programmes) if (counted.has(p.opportunity)) for (const id of p.aboveOpportunities) counted.add(id);
  const found = paid.filter(p => counted.has(p.id));
  const missed = paid.filter(p => !found.includes(p)).map(p => ({ ...p, why: whyMissed(lines.get(p.id)) }));
  return { address: portfolio.address, chain, foundUsd: found.reduce((sum, p) => sum + p.usd, 0), found: found.length, missed };
}
/** The wallets of one day: some at a time, so that all have their turn. */
export const walletsOfDay = <T>(all: readonly T[], day: number, most: number = settings.merkl.dailyCheckWallets): T[] => Array.from({ length: Math.min(most, all.length) }, (_, i) => all[(day * most + i) % all.length]!);

const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
/** Names are written by strangers, so only letters, digits and plain punctuation go into the text. */
const plain = (text: string) => text.replace(/[^\p{L}\p{N} .,:;%+/()’'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
const link = (name: string, url?: string) => url?.startsWith('https://app.merkl.xyz/') && /^[\w:/.%-]+$/.test(url) ? `[${plain(name)}](${url})` : plain(name);
const MOST_NAMED = 5;
export function coverageText(c: MerklCoverage, wallets: CheckedWallet[] = [], limit = coverageLimit): string {
  const row = (k: Missing) => {
    const names = k.programmes.slice(0, MOST_NAMED).map(p => `${link(p.name, p.url)} on ${p.chain ?? 'another network'}`), more = k.programmes.length - MOST_NAMED;
    return `| ${plain(k.type.replaceAll('_', ' '))} | ${plain(k.why)} | ${dollars(k.dailyUsd)} | ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''} |`;
  };
  const wallet = (w: CheckedWallet) => {
    const missed = w.missed.map(m => `${link(m.name, `https://app.merkl.xyz/opportunities/${m.id}`)}, ${dollars(m.usd)} (${plain(m.why)})`).join('; '), name = `${w.address.slice(0, 6)}…${w.address.slice(-4)} on ${w.chain}`;
    return w.foundUsd === null ? `- ${name}: could not be checked` : `- ${name}: ${w.found} found, ${dollars(w.foundUsd)} that day. ${w.missed.length ? `${w.missed.length} not found: ${missed}` : 'Nothing is missing'}`;
  };
  return [
    `Merkl pays ${dollars(c.totalUsd)} a day on the networks that DeFiMon reads. For ${dollars(c.missingUsd)} of it, or ${c.percent.toFixed(1)}%, DeFiMon does not know the place or the condition, so these rewards are missing in rates and wallets. The limit is ${limit}%.`,
    ...(c.unread.length ? [`The list could not be read for ${c.unread.join(', ')}.`] : []),
    ...(c.kinds.length ? [['| Kind | Reason | Paid a day | Programmes |', '| --- | --- | --- | --- |', ...c.kinds.map(row)].join('\n'), 'A new kind needs one line in `server/merkl-list.ts` that says which field holds the address. Rewards at a protocol that DeFiMon does not read can stay as they are.'] : []),
    ...(wallets.length ? [`**Public test wallets of today, against what Merkl paid them yesterday**\n\n${wallets.map(wallet).join('\n')}`] : []),
  ].join('\n\n');
}

const MARK = '<!-- merkl-coverage -->';
interface ReportOptions { token: string; repository: string; fetcher?: typeof fetch; limit?: number }
/** One issue at a time: opened above the limit, kept up to date while it stays above, closed when it is below again. */
export async function reportCoverage(c: MerklCoverage, text: string, { token, repository, fetcher = fetch, limit = coverageLimit }: ReportOptions): Promise<'opened' | 'updated' | 'closed' | 'nothing'> {
  const ask = async (path: string, method = 'GET', body?: object) => {
    const response = await fetcher(`https://api.github.com/repos/${repository}/issues${path}`, { method, signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.json();
  };
  const all = await ask('?state=open&creator=github-actions%5Bbot%5D&per_page=100') as { number: number; body?: string | null; pull_request?: object }[];
  const open = all.find(i => !i.pull_request && i.body?.includes(MARK)), body = `${text}\n\n${MARK}`;
  if (c.percent > limit) {
    if (open) { await ask(`/${open.number}`, 'PATCH', { body }); return 'updated'; }
    await ask('', 'POST', { title: `DeFiMon misses ${c.percent.toFixed(0)}% of the money that Merkl pays`, body }); return 'opened';
  }
  // A network without an answer can hide what was missing, so it closes nothing.
  if (!open || c.unread.length) return 'nothing';
  await ask(`/${open.number}`, 'PATCH', { body, state: 'closed', state_reason: 'completed' }); return 'closed';
}
