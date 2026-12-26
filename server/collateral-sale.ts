import parameters from '../config/config.json' with { type: 'json' };
import { formatUnits, parseAbi, parseUnits, type Address } from 'viem';
import { lendingLimits as limits } from '../src/app-config.js';
import type { ExitReading } from '../src/exits.js';
import type { NetworkId } from '../src/types.js';
import { exitService, type ExitQuery } from './exits.js';
import type { ChainClient } from './rpc.js';
/**
 * What an amount of collateral really brings today: a sale of all of it on the exchanges, with the price drop that the sale
 * itself causes, or a redemption at its issuer. A price source is no buyer, so neither the lender's price nor a price list is
 * used here (DeFiMon Manifest rules 51 and 88).
 */
const abi = parseAbi(['function asset() view returns (address)', 'function decimals() view returns (uint8)', 'function convertToAssets(uint256) view returns (uint256)']);
export type RunExits = (queries: ExitQuery[]) => Promise<ExitReading[]>;
export interface CollateralSale {
  /** Dollars for the whole amount on the exchanges, here or on another network. Null when that is not known, 0 when nobody buys it. */ exchange: number | null;
  /** Dollars that a redemption leads to, when the coin is a vault share. Null when it is none, or when that is not known. */ issuer: number | null;
  /** The redemption pays after this many days. */ days?: number; /** A step could not be tested, so more may be possible. */ unsure: boolean;
}
const paid = (r: ExitReading | undefined) => Math.max(r?.sale.usd ?? 0, r?.elsewhere?.usd ?? 0), untested = (r: ExitReading | undefined) => !r || r.sale.state === 'unknown';
/** `loan.usd`: the price of one coin of the loan. `enough`: with this many dollars from the exchanges the issuer is not asked. */
export async function sellCollateral(runExits: RunExits, client: ChainClient, network: NetworkId, holder: Address, token: string, coins: number, loan: { token: string; usd: number }, enough = Infinity): Promise<CollateralSale> {
  const into = loan.token.toLowerCase(), ask = async (coin: string, amount: number) => (await runExits([{ network, token: coin.toLowerCase(), amount, inVault: false, holders: [holder], into }]))[0];
  if (token.toLowerCase() === into) return { exchange: coins * loan.usd, issuer: null, unsure: false };
  const reading = await ask(token, coins), exchange = reading?.sale.state === 'dollars' ? coins : untested(reading) && !paid(reading) ? null : paid(reading), redemption = reading?.redemption;
  if (exchange !== null && exchange >= enough || redemption?.state !== 'open' && redemption?.state !== 'part' && redemption?.state !== 'wait') return { exchange, issuer: null, unsure: untested(reading) };
  try {
    const read = <T,>(functionName: string, args: unknown[] = [], address = token as Address) => client.readContract({ address, abi, functionName, args } as never) as Promise<T>;
    const [asset, places] = await Promise.all([read<Address>('asset'), read<number>('decimals')]), decimals = await read<number>('decimals', [], asset);
    const amount = Number(formatUnits(await read<bigint>('convertToAssets', [parseUnits(coins.toFixed(Math.min(places, 18)), places)]), decimals)) * Math.min(1, (redemption.amount ?? 0) / coins);
    // What the issuer pays in has to be worth something too.
    const next = asset.toLowerCase() === into ? null : await ask(asset, amount);
    return { exchange, issuer: next === null ? amount * loan.usd : next?.sale.state === 'dollars' ? amount : untested(next) && !paid(next) ? null : paid(next), ...(redemption.state === 'wait' ? { days: redemption.days } : {}), unsure: untested(reading) || next !== null && untested(next) };
  } catch { return { exchange, issuer: null, unsure: true }; }
}

/** The dollars a sale brings by the better way, 0 when nobody pays anything, or null when that is not known. */
export type Sell = (client: ChainClient, network: NetworkId, holder: Address, token: string, coins: number, loan: { token: string; usd: number }) => Promise<number | null>;
const rounded = (n: number) => Number(n.toPrecision(2)), MINUTE = 60_000, LAST_ANSWER = 24 * 60 * MINUTE;
/** Keeps an answer for `lending.saleCacheMinutes`. When the exchanges can't be asked again, the last answer of the same day stays. */
export function collateralSeller(runExits: RunExits = exitService(), now: () => number = Date.now): Sell {
  const saved = new Map<string, { until: number; answer: Promise<number | null>; known?: { at: number; usd: number } }>();
  return async (client, network, holder, token, coins, loan) => {
    // Two figures, so that interest since the last question does not ask again.
    const asked = rounded(coins); if (!(asked > 0)) return 0;
    const key = [network, token, loan.token, asked].join('|').toLowerCase(), old = saved.get(key);
    for (const [k, s] of saved) if (s.until < now() && (s.known?.at ?? 0) < now() - LAST_ANSWER) saved.delete(k);
    let entry = old;
    if (!entry || entry.until < now()) {
      const known = old?.known, late = new Promise<null>(done => { setTimeout(done, parameters.lending.testSeconds * 1000, null).unref?.(); });
      const run = sellCollateral(runExits, client, network, holder, token, asked, loan).then(s => s.exchange === null && s.issuer === null || s.unsure && !Math.max(s.exchange ?? 0, s.issuer ?? 0) ? null : Math.max(s.exchange ?? 0, s.issuer ?? 0)).catch(() => null);
      entry = { until: Infinity, answer: Promise.race([run, late]), ...(known ? { known } : {}) }; saved.set(key, entry);
      const own = entry; own.answer = own.answer.then(usd => { if (usd !== null) own.known = { at: now(), usd }; own.until = now() + (usd === null ? 1 : limits.saleCacheMinutes) * MINUTE; return usd ?? (own.known && own.known.at >= now() - LAST_ANSWER ? own.known.usd : null); });
    }
    const usd = await entry.answer; return usd === null ? null : usd * coins / asked;
  };
}
/** One memory for all readers. */
export const sellOnExchanges = collateralSeller();
