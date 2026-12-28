import settings from '../config/config.json' with { type: 'json' };
import { parseAbi, type Abi, type Address } from 'viem';
import type { PoolPosition } from '../src/pools.js';
import type { NetworkId, Portfolio } from '../src/types.js';
import { poolPlaces, type WalletMerkl } from '../src/merkl-wallet.js';
import { allPools } from '../src/uniswap.js';
import { nftPlaces } from './liquidity/nft.js';
import { past, type Moment } from './liquidity/past.js';
import { campaignPlaces, type MerklLookup } from './merkl-list.js';
import { networks } from './networks.js';
import { poolContract } from './protocol-descriptions.js';
import { readAll, reader, type Read } from './liquidity/reads.js';
import type { ChainClient } from './rpc.js';
import { uniswapDeployments, v3Deployments } from './uniswap/deployments.js';
/**
 * What the pool positions of a wallet need for their Merkl rewards: how much liquidity shares each reward now, and what Merkl really
 * paid (docs/rewards/merkl-rewards-specification.md, "Pools"). Merkl is asked about a wallet only on networks where it has a pool.
 */
type Obj = Record<string, any>;
const S = settings.merkl, DAY = 86_400, API = 'https://api.merkl.xyz/v4';
const abi = parseAbi(['function liquidity() view returns(uint128)', 'function getLiquidity(bytes32) view returns(uint128)', 'function subscriber(uint256) view returns(address)', 'function pid() view returns(uint256)', 'function balanceOf(address) view returns(uint256)', 'function getPositionLiquidity(uint256) view returns(uint128)']), ask = reader(abi);
const position = (words: string) => reader(parseAbi([`function positions(uint256) view returns(${words})`]) as Abi);
/** Where the liquidity stands in a position contract's answer, in words: Uniswap v3 and its copies, Algebra's, PancakeSwap Infinity. */
const askV3 = position('uint256,uint256,uint256,uint256,uint256,int256,int256,uint256'), askAlgebra = position('uint256,uint256,uint256,uint256,int256,int256,uint256'), askInfinity = position('uint256,uint256,uint256,uint256,uint256,uint256,int256,int256,uint256');
const isAddress = (v: string) => /^0x[\da-f]{40}$/i.test(v), nobody = (v: string) => /^0x0{40}$/i.test(v), low = (v: string) => v.toLowerCase();
interface Held { exchange: string; name: string; p: PoolPosition; places: string[] }
/** One payment programme of a pool, live or ended. */
interface Campaign { from: number; to: number; places: string[]; /** False for points and test coins. */ money: boolean }
export interface MerklPoolOptions { fetcher?: typeof fetch; now?: () => number; past?: typeof past }
export function createMerklPools(options: MerklPoolOptions = {}) {
  const fetcher = options.fetcher ?? fetch, now = options.now ?? Date.now, campaigns = new Map<string, Campaign>();
  async function get(path: string): Promise<unknown> {
    const response = await fetcher(`${API}${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(S.timeoutSeconds * 1000), redirect: 'error', cache: 'no-store' });
    if (!response.ok) throw Error('Merkl did not answer');
    const text = await response.text(); if (text.length > 20_000_000) throw Error('Merkl answer too large');
    return JSON.parse(text);
  }
  /** Places that only the contracts tell: the number of a pool at Convex, and the contract a Uniswap v4 position is signed up with. */
  async function findPlaces(client: ChainClient, network: NetworkId, block: bigint, held: Held[]) {
    const chain = networks[network].id, v4 = uniswapDeployments[network]?.v4Manager;
    const asked = held.flatMap(h => h.p.stakedIn === 'Convex' && isAddress(h.p.id) ? [{ h, read: ask(h.p.id, 'pid') }] : v4 && h.p.tokenId && h.exchange === 'uniswap' && !isAddress(h.p.pool) ? [{ h, read: ask(v4, 'subscriber', [BigInt(h.p.tokenId)]) }] : []);
    const rows = await readAll(client, asked.map(a => a.read), block);
    asked.forEach(({ h }, i) => {
      const v = rows[i], place = typeof v === 'bigint' ? `convex:${chain}:${v}` : typeof v === 'string' && !nobody(v) ? `subscribed:${chain}:${low(v)}:${low(h.p.pool)}` : null;
      if (place) { h.p.merklPlaces = [place]; h.places = poolPlaces(chain, h.p); }
    });
  }
  /** All liquidity at the price of now, for the pools of programmes that pay for fees. */
  async function findActive(client: ChainClient, network: NetworkId, block: bigint, held: Held[]) {
    const read = (h: Held): Read | null => {
      if (isAddress(h.p.pool)) return ask(h.p.pool, 'liquidity');
      const at = h.exchange === 'uniswap' ? uniswapDeployments[network]?.stateView : poolContract(h.exchange, 'infinity', 'poolManager', network);
      return at ? ask(at, 'getLiquidity', [h.p.pool]) : null;
    };
    const asked = held.flatMap(h => { const r = read(h); return r ? [{ h, r }] : []; }), rows = await readAll(client, asked.map(a => a.r), block);
    asked.forEach(({ h }, i) => { if (typeof rows[i] === 'bigint') h.p.activeLiquidity = String(rows[i]); });
  }
  /**
   * What every programme paid each position in the days of its 30-day result. Merkl writes the number of a position into the reason of a
   * payment. A share that is staked is paid by a part of the programme with a number of its own.
   */
  async function findPaid(network: NetworkId, wallet: string, held: Held[], live: Set<string>) {
    const chain = networks[network].id, end = now() / 1000, days = (p: PoolPosition) => p.profit?.days ?? 30;
    type Row = { opportunity: string; campaign: string; reason: string[]; usd: number | null };
    const answer = await get(`/users/${wallet}/rewards?chainId=${chain}`); if (!Array.isArray(answer)) throw Error('Merkl answer');
    const rows = (answer as Obj[]).filter(x => x?.chain?.id === chain).flatMap(x => x.rewards as Obj[]).flatMap((r): Row[] => (r.breakdowns as Obj[]).map(b => {
      const amount = Number(b.amount) + Number(b.pending), price = Number(r.token.price); if (!(amount >= 0)) throw Error('Merkl amount');
      return { opportunity: String(b.opportunityId), campaign: String(b.subCampaignId ?? b.campaignId), reason: String(b.reason).split('_'), usd: !amount ? 0 : price > 0 ? amount / 10 ** Number(r.token.decimals) * price : null };
    }));
    const ids = new Set(held.flatMap(h => h.p.tokenId ?? [])), sum = new Map<string, number>();
    for (const r of rows) if (live.has(r.opportunity) || r.reason.some(x => ids.has(x))) sum.set(r.opportunity, (sum.get(r.opportunity) ?? 0) + (r.usd ?? 0));
    const wanted = [...sum].sort((a, b) => b[1] - a[1]).slice(0, S.poolProgrammes).map(([id]) => id);
    await Promise.all(wanted.filter(id => rows.some(r => r.opportunity === id && !campaigns.has(r.campaign))).map(async id => {
      const list = await get(`/campaigns/?opportunityId=${encodeURIComponent(id)}&items=100`); if (!Array.isArray(list)) throw Error('Merkl campaigns');
      if (campaigns.size > 20_000) campaigns.clear();
      for (const c of list as Obj[]) if (Number(c?.endTimestamp) > Number(c?.startTimestamp)) campaigns.set(String(c.campaignId), { from: Number(c.startTimestamp), to: Number(c.endTimestamp), places: campaignPlaces(c), money: c.rewardToken?.type === 'TOKEN' && c.rewardToken.isTest !== true });
    }));
    for (const h of held) {
      const start = end - days(h.p) * DAY; let usd: number | null = 0, found = false;
      for (const r of rows) {
        const c = campaigns.get(r.campaign); if (!c?.money || c.to <= start || !c.places.some(x => h.places.some(place => x === `${place}|supply`)) || h.p.tokenId && !r.reason.includes(h.p.tokenId)) continue;
        // A programme that began earlier paid evenly over its time, as far as Merkl's answer tells.
        const until = Math.min(end, c.to), part = until > c.from ? (until - Math.max(start, c.from)) / (until - c.from) : 0;
        found = true; usd = usd === null || r.usd === null ? null : usd + r.usd * part;
      }
      if (found) h.p.merklPaid = { usd, days: days(h.p) };
    }
  }
  /** Did the positions have today's size at the start of their result? Read at the same block as the pool was. */
  async function compareSizes(network: NetworkId, wallet: string, block: bigint, held: Held[]) {
    const v4 = uniswapDeployments[network]?.v4Manager, uniswap = v3Deployments[network]?.v3Manager, places = nftPlaces(network), last = (row: unknown) => typeof row === 'bigint' ? row : Array.isArray(row) ? row.at(-1) as bigint : null;
    const read = ({ exchange, name, p }: Held): Read | null => {
      if (!p.tokenId) return isAddress(p.id) ? ask(p.id, 'balanceOf', [wallet]) : null;
      const id = [BigInt(p.tokenId)] as const, place = places.find(x => x.name === name);
      if (exchange === 'uniswap') return isAddress(p.pool) ? uniswap ? askV3(uniswap, 'positions', id) : null : v4 ? ask(v4, 'getPositionLiquidity', id) : null;
      return !place ? null : (place.form === 'infinity' ? askInfinity : place.form === 'algebra' || place.form === 'integral' ? askAlgebra : askV3)(place.manager, 'positions', id);
    };
    const asked = held.flatMap(h => { const r = h.p.merklPaid?.usd && h.p.profit?.startBlock ? read(h) : null; return r ? [{ h, r, days: h.p.profit!.days > 15 ? 30 : h.p.profit!.days > 3 ? 7 : 1 }] : []; });
    await Promise.all([...new Set(asked.map(a => a.days))].map(async days => {
      const list = asked.filter(a => a.days === days);
      for (const fallback of [false, true]) try {
        const moment: Moment | null = await (options.past ?? past)(network, block, days, fallback); if (!moment) continue;
        const rows = await readAll(moment.client, list.map(a => a.r), moment.number);
        list.forEach(({ h }, i) => { const then = last(rows[i]), size = Number(h.p.liquidity); h.p.merklPaid!.sameSize = then !== null && size > 0 && Math.abs(Number(then) - size) <= size * S.poolSameSizePercent / 100; });
        return;
      } catch { /* The second node may know the old block. Without it the payment stays beside the result. */ }
    }));
  }
  /** What Merkl paid the wallet on the last full day in UTC, for each programme. */
  async function findYesterday(network: NetworkId, wallet: string, live: Set<string>): Promise<NonNullable<WalletMerkl['paid']>> {
    const day = new Date(now() - DAY * 1000).toISOString().slice(0, 10), answer = await get(`/users/${wallet}/rewards/earned/opportunities?day=${day}&chainIds=${networks[network].id}`) as Obj;
    return (answer.opportunities as Obj[]).flatMap(o => { const id = String(o.opportunity?.id), usd = Number(o.amountUSD); return live.has(id) && Number.isFinite(usd) ? [{ opportunity: id, day, usd }] : []; });
  }
  /** Adds the facts to the positions and returns what was paid yesterday. Never throws: what is missing stays unknown. */
  return async function addPoolFacts(portfolio: Pick<Portfolio, 'address' | 'uniswap' | 'liquidity'>, network: NetworkId, client: ChainClient, block: bigint, list: MerklLookup): Promise<NonNullable<WalletMerkl['paid']>> {
    const chain = networks[network].id, held = allPools(portfolio).filter(r => r.network === network).flatMap(r => r.positions.map((p): Held => ({ exchange: r.exchange, name: r.name, p, places: poolPlaces(chain, p) })));
    if (!held.length) return [];
    await findPlaces(client, network, block, held).catch(() => {});
    const found = new Map(held.map(h => [h, h.places.flatMap(place => list.at(`${place}|supply`))])), all = [...found.values()].flat(), weighted = new Set(all.filter(p => p.pool).map(p => p.opportunity));
    const [, , paid] = await Promise.all([
      findActive(client, network, block, held.filter(h => found.get(h)!.some(p => p.pool?.fees))).catch(() => {}),
      !held.some(h => h.p.tokenId) && !all.length ? null : findPaid(network, portfolio.address, held, new Set(all.map(p => p.opportunity))).then(() => compareSizes(network, portfolio.address, block, held)).catch(() => { for (const h of held) if (found.get(h)!.length) h.p.merklPaid = { usd: null, days: h.p.profit?.days ?? 30 }; }),
      weighted.size ? findYesterday(network, portfolio.address, weighted).catch(() => []) : [],
    ]);
    return paid;
  };
}
export const addPoolFacts = createMerklPools();
