import parameters from '../../config/config.json' with { type: 'json' };
import { createPublicClient, custom } from 'viem';
import type { NetworkId, Position } from '../../src/types.js';
import { isNetworkId } from '../../src/networks.js';
import { rateAfter, type LoanRateModel } from '../../src/loan-rate.js';
import { AAVE_HORIZON } from '../deployments/aave-horizon.js';
import { LIDO_LEND } from '../deployments/lido-lend.js';
import { listaDeployments } from '../deployments/lista.js';
import { SPARK_LEND } from '../deployments/spark.js';
import { networks } from '../networks.js';
import { readPools } from '../position-pools.js';
import { viemChains, type ChainClient } from '../rpc.js';
import type { PriceBook } from './prices.js';
import { monthOf, type RebuildResult } from './rebuild.js';
import type { Rpc } from './rpc.js';
import { holdingKey, ownRateKey } from './types.js';
/**
 * Why loan interest changed (DeFiMon Manifest, part "Loan rates that move"): how much of a change in a loan's rate the
 * wallet made itself by borrowing more or less than in the month before. The pool is read as it was at both ends of the
 * month; its rate rule then says what it would have charged with the loan of the month before. An estimate: a month has
 * many moments, and this looks at two of them.
 */
const LEAST_USD = parameters.manifest.interestChangeUsd;
export interface PastLoan { location: string; token: string; /** Where an Aave v4 or Euler loan comes from: `aave4hub:hub:asset` or `euler:vault`. */ link?: string }
const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** The loan in the shape the pool reader knows from a wallet check. Null for lenders it can't read. */
function positionOf(network: NetworkId, { location, token, link }: PastLoan, mainPool: string | null): { protocol: string; position: Position } | null {
  const [kind, first, second] = location.split(':');
  const loan = (protocol: string, id: string, more: Partial<Position> = {}, v4Reserves?: Position['assets'][number]['v4Reserves']) => ({ protocol, position: { id, label: '', suppliedUsd: null, debtUsd: null, healthFactor: null, risk: 'unknown', notes: [], assets: [{ address: token, symbol: '', supplied: 0, borrowed: 1, priceUsd: null, collateral: false, ...(v4Reserves ? { v4Reserves } : {}) }], ...more } as Position });
  if (/^fluid-nft-\d+$/.test(location)) return loan('fluid', location);
  if (!first) return null;
  if (kind === 'aave3') return same(first, SPARK_LEND.pool) ? loan('spark', 'spark-main', { marketAddress: first }) : same(first, AAVE_HORIZON.pool) ? loan('aave-v3', 'aave-horizon-main', { marketAddress: first }) : same(first, mainPool ?? undefined) ? loan('aave-v3', 'aave-v3-main', { marketAddress: first }) : null;
  if (kind === 'morpho') { const at = same(first, listaDeployments[network]?.core) ? 'lista' : network === 'ethereum' && same(first, LIDO_LEND.core) ? 'lido-lend' : same(first, networks[network].morphoBlue) ? 'morpho' : null; return at && loan(at, `${at}-market-${second}`); }
  if (kind === 'comet') return loan('compound', first, { marketAddress: first });
  if (kind === 'curve-loan') return loan('curve-llamalend', location.replace(':', '-'));
  const [from, a, b] = (link ?? '').split(':');
  if (kind === 'aave4' && from === 'aave4hub' && a && b) return loan('aave-v4', `aave-v4-${first}`, {}, [{ hub: a, assetId: b, supplied: 0, borrowed: 1 }]);
  if (kind === 'euler' && from === 'euler' && a) return loan('euler', `euler-${first}-${a}`, { marketAddress: a, receiptTokens: [a] });
  return null;
}
/** The rate rules of these loans' pools as they were at one past block, by `location|token`. What can't be read is left out. */
export async function pastPools(client: ChainClient, network: NetworkId, block: number, loans: PastLoan[], mainPool: string | null): Promise<Map<string, LoanRateModel>> {
  const out = new Map<string, LoanRateModel>();
  await Promise.all(loans.map(async loan => {
    const found = positionOf(network, loan, mainPool); if (!found) return;
    const facts = await readPools(client, network, BigInt(block), [{ id: found.protocol, name: '', status: 'ok', coverage: '', positions: [found.position] }], null);
    for (const { loanRate } of facts.values()) if (loanRate) out.set(`${loan.location}|${loan.token}`, loanRate);
  }));
  return out;
}
/** A client for the pool reader that asks the rebuild's own node, so answers about past blocks are kept for the next rebuild. */
export const pastClient = (network: NetworkId, rpc: Rpc) => createPublicClient({ chain: viemChains[network], transport: custom({ request: ({ method, params }: { method: string; params?: unknown }) => rpc.call(method, (params as unknown[] | undefined) ?? []) }, { retryCount: 0 }), batch: { multicall: true } }) as unknown as ChainClient;

/**
 * The change in the rate that a loan of `now` coins instead of `before` made, when the pool holds `held` of them. Null where
 * one of the two would not fit into the pool: its lenders have left since, and what it would have charged can't be told.
 */
export function ownRate(model: LoanRateModel, before: number, now: number, held: number): number | null {
  if (Math.max(before, now) - held > Math.max(0, model.supplied - model.borrowed)) return null;
  const at = (loan: number) => rateAfter(model.today, model, loan - held), was = at(before), is = at(now);
  return was === null || is === null ? null : is - was;
}
export interface OwnBorrowingInput {
  results: RebuildResult[]; boundaries: number[]; anchorTime: number; prices: Pick<PriceBook, 'price'>;
  /** The last block before a month start, or the one of the closing time. */ blockAt: (network: NetworkId, time: number) => number | undefined;
  link: (key: string) => string | undefined; pools: (network: NetworkId, block: number, loans: PastLoan[]) => Promise<Map<string, LoanRateModel>>;
}
/** Points of the yearly rate (as a fraction) for every loan that was there in both months and changed; null when its pool could not be read. */
export async function ownBorrowing({ results, boundaries, anchorTime, prices, blockAt, link, pools }: OwnBorrowingInput): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>(), months = boundaries.map((from, i) => ({ month: monthOf(from), from, to: boundaries[i + 1] ?? anchorTime }));
  await Promise.all(results.map(async r => {
    const network = r.network; if (!isNetworkId(network)) return;
    /** The average loan of a month, in coins. */
    const average = new Map<string, number>(), key = (month: string, u: { location: string; token: string }) => `${month}|${u.location}|${u.token}`;
    for (const u of r.usage) { const m = months.find(x => x.month === u.month), p = m && prices.price(network, u.token, (m.from + m.to) / 2); if (m && p && u.usdSeconds < 0) average.set(key(u.month, u), -u.usdSeconds / Math.max(1, m.to - m.from) / p); }
    const changed = months.slice(1).flatMap((m, i) => r.usage.filter(u => u.month === m.month && u.usdSeconds < 0).flatMap(u => {
      const now = average.get(key(m.month, u)), before = average.get(key(months[i]!.month, u)), p = prices.price(network, u.token, m.to); if (!now || !before || !p) return [];
      return Math.abs(now - before) * p < LEAST_USD ? (out.set(ownRateKey(m.month, network, u.location, u.token), 0), []) : [{ m, now, before, location: u.location, token: u.token, link: link(holdingKey(network, u.location, u.token)) }];
    }));
    // The end of one month is the start of the next: each pool is read once for both.
    const reads = new Map<number, Promise<Map<string, LoanRateModel>>>();
    for (const time of new Set(changed.flatMap(c => [c.m.from, c.m.to]))) {
      const block = blockAt(network, time), loans = new Map(changed.filter(c => c.m.from === time || c.m.to === time).map(({ location, token, link }) => [`${location}|${token}`, { location, token, link }]));
      reads.set(time, block === undefined ? Promise.resolve(new Map()) : pools(network, block, [...loans.values()]).catch(() => new Map()));
    }
    await Promise.all(changed.map(async c => {
      const moments = (await Promise.all([c.m.from, c.m.to].map(async time => {
        const model = (await reads.get(time)!).get(`${c.location}|${c.token}`), held = r.snapshots.find(s => s.time === time)?.holdings[holdingKey(network, c.location, c.token)] ?? 0;
        return model ? ownRate(model, c.before, c.now, Math.max(0, -held)) : null;
      }))).filter(v => v !== null);
      out.set(ownRateKey(c.m.month, network, c.location, c.token), moments.length ? moments.reduce((s, v) => s + v, 0) / moments.length : null);
    }));
  }));
  return out;
}
