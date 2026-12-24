import { encodeAbiParameters, keccak256, parseAbi, zeroAddress, type Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { hookClassOf, type PoolPosition, type PoolReward, type PoolToken } from '../../src/pools.js';
import { networks } from '../networks.js';
import { protocolDescriptions } from '../protocol-descriptions.js';
import type { ChainClient } from '../rpc.js';
import { sub256 } from '../uniswap/math.js';
import { v4ExplorerCandidates, v4TransferCandidates } from '../uniswap/transfers.js';
import type { CatalogNetwork } from './catalog.js';
import { clModel, Q128, v3Model, type RangeOptions } from './range.js';
import { readAll, reader, same, split, whole, type Read } from './reads.js';
import type { FoundPool } from './reader.js';
/**
 * Positions that are an NFT with a price range: every exchange that works like Uniswap v3, and PancakeSwap Infinity. The
 * contracts come from `pools` in config/protocols; the wallet's NFTs are counted and named by the contracts themselves.
 */
type Form = 'v3' | 'infinity';
/** How the position contract of an exchange answers. */
const forms: Record<string, Form> = { 'pancakeswap:v3': 'v3', 'pancakeswap:infinity': 'infinity', 'lista:v3': 'v3' };
interface Place { exchange: string; name: string; form: Form; manager: string; factory?: string; farm?: string; poolManager?: string }
export const nftPlaces = (network: NetworkId): Place[] => protocolDescriptions.flatMap(d => (d.pools ?? []).flatMap(p => {
  const form = forms[`${d.protocol}:${p.id}`], at = (part: string) => p.contracts?.[part]?.[network], manager = at('positions');
  return form && manager && p.networks.includes(network) ? [{ exchange: d.protocol, name: p.name, form, manager, factory: at('factory'), farm: at('farm'), poolManager: at('poolManager') }] : [];
}));
/** The newest NFTs of a wallet in one exchange that are looked at, and the open positions that are valued. */
const MOST_NFTS = 500, MOST_POSITIONS = 100;
const nft = parseAbi(['function balanceOf(address) view returns(uint256)', 'function tokenOfOwnerByIndex(address,uint256) view returns(uint256)', 'function ownerOf(uint256) view returns(address)']);
const manager = parseAbi(['function positions(uint256) view returns(uint96,address,address,address,uint24,int24,int24,uint128,uint256,uint256,uint128,uint128)']);
const factory = parseAbi(['function getPool(address,address,uint24) view returns(address)']);
const farm = parseAbi(['function userPositionInfos(uint256) view returns(uint128,uint128,int24,int24,uint256,uint256,address,uint256,uint256)', 'function pendingCake(uint256) view returns(uint256)', 'function CAKE() view returns(address)', 'function lmPool() view returns(address)', 'function getRewardGrowthInside(int24,int24) view returns(uint256)']);
const infinity = parseAbi(['struct Key { address currency0; address currency1; address hooks; address poolManager; uint24 fee; bytes32 parameters; }', 'function positions(uint256) view returns(Key,int24,int24,uint128,uint256,uint256,address)']);
const coin = parseAbi(['function symbol() view returns(string)', 'function decimals() view returns(uint8)', 'function balanceOf(address) view returns(uint256)']);
const askNft = reader(nft), askManager = reader(manager), askFactory = reader(factory), askFarm = reader(farm), askInfinity = reader(infinity), askCoin = reader(coin);
interface PoolKey { currency0: Address; currency1: Address; hooks: Address; poolManager: Address; fee: number; parameters: `0x${string}` }
export const infinityPoolId = (k: PoolKey) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'bytes32' }], [k.currency0, k.currency1, k.hooks, k.poolManager, k.fee, k.parameters]));
/** PancakeSwap writes a hook's rights into the pool's key. They are Uniswap's rights in the opposite order (Hooks.sol, ICLHooks.sol). */
export const infinityHookRights = (parameters: string) => { const mine = BigInt(parameters); let out = 0; for (let i = 0; i < 14; i++) if (mine >> BigInt(i) & 1n) out |= 1 << 13 - i; return out; };
interface Range { place: Place; id: bigint; tokens: [string, string]; fee: number; lower: number; upper: number; liquidity: bigint; last: [bigint, bigint]; owed: [bigint, bigint]; key?: PoolKey; staked?: { boosted: bigint; pending: bigint | null } }
/** `problems`: what could not be read, by the exchange's name. `small`: exchanges where a position in a pool under the threshold was left out. */
export interface NftResult { found: FoundPool[]; problems: Map<string, string>; small: Set<string> }
const missing = 'Some position NFTs could not be found or read. Their value is unknown and left out.';
/** Infinity's position contract does not list a wallet's NFTs, so indexes propose them and `ownerOf` decides. */
async function infinityIds(client: ChainClient, network: NetworkId, wallet: Address, block: bigint, at: string, count: bigint): Promise<{ ids: bigint[]; complete: boolean }> {
  const mine = new Set<bigint>();
  for (const candidates of [() => v4TransferCandidates(client, wallet, at as Address, block), () => v4ExplorerCandidates(network, wallet, at as Address, block)]) {
    try {
      for await (const ids of candidates()) {
        const owners = await readAll(client, ids.map(id => askNft(at, 'ownerOf', [id])), block);
        ids.forEach((id, i) => { if (typeof owners[i] === 'string' && same(owners[i] as string, wallet)) mine.add(id); });
        if (BigInt(mine.size) >= count || mine.size >= MOST_NFTS) break;
      }
    } catch { /* The other index may know. The count of the contract decides whether anything is missing. */ }
    if (BigInt(mine.size) >= count) break;
  }
  return { ids: [...mine], complete: BigInt(mine.size) >= count };
}
/** All open positions of the wallet in the NFT exchanges of a network, in the wallet and in their farms. */
export async function readNfts(client: ChainClient, wallet: Address, block: bigint, network: NetworkId, catalog: CatalogNetwork | undefined, places = nftPlaces(network)): Promise<NftResult> {
  const problems = new Map<string, string>(), found: FoundPool[] = [], small = new Set<string>(); if (!places.length) return { found, problems, small };
  const run = async (groups: Read[][]) => split(await readAll(client, groups.flat(), block), groups.map(g => g.length));
  // Where the wallet's NFTs can be: with the wallet, or handed to the farm, which keeps its own list of owners.
  const homes = places.flatMap(place => [{ place, at: place.manager, staked: false }, ...(place.farm ? [{ place, at: place.farm, staked: true }] : [])]);
  const counts = (await run(homes.map(h => [askNft(h.at, 'balanceOf', [wallet])]))).map(r => r[0] as bigint | null);
  counts.forEach((n, i) => { if (n === null) problems.set(homes[i].place.name, `${homes[i].place.name} did not say how many positions the wallet has. Refresh to try again.`); });
  const owned = await Promise.all(homes.map(async (h, i) => {
    const n = counts[i] ?? 0n; if (!n) return [];
    if (n > BigInt(MOST_NFTS)) problems.set(h.place.name, `Only the newest ${MOST_NFTS} of ${n} position NFTs were looked at.`);
    if (h.place.form === 'infinity') { const r = await infinityIds(client, network, wallet, block, h.at, n); if (n <= BigInt(MOST_NFTS) && !r.complete) problems.set(h.place.name, missing); return r.ids.slice(0, MOST_NFTS); }
    const ids = await readAll(client, Array.from({ length: Math.min(MOST_NFTS, Number(n)) }, (_, k) => askNft(h.at, 'tokenOfOwnerByIndex', [wallet, n - 1n - BigInt(k)])), block) as (bigint | null)[];
    if (ids.includes(null)) problems.set(h.place.name, missing);
    return ids.filter((x): x is bigint => x !== null);
  }));
  const all = homes.flatMap((h, i) => owned[i].map(id => ({ ...h, id }))); if (!all.length) return { found, problems, small };
  const rows = await run(all.map(x => x.place.form === 'infinity' ? [askInfinity(x.place.manager, 'positions', [x.id])] : [askManager(x.place.manager, 'positions', [x.id]), ...(x.staked ? [askFarm(x.at, 'userPositionInfos', [x.id]), askFarm(x.at, 'pendingCake', [x.id])] : [])]));
  const listed = new Set(Object.values(catalog?.ranges ?? {}).flat());
  const ranges = all.flatMap((x, i): Range[] => {
    const lost = () => { problems.set(x.place.name, missing); return []; };
    if (x.place.form === 'infinity') {
      const r = rows[i][0] as readonly [PoolKey, number, number, bigint, bigint, bigint, string] | null; if (!r) return lost();
      return [{ place: x.place, id: x.id, tokens: [r[0].currency0, r[0].currency1], fee: r[0].fee, lower: r[1], upper: r[2], liquidity: r[3], last: [r[4], r[5]], owed: [0n, 0n], key: r[0] }];
    }
    const [p, info, pending] = rows[i] as [readonly [bigint, string, string, string, number, number, number, bigint, bigint, bigint, bigint, bigint] | null, readonly bigint[] | null, bigint | null];
    if (!p || x.staked && !info) return lost();
    return [{ place: x.place, id: x.id, tokens: [p[2], p[3]], fee: p[4], lower: p[5], upper: p[6], liquidity: p[7], last: [p[8], p[9]], owed: [p[10], p[11]], ...(x.staked ? { staked: { boosted: BigInt(info![1]), pending } } : {}) }];
  }).filter(r => r.liquidity > 0n || r.owed[0] > 0n || r.owed[1] > 0n || !!r.staked?.pending).filter(r => { if (!r.key || listed.has(infinityPoolId(r.key))) return true; small.add(r.place.name); return false; });
  const open = places.flatMap(place => { const list = ranges.filter(r => r.place === place); if (list.length > MOST_POSITIONS) problems.set(place.name, `Only the newest ${MOST_POSITIONS} of ${list.length} open positions are shown.`); return list.slice(0, MOST_POSITIONS); });
  if (!open.length) return { found, problems, small };
  const native = (a: string) => a === zeroAddress, names = [...new Set(open.flatMap(r => r.tokens.map(t => t.toLowerCase())))], farms = [...new Set(open.filter(r => r.staked).map(r => r.place.farm!))];
  const poolKey = (r: Range) => `${r.place.manager}:${r.tokens[0]}:${r.tokens[1]}:${r.fee}`.toLowerCase(), pairs = new Map(open.filter(r => r.place.factory).map(r => [poolKey(r), r]));
  const [facts, addresses, cakes] = await Promise.all([run(names.map(t => native(t) ? [] : [askCoin(t, 'symbol'), askCoin(t, 'decimals')])), run([...pairs.values()].map(r => [askFactory(r.place.factory!, 'getPool', [r.tokens[0], r.tokens[1], r.fee])])), run(farms.map(f => [askFarm(f, 'CAKE')]))]);
  const known = new Map(names.map((t, i) => [t, native(t) ? { symbol: networks[network].nativeSymbol, decimals: 18 } : { symbol: String(facts[i][0] ?? '?').slice(0, 40), decimals: facts[i][1] as number | null }])), pools = new Map([...pairs.keys()].map((k, i) => [k, addresses[i][0] as string | null])), reward = new Map(farms.map((f, i) => [f, cakes[i][0] as string | null]));
  const rewardFacts = await run([...reward.values()].map(t => t ? [askCoin(t, 'symbol'), askCoin(t, 'decimals')] : [])), rewardCoin = new Map([...reward.keys()].map((f, i) => [f, rewardFacts[i]]));
  // What the pool itself holds, for the threshold; and the farm's own counter of rewards for a price range.
  const keys = [...pairs.entries()].filter(([k]) => pools.get(k)), inside = await run(keys.map(([k, r]) => [...r.tokens.map(t => askCoin(t, 'balanceOf', [pools.get(k)!])), askFarm(pools.get(k)!, 'lmPool')])), poolHas = new Map(keys.map(([k], i) => [k, inside[i]]));
  for (const r of open) {
    const { place } = r, info = r.tokens.map(t => known.get(t.toLowerCase())!), pool = r.key ? infinityPoolId(r.key) : pools.get(poolKey(r));
    if (!pool || pool === zeroAddress || info.some(k => typeof k.decimals !== 'number' || k.decimals > 36)) { problems.set(place.name, missing); continue; }
    const tokens = r.tokens.map((address, i): PoolToken => ({ address: address.toLowerCase(), symbol: info[i].symbol, decimals: info[i].decimals!, balance: 0, fees: 0, priceUsd: null, valueUsd: null, feesUsd: null }));
    const paid = r.staked ? reward.get(place.farm!) : null, paidFacts = r.staked ? rewardCoin.get(place.farm!)! : [], rewards: PoolReward[] = paid && typeof paidFacts[1] === 'number' ? [{ address: paid.toLowerCase(), symbol: String(paidFacts[0] ?? 'CAKE').slice(0, 40), amount: r.staked!.pending === null ? null : whole(r.staked!.pending, paidFacts[1]), priceUsd: null, valueUsd: null }] : [];
    const rights = r.key && !native(r.key.hooks) ? infinityHookRights(r.key.parameters) : null;
    const position: PoolPosition = {
      id: `${place.name}:${r.id}`, pool, tokenId: String(r.id), liquidity: String(r.liquidity), tokens, ...(r.staked ? { stakedIn: `the ${place.name} farm`, rewards } : {}), liquidityUsd: null, feesUsd: null, netValueUsd: null,
      // A fee with its top bit set is decided by the hook, trade by trade.
      feeTier: r.fee >= 0x800000 ? null : r.fee, inRange: null, tickLower: r.lower, tickUpper: r.upper, ...(rights !== null ? { hooks: r.key!.hooks, hookClass: hookClassOf(rights) } : {}), url: urlOf(place, network, r.id),
      notes: ['Worth the coins you can take out plus the trading fees that wait.', ...(r.staked ? ['A staked position earns the trading fees and CAKE.'] : [])],
    };
    const lm = poolHas.get(poolKey(r))?.[2] as string | null | undefined, options: RangeOptions = rewards.length ? { rewards: [{ units: r.staked!.boosted, scale: Q128, decimals: paidFacts[1] as number, priceUsd: null }], extra: { reads: [askFarm(lm && !native(lm) ? lm : pool, 'getRewardGrowthInside', [r.lower, r.upper])], earned: x => [x[0] as bigint | null] } } : {};
    const model = r.key ? clModel(position, place.poolManager!, pool, r.liquidity, r.lower, r.upper) : v3Model(position, pool, r.liquidity, r.lower, r.upper, options), has = poolHas.get(poolKey(r));
    found.push({ exchange: place.exchange, name: place.name, ...(r.key ? { manager: place.manager as Address } : {}), model: r.liquidity > 0n ? model : { ...model, reads: [], parse: () => ({ amounts: [0, 0] }) },
      fees: now => r.owed.map((o, i) => whole(o + (now.counters ? r.liquidity * sub256(now.counters[i], r.last[i]) / Q128 : 0n), tokens[i].decimals)),
      ...(has ? { inside: tokens.map((t, i) => has[i] === null ? null : whole(has[i] as bigint, t.decimals)) } : {}) });
  }
  return { found, problems, small };
}
const urlOf = (p: Place, network: NetworkId, id: bigint) => p.exchange === 'pancakeswap' ? `https://pancakeswap.finance/liquidity/position/${p.form === 'infinity' ? 'infinityCl' : 'v3'}/${id}?chain=${network === 'ethereum' ? 'eth' : network === 'arbitrum' ? 'arb' : network}` : p.exchange === 'lista' ? 'https://lista.org/liquidity' : protocolDescriptions.find(d => d.protocol === p.exchange)!.risk.evidence[0];
