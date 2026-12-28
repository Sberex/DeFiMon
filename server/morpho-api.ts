import parameters from '../config/config.json' with { type: 'json' };
import { encodeAbiParameters, getAddress, isAddress, keccak256, parseAbiParameters, zeroAddress, type Address, type Hex } from 'viem';
import { MorphoLookupError, morphoNetworkError } from './morpho-errors.js';
/**
 * Morpho's public Read API (REST). It replaced the GraphQL API that Morpho switches off on 2027-01-31.
 * Reference: https://docs.morpho.org/openapi.json, migration notes: docs/lending/morpho-api.md.
 * It is used only to find markets, vaults and positions and for indicative prices; balances are read on chain.
 */
export const MORPHO_API = 'https://api.morpho.org';
type Obj = Record<string, unknown>;
type Params = Record<string, string | number | undefined>;
export interface MorphoTokenInfo { address: Address; name: string; symbol: string; decimals: number }
export interface MorphoMarketInfo { id: Hex; loan: Address; collateral: Address | null; oracle: Address; irm: Address; lltv: bigint }
/** A debt in shares of the market's debt, so that interest since the last reading does not matter, and its collateral in the coin's smallest unit. */
export interface MorphoLoan { shares: bigint; collateral: bigint }
/** One market of Morpho Midnight that a wallet has something in, and the simple yearly rate that it locked in there. */
export interface MidnightHolding { id: Hex; lockedApr: number | null }
/** Somebody offers to lend: to buy this many units, each of which pays one coin on the last day. The price is between 0 and 1. */
export interface MidnightBid { maker: Address; units: number; price: number }
/** One loan of a Midnight market, in the smallest units of its coins. */
export interface MidnightLoan { debt: bigint; coins: { token: Address; amount: bigint }[] }
export interface MorphoList { rows: Obj[]; complete: boolean }
export const morphoObject = (value: unknown): Obj => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new MorphoLookupError('response');
  return value as Obj;
};
export function morphoAddress(value: unknown): Address {
  if (typeof value !== 'string' || !isAddress(value, { strict: false })) throw new MorphoLookupError('response');
  return getAddress(value.toLowerCase());
}
const marketId = (value: unknown): Hex => {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value)) throw new MorphoLookupError('response');
  return value.toLowerCase() as Hex;
};
export const chunks = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
/** Reads one market row. The ID must be the hash of its own parameters, so a wrong token or oracle cannot pass. */
export function parseMorphoMarket(value: unknown, chainId: number): MorphoMarketInfo {
  const row = morphoObject(value), id = marketId(row.market_id);
  if (row.chain_id !== chainId || typeof row.lltv_wad !== 'string' || !/^\d{1,19}$/.test(row.lltv_wad)) throw new MorphoLookupError('response');
  const loan = morphoAddress(row.loan_token), collateral = row.collateral_token === null ? zeroAddress : morphoAddress(row.collateral_token);
  const oracle = row.oracle_address === null ? zeroAddress : morphoAddress(row.oracle_address), irm = row.irm_address === null ? zeroAddress : morphoAddress(row.irm_address), lltv = BigInt(row.lltv_wad);
  if (keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'), [loan, collateral, oracle, irm, lltv])) !== id) throw new MorphoLookupError('response');
  return { id, loan, collateral: collateral === zeroAddress ? null : collateral, oracle, irm, lltv };
}
/** `e^x` with 18 decimals, as Midnight's contract works it out (TickLib): its result differs from the exact one in the seventh digit. */
function contractExp(x: bigint): bigint {
  if (x < 0n) return 10n ** 36n / contractExp(-x);
  const one = 10n ** 18n, ln2 = 693147180559945309n, q = (x + 322611214989459870n) / ln2, r = x - q * ln2, second = r * r / (2n * one), third = second * r / (3n * one);
  return one + r + second + third << q;
}
/** The price of a unit for a step of Midnight's price scale, `1 ÷ (1 + 1.005^(3372 − step))`, in steps of 0.0000001. */
export function midnightPrice(tick: number): number {
  const halfDown = (n: bigint, d: bigint) => (n + (d - 1n) / 2n) / d;
  return Number(halfDown(halfDown(10n ** 36n, 10n ** 18n + contractExp(4987541511039073n * BigInt(3372 - tick))), 10n ** 11n)) / 1e7;
}
const MINUTE = 60_000, MAX_IN_FLIGHT = parameters.morpho.requestsAtOnce, MAX_CACHED = 5000;
/** Below Morpho's limit of 834 requests in 10 minutes, because crossing it blocks this server for 7 days. */
const BUDGET = parameters.morpho.requestsPerTenMinutes, BUDGET_MS = 10 * MINUTE;
/** Burn addresses hold dust in thousands of vaults, and every vault takes its own requests. All networks together. */
const MAX_HOLDINGS = parameters.morpho.mostHoldings;
/** Morpho needs about 7 seconds for each page of a burn address's vaults. No new page is asked for after this. */
const HOLDINGS_MS = parameters.morpho.holdingsSeconds * 1000;
const amount = (value: unknown) => typeof value === 'string' && /^\d{1,78}$/.test(value) ? BigInt(value) : 0n;
const whole = (value: unknown) => { if (typeof value !== 'string' || !/^\d{1,78}$/.test(value)) throw new MorphoLookupError('response'); return BigInt(value); };
/** Loans and collateral first, then the largest shares, so what is cut off is dust. */
function largestHoldings(list: MorphoList): MorphoList {
  if (list.rows.length <= MAX_HOLDINGS) return list;
  const ranked = list.rows.map(row => ({ row, loan: amount(row.borrow_shares) > 0n || amount(row.collateral_assets) > 0n, shares: amount(row.shares ?? row.supply_shares) }));
  ranked.sort((a, b) => Number(b.loan) - Number(a.loan) || (a.shares === b.shares ? 0 : a.shares > b.shares ? -1 : 1));
  return { rows: ranked.slice(0, MAX_HOLDINGS).map(r => r.row), complete: false };
}
function createMorphoApi(fetcher: typeof fetch) {
  // Morpho blocks an address for 7 days after 834 requests in 10 minutes, so answers are shared for a short time
  // and a refusal pauses every request instead of repeating it.
  const cache = new Map<string, { expires: number; value: Promise<unknown> }>();
  const waiting: (() => void)[] = [];
  const sent: number[] = [];
  let active = 0, pausedUntil = 0;
  function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value as Promise<T>;
    cache.delete(key);
    const entry = { expires: Infinity, value: load() };
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    cache.set(key, entry);
    entry.value.then(() => { entry.expires = Date.now() + ttl; }, () => { if (cache.get(key) === entry) cache.delete(key); });
    return entry.value;
  }
  async function request(path: string, params: Params): Promise<Obj> {
    if (active >= MAX_IN_FLIGHT) await new Promise<void>(resolve => waiting.push(resolve)); else active++;
    try {
      const now = Date.now();
      while (sent.length && sent[0] <= now - BUDGET_MS) sent.shift();
      if (pausedUntil > now || sent.length >= BUDGET) throw new MorphoLookupError('http', { httpStatus: 429 });
      sent.push(now);
      const url = new URL(path, MORPHO_API);
      for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, String(value));
      let response: Response, text: string;
      try { response = await fetcher(url.href, { signal: AbortSignal.timeout(15_000), cache: 'no-store' }); text = await response.text(); } catch (error) { throw morphoNetworkError(error); }
      if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After'));
        pausedUntil = Date.now() + Math.min(Number.isFinite(seconds) && seconds > 0 ? seconds : 30, 600) * 1000;
      }
      // A refused parameter means that Morpho changed the route, not that the wallet is empty.
      if (response.status === 400) throw new MorphoLookupError('schema', { httpStatus: 400 });
      if (!response.ok) throw new MorphoLookupError('http', { httpStatus: response.status });
      if (text.length > 4_000_000) throw new MorphoLookupError('response');
      try { return morphoObject(JSON.parse(text)); } catch { throw new MorphoLookupError('response'); }
    } finally {
      const next = waiting.shift();
      if (next) next(); else active--;
    }
  }
  const get = async (path: string) => morphoObject((await request(path, {})).data);
  /** Follows every page. Later failures keep the earlier rows and mark the list incomplete; a failed first page throws. */
  async function list(path: string, params: Params = {}, options: { maxPages?: number; stopAfterMs?: number; check?: (page: Obj) => void } = {}): Promise<MorphoList> {
    const rows: Obj[] = [], cursors = new Set<string>();
    const stopAt = Date.now() + (options.stopAfterMs ?? Infinity);
    let cursor: string | undefined;
    for (let page = 0; page < (options.maxPages ?? 20) && Date.now() < stopAt; page++) {
      try {
        const body = await request(path, { ...params, cursor });
        options.check?.(body);
        if (!Array.isArray(body.data) || body.cursor !== null && (typeof body.cursor !== 'string' || !body.cursor || cursors.has(body.cursor))) throw new MorphoLookupError('response');
        rows.push(...body.data.map(morphoObject));
        if (body.cursor === null) return { rows, complete: true };
        cursors.add(cursor = body.cursor);
      } catch (error) {
        if (page === 0) throw error;
        return { rows, complete: false };
      }
    }
    return { rows, complete: false };
  }
  /** An unindexed chain gives no rows, which is not an empty wallet: check the chain first. */
  async function requireChain(chainId: number) {
    const ids = await cached('chains', 60 * MINUTE, async () => {
      const { data } = await request('/v0/chains', {});
      if (!Array.isArray(data) || !data.length) throw new MorphoLookupError('response');
      return data.map(row => morphoObject(row).chain_id);
    });
    if (!ids.includes(chainId)) throw new MorphoLookupError('response');
  }
  return {
    list, requireChain,
    /** One lookup covers every chain, so checking a wallet on eight networks asks Morpho once. */
    async positions(kind: 'blue' | 'vaults-v1' | 'vaults-v2', wallet: Address, chainId: number): Promise<MorphoList> {
      await requireChain(chainId);
      const key = wallet.toLowerCase();
      const all = await cached(`positions:${kind}:${key}`, 15_000, async () => largestHoldings(await list(`/v0/${kind}/users/${wallet}/positions`, { limit: 100 }, { stopAfterMs: HOLDINGS_MS, check: page => {
        if (morphoAddress(morphoObject(page.params).user_address).toLowerCase() !== key) throw new MorphoLookupError('response');
      } })));
      return { rows: all.rows.filter(row => row.chain_id === chainId), complete: all.complete };
    },
    /** Market parameters never change, so each market is asked for once. IDs that Morpho does not return are left out. */
    async markets(chainId: number, ids: readonly Hex[]): Promise<Map<string, MorphoMarketInfo>> {
      const found = new Map<string, MorphoMarketInfo>(), missing: string[] = [];
      for (const id of new Set(ids.map(i => i.toLowerCase()))) {
        const hit = cache.get(`market:${chainId}:${id}`);
        if (hit) found.set(id, await hit.value as MorphoMarketInfo); else missing.push(id);
      }
      await Promise.all(chunks(missing, 50).map(async part => {
        const { rows } = await list('/v0/blue/markets', { chain_id: chainId, market_id: part.join(','), limit: 100 });
        for (const row of rows) {
          let market: MorphoMarketInfo;
          try { market = parseMorphoMarket(row, chainId); } catch { continue; }
          if (!part.includes(market.id)) continue;
          found.set(market.id, market);
          void cached(`market:${chainId}:${market.id}`, Infinity, async () => market);
        }
      }));
      return found;
    },
    token: (chainId: number, address: Address): Promise<MorphoTokenInfo> => cached(`token:${chainId}:${address.toLowerCase()}`, 24 * 60 * MINUTE, async () => {
      const t = await get(`/v0/tokens/${chainId}:${address}`), symbol = t.symbol ?? '', name = t.name ?? '';
      if (t.chain_id !== chainId || morphoAddress(t.address).toLowerCase() !== address.toLowerCase() || !Number.isInteger(t.decimals) || Number(t.decimals) < 0 || Number(t.decimals) > 36 || typeof symbol !== 'string' || symbol.length > 128 || typeof name !== 'string') throw new MorphoLookupError('response');
      return { address: morphoAddress(t.address), name: name.slice(0, 256), symbol, decimals: Number(t.decimals) };
    }),
    /** Indicative USD price; null when Morpho has none or the request fails, never an assumed $1. */
    price: (chainId: number, address: Address): Promise<number | null> => cached(`price:${chainId}:${address.toLowerCase()}`, 5 * MINUTE, async () => {
      const p = await get(`/v0/tokens/${chainId}:${address}/price`);
      if (p.chain_id !== chainId || morphoAddress(p.address).toLowerCase() !== address.toLowerCase()) throw new MorphoLookupError('response');
      return typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0 ? p.price : null;
    }).catch(() => null),
    /** The Midnight markets of a wallet on one network, the largest amounts first when there are too many. One lookup covers every network. */
    async midnightPositions(wallet: Address, chainId: number): Promise<{ rows: MidnightHolding[]; complete: boolean }> {
      await requireChain(chainId);
      const all = await cached(`positions:midnight:${wallet.toLowerCase()}`, 15_000, async () => {
        const found = await list(`/v0/midnight/users/${wallet}/positions`, { limit: 100 }, { stopAfterMs: HOLDINGS_MS }), size = (row: Obj) => Number(amount(row.credit) + amount(row.debt));
        for (const row of found.rows) if (morphoAddress(row.user_address).toLowerCase() !== wallet.toLowerCase()) throw new MorphoLookupError('response');
        return found.rows.length <= MAX_HOLDINGS ? found : { rows: [...found.rows].sort((a, b) => size(b) - size(a)).slice(0, MAX_HOLDINGS), complete: false };
      });
      return { complete: all.complete, rows: all.rows.filter(row => row.chain_id === chainId).map(row => ({ id: marketId(row.market_id), lockedApr: typeof row.effective_apr === 'number' && Number.isFinite(row.effective_apr) && row.effective_apr >= 0 ? row.effective_apr : null })) };
    },
    /** Every offer to lend in one Midnight market that can be taken now. */
    midnightBids: (id: Hex): Promise<MidnightBid[]> => cached(`midnight-bids:${id.toLowerCase()}`, MINUTE, async () => {
      const { data } = await request(`/v0/midnight/books/${id}/bids/takeable-offers`, {});
      if (!Array.isArray(data)) throw new MorphoLookupError('response');
      return data.map(value => {
        const row = morphoObject(value), offer = morphoObject(row.offer), tick = offer.tick;
        if (offer.buy !== true || typeof tick !== 'number' || !Number.isInteger(tick) || tick < 0 || tick > 6744) throw new MorphoLookupError('response');
        return { maker: morphoAddress(offer.maker), units: Number(whole(row.units)), price: midnightPrice(tick) };
      });
    }),
    /** Every loan of one Midnight market. Lenders are in the same list, so they are left out here. */
    midnightLoans: (id: Hex): Promise<MidnightLoan[]> => cached(`midnight-loans:${id.toLowerCase()}`, parameters.lending.loansCacheMinutes * MINUTE, async () => {
      const { rows } = await list(`/v0/midnight/markets/${id}/positions`, { limit: 100 }, { maxPages: 10 });
      return rows.flatMap(row => {
        if (marketId(row.market_id).toLowerCase() !== id.toLowerCase() || !Array.isArray(row.collaterals)) throw new MorphoLookupError('response');
        const debt = whole(row.debt); return debt ? [{ debt, coins: row.collaterals.map(value => { const c = morphoObject(value); return { token: morphoAddress(c.token), amount: whole(c.amount) }; }) }] : [];
      });
    }),
    /** One vault by address, listed by Morpho or not. */
    vault: (chainId: number, version: 1 | 2, address: Address): Promise<Obj> => cached(`vault:${chainId}:${version}:${address.toLowerCase()}`, 60 * MINUTE, async () => {
      const v = await get(`/v0/vaults-v${version}/${chainId}:${address}`);
      if (v.chain_id !== chainId || morphoAddress(v.address).toLowerCase() !== address.toLowerCase()) throw new MorphoLookupError('response');
      return v;
    }),
    /** The loans of one market, the largest debt first, also those without any collateral left. */
    loans: (chainId: number, id: Hex): Promise<MorphoLoan[]> => cached(`loans:${chainId}:${id.toLowerCase()}`, parameters.lending.loansCacheMinutes * MINUTE, async () => {
      const { rows } = await list(`/v0/blue/markets/${chainId}:${id}/borrow-positions`, { limit: 1000 }, { maxPages: 3 });
      return rows.map(row => {
        if (row.chain_id !== chainId || marketId(row.market_id).toLowerCase() !== id.toLowerCase()) throw new MorphoLookupError('response');
        return { shares: whole(row.borrow_shares), collateral: whole(row.collateral_assets) };
      });
    }),
    /** Vaults on Morpho's own public list. Morpho leaves out every vault that it has not listed: see morpho-vault-list.ts. */
    listedVaults: (chainId: number, version: 1 | 2): Promise<MorphoList> => cached(`vaults:${chainId}:${version}`, 10 * MINUTE, async () => {
      await requireChain(chainId);
      return list(`/v0/vaults-v${version}`, { chain_ids: chainId, limit: 1000 });
    }),
    /** Markets for a set of tokens on one chain. Morpho's listed markets come first when there are more than `max`. */
    searchMarkets: (chainId: number, filter: { loans?: readonly string[]; collaterals?: readonly string[] }, max: number): Promise<{ ids: Hex[]; complete: boolean }> =>
      cached(`search:${chainId}:${JSON.stringify(filter)}:${max}`, MINUTE, async () => {
        await requireChain(chainId);
        const loans = filter.loans ? chunks(filter.loans, 50) : [undefined], collaterals = filter.collaterals ? chunks(filter.collaterals, 50) : [undefined];
        const ids = new Set<Hex>();
        let complete = true;
        for (const listed of ['true', undefined]) for (const loan of loans) for (const collateral of collaterals) {
          const page = await list('/v0/blue/markets', { chain_id: chainId, loan_token: loan?.map(a => `${chainId}:${a}`).join(','), collateral_tokens: collateral?.join(','), listed, limit: 1000 }, { maxPages: Math.ceil(max / 1000) });
          for (const row of page.rows) if (row.chain_id === chainId) ids.add(marketId(row.market_id));
          complete &&= page.complete;
        }
        return { ids: [...ids].slice(0, max), complete: complete && ids.size <= max };
      }),
    /** Markets on Morpho's own list. Morpho puts a market there after it has checked the collateral and the price source. */
    listedMarkets: (chainId: number): Promise<Set<string>> => cached(`listed-markets:${chainId}`, 10 * MINUTE, async () => {
      await requireChain(chainId);
      const { rows, complete } = await list('/v0/blue/markets', { chain_id: chainId, listed: 'true', limit: 1000 });
      if (!complete) throw new MorphoLookupError('response');
      return new Set(rows.filter(row => row.chain_id === chainId).map(row => marketId(row.market_id).toLowerCase()));
    }),
  };
}
export type MorphoApi = ReturnType<typeof createMorphoApi>;
const clients = new WeakMap<typeof fetch, MorphoApi>();
/** The same fetch function always shares one client, so its short-lived answers and pauses apply to every reader. */
export function morphoApi(fetcher: typeof fetch = fetch): MorphoApi {
  let api = clients.get(fetcher);
  if (!api) clients.set(fetcher, api = createMorphoApi(fetcher));
  return api;
}
