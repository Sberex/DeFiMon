import parameters from '../../config/config.json' with { type: 'json' };
import { encodeAbiParameters, keccak256, parseAbi, zeroAddress, type Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { hookClassOf, type PoolPosition, type PoolReward, type PoolToken } from '../../src/pools.js';
import { networks } from '../networks.js';
import { protocolDescriptions } from '../protocol-descriptions.js';
import type { ChainClient } from '../rpc.js';
import { sub256 } from '../uniswap/math.js';
import { v4ExplorerCandidates, v4TransferCandidates } from '../uniswap/transfers.js';
import { scanBalances } from './balance-scan.js';
import type { CatalogNetwork } from './catalog.js';
import { clModel, gaugeReads, Q128, v3Model, type Layout, type RangeOptions } from './range.js';
import { readAll, reader, same, split, whole, type Read } from './reads.js';
import type { FoundPool } from './reader.js';
/**
 * Positions that are an NFT with a price range: every exchange that works like Uniswap v3, Slipstream with its gauges, Algebra's exchanges and
 * PancakeSwap Infinity. The contracts come from `pools` in config/protocols; the wallet's NFTs are counted and named by the contracts themselves.
 */
type Form = Layout | 'infinity';
/** How the position contract of an exchange answers. */
const forms: Record<string, Form> = { 'pancakeswap:v3': 'v3', 'pancakeswap:infinity': 'infinity', 'lista:v3': 'v3', 'sushiswap:v3': 'v3', 'project-x:v3': 'v3', 'hyperswap:v3': 'v3', 'quickswap:v3': 'algebra', 'nest:cl': 'integral', ...Object.fromEntries(['aero:slipstream', ...['aerodrome', 'velodrome'].flatMap(p => ['slipstream', 'slipstream-2', 'slipstream-3'].map(k => `${p}:${k}`))].map(k => [k, 'slipstream' as const])) };
/** `key`: the exchange and kind of pool in config/protocols. `voter`: Aero's, which pays its gauges in `reward`. nest has a `reward` without a voter here. */
interface Place { key: string; exchange: string; name: string; form: Form; manager: string; factory?: string; farm?: string; poolManager?: string; voter?: string; reward?: string }
export const nftPlaces = (network: NetworkId): Place[] => protocolDescriptions.flatMap(d => (d.pools ?? []).flatMap(p => {
  const form = forms[`${d.protocol}:${p.id}`], at = (part: string) => p.contracts?.[part]?.[network], manager = at('positions');
  return form && manager && p.networks.includes(network) ? [{ key: `${d.protocol}:${p.id}`, exchange: d.protocol, name: p.name, form, manager, factory: at('factory'), farm: at('farm'), poolManager: at('poolManager'), voter: at('voter'), reward: at('reward') }] : [];
}));
/** The newest NFTs of a wallet in one exchange that are looked at, and the open positions that are valued. */
const MOST_NFTS = parameters.liquidityPools.mostNfts, MOST_POSITIONS = parameters.liquidityPools.mostPositions;
/** Exchanges whose pages have no address for a single position or pool that could be linked. */
export const appUrl: Record<string, string> = { aero: 'https://app.aero.xyz/', aerodrome: 'https://aerodrome.finance/dash', velodrome: 'https://velodrome.finance/dash', lista: 'https://lista.org/liquidity', sushiswap: 'https://www.sushi.com/ethereum/pool', 'project-x': 'https://www.prjx.com/portfolio', hyperswap: 'https://app.hyperswap.exchange/', quickswap: 'https://dapp.quickswap.exchange/pools', nest: 'https://app.usenest.xyz/' };
/** Aerodrome and Velodrome became Aero in 2026. Their voters stopped paying, and what was earned before still waits. */
export const oldGauge = 'This gauge stopped paying when the exchange became Aero. A staked share earns no new rewards and no trading fees.';
const nft = parseAbi(['function balanceOf(address) view returns(uint256)', 'function tokenOfOwnerByIndex(address,uint256) view returns(uint256)', 'function ownerOf(uint256) view returns(address)']);
const manager = parseAbi(['function positions(uint256) view returns(uint96,address,address,address,uint24,int24,int24,uint128,uint256,uint256,uint128,uint128)']);
const factory = parseAbi(['function getPool(address,address,uint24) view returns(address)']);
/** Algebra has one pool for two coins, so its positions name no fee. Its farm keeps the NFT and gives the owner one of its own. */
const algebra = parseAbi(['function positions(uint256) view returns(uint96,address,address,address,int24,int24,uint128,uint256,uint256,uint128,uint128)', 'function poolByPair(address,address) view returns(address)', 'function globalState() view returns(uint160,int24,uint16)', 'function l2Nfts(uint256) view returns(uint96,address,uint256)']);
const farm = parseAbi(['function userPositionInfos(uint256) view returns(uint128,uint128,int24,int24,uint256,uint256,address,uint256,uint256)', 'function pendingCake(uint256) view returns(uint256)', 'function CAKE() view returns(address)', 'function lmPool() view returns(address)', 'function getRewardGrowthInside(int24,int24) view returns(uint256)']);
/** The gauges of Slipstream pools. Aero's new ones tell the rewards of a list of positions, the older ones of one. */
const gauge = parseAbi(['function stakedValues(address) view returns(uint256[])', 'function rewardToken() view returns(address)', 'function rewards(uint256) view returns(uint256)', 'function depositTimestamp(uint256) view returns(uint256)']);
const earnedOne = parseAbi(['function earned(address,uint256) view returns(uint256)']), earnedList = parseAbi(['function earned(address,uint256[]) view returns(uint256)']), slipPool = parseAbi(['function fee() view returns(uint24)', 'function getPool(address,address,int24) view returns(address)']);
/** The later Algebra pools hand a part of the fees (in thousandths, the fifth answer) to somebody else: at nest all of them to the voters. */
const integral = parseAbi(['function globalState() view returns(uint160,int24,uint16,uint8,uint16,bool)']);
const isAlgebra = (p: Place) => p.form === 'algebra' || p.form === 'integral';
const infinity = parseAbi(['struct Key { address currency0; address currency1; address hooks; address poolManager; uint24 fee; bytes32 parameters; }', 'function positions(uint256) view returns(Key,int24,int24,uint128,uint256,uint256,address)']);
const coin = parseAbi(['function symbol() view returns(string)', 'function decimals() view returns(uint8)', 'function balanceOf(address) view returns(uint256)']);
const askNft = reader(nft), askManager = reader(manager), askFactory = reader(factory), askFarm = reader(farm), askInfinity = reader(infinity), askCoin = reader(coin), askGauge = reader(gauge), askOne = reader(earnedOne), askList = reader(earnedList), askSlip = reader(slipPool), askAlgebra = reader(algebra), askIntegral = reader(integral);
interface PoolKey { currency0: Address; currency1: Address; hooks: Address; poolManager: Address; fee: number; parameters: `0x${string}` }
export const infinityPoolId = (k: PoolKey) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'bytes32' }], [k.currency0, k.currency1, k.hooks, k.poolManager, k.fee, k.parameters]));
/** PancakeSwap writes a hook's rights into the pool's key. They are Uniswap's rights in the opposite order (Hooks.sol, ICLHooks.sol). */
export const infinityHookRights = (parameters: string) => { const mine = BigInt(parameters); let out = 0; for (let i = 0; i < 14; i++) if (mine >> BigInt(i) & 1n) out |= 1 << 13 - i; return out; };
interface Range { place: Place; id: bigint; tokens: [string, string]; fee: number; lower: number; upper: number; liquidity: bigint; last: [bigint, bigint]; owed: [bigint, bigint]; key?: PoolKey; staked?: { at: string; units: bigint; pending: bigint | null } }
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
  // Where the wallet's NFTs can be: with the wallet, or handed to a farm or a gauge, which keeps its own list of owners.
  const homes = places.flatMap(place => [{ place, at: place.manager, staked: false }, ...(place.farm ? [{ place, at: place.farm, staked: true }] : []), ...(place.form === 'slipstream' ? catalog?.gauges?.[place.key] ?? [] : []).map(at => ({ place, at, staked: true }))]);
  const inGauge = (h: typeof homes[number]) => h.staked && h.place.form === 'slipstream', gauges = homes.filter(inGauge), others = homes.filter(h => !inGauge(h));
  const [plain, scanned] = await Promise.all([run(others.map(h => [askNft(h.at, 'balanceOf', [wallet])])), gauges.length ? scanBalances(client, wallet, gauges.map(h => h.at), block, 'stakedLength') : []]);
  const asked = new Map<typeof homes[number], bigint | null>([...others.map((h, i) => [h, plain[i][0] as bigint | null] as const), ...gauges.map((h, i) => [h, scanned[i]] as const)]), counts = homes.map(h => asked.get(h)!);
  counts.forEach((n, i) => { if (n === null) problems.set(homes[i].place.name, `${homes[i].place.name} did not say how many positions the wallet has. Refresh to try again.`); });
  const owned = await Promise.all(homes.map(async (h, i) => {
    const n = counts[i] ?? 0n; if (!n) return [];
    if (n > BigInt(MOST_NFTS)) problems.set(h.place.name, `Only the newest ${MOST_NFTS} of ${n} position NFTs were looked at.`);
    if (h.place.form === 'infinity') { const r = await infinityIds(client, network, wallet, block, h.at, n); if (n <= BigInt(MOST_NFTS) && !r.complete) problems.set(h.place.name, missing); return r.ids.slice(0, MOST_NFTS); }
    if (inGauge(h)) { const [list] = await readAll(client, [askGauge(h.at, 'stakedValues', [wallet])], block) as (readonly bigint[] | null)[]; if (!list) problems.set(h.place.name, missing); return [...list ?? []].reverse().slice(0, MOST_NFTS); }
    const ids = await readAll(client, Array.from({ length: Math.min(MOST_NFTS, Number(n)) }, (_, k) => askNft(h.at, 'tokenOfOwnerByIndex', [wallet, n - 1n - BigInt(k)])), block) as (bigint | null)[];
    const mine = h.staked && isAlgebra(h.place) ? (await readAll(client, ids.map(id => askAlgebra(h.at, 'l2Nfts', [id ?? 0n])), block) as (readonly [bigint, string, bigint] | null)[]).map(x => x?.[2] || null) : ids;
    if (mine.includes(null)) problems.set(h.place.name, missing);
    return mine.filter((x): x is bigint => x !== null);
  }));
  const all = homes.flatMap((h, i) => owned[i].map(id => ({ ...h, id }))); if (!all.length) return { found, problems, small };
  const farms = [...new Map(all.filter(x => x.staked).map(x => [x.at, x.place])).entries()], first = new Set(farms.map(([at]) => all.find(x => x.at === at)));
  const rowsAll = await run([...all.map(x => x.place.form === 'infinity' ? [askInfinity(x.place.manager, 'positions', [x.id])] : [(isAlgebra(x.place) ? askAlgebra : askManager)(x.place.manager, 'positions', [x.id]), ...(!x.staked || isAlgebra(x.place) ? [] : x.place.form === 'v3' ? [askFarm(x.at, 'userPositionInfos', [x.id]), askFarm(x.at, 'pendingCake', [x.id])]
    : x.place.voter ? [askList(x.at, 'earned', [wallet, [x.id]]), askList(x.at, 'earned', [wallet, []])] : [askOne(x.at, 'earned', [wallet, x.id]), askGauge(x.at, 'rewards', [x.id]), askGauge(x.at, 'depositTimestamp', [x.id])])]),
    ...farms.map(([at, place]) => place.form === 'v3' ? [askFarm(at, 'CAKE')] : place.voter || isAlgebra(place) ? [] : [askGauge(at, 'rewardToken')])]);
  const rows = rowsAll.slice(0, all.length), reward = new Map(farms.map(([at, place], i) => [at, (place.voter ? place.reward : rowsAll[all.length + i][0]) as string | null | undefined]));
  const listed = new Set(Object.values(catalog?.ranges ?? {}).flat());
  const ranges = all.flatMap((x, i): Range[] => {
    const lost = () => { problems.set(x.place.name, missing); return []; };
    if (x.place.form === 'infinity') {
      const r = rows[i][0] as readonly [PoolKey, number, number, bigint, bigint, bigint, string] | null; if (!r) return lost();
      return [{ place: x.place, id: x.id, tokens: [r[0].currency0, r[0].currency1], fee: r[0].fee, lower: r[1], upper: r[2], liquidity: r[3], last: [r[4], r[5]], owed: [0n, 0n], key: r[0] }];
    }
    type Position = readonly [bigint, string, string, string, number, number, number, bigint, bigint, bigint, bigint, bigint];
    const row = rows[i][0] as readonly unknown[] | null, p = (row && isAlgebra(x.place) ? [...row.slice(0, 4), 0, ...row.slice(4)] : row) as Position | null, stake = x.staked ? stakeOf(x.place, rows[i].slice(1), p?.[7] ?? 0n, first.has(x)) : undefined;
    if (!p || stake === null) return lost();
    return [{ place: x.place, id: x.id, tokens: [p[2], p[3]], fee: p[4], lower: p[5], upper: p[6], liquidity: p[7], last: [p[8], p[9]], owed: [p[10], p[11]], ...(stake ? { staked: { at: x.at, ...stake } } : {}) }];
  }).filter(r => r.liquidity > 0n || r.owed[0] > 0n || r.owed[1] > 0n || !!r.staked?.pending).filter(r => { if (!r.key || listed.has(infinityPoolId(r.key))) return true; small.add(r.place.name); return false; });
  const open = places.flatMap(place => { const list = ranges.filter(r => r.place === place); if (list.length > MOST_POSITIONS) problems.set(place.name, `Only the newest ${MOST_POSITIONS} of ${list.length} open positions are shown.`); return list.slice(0, MOST_POSITIONS); });
  if (!open.length) return { found, problems, small };
  const native = (a: string) => a === zeroAddress, names = [...new Set(open.flatMap(r => [...r.tokens, ...(r.staked && reward.get(r.staked.at) ? [reward.get(r.staked.at)!] : []), ...(r.place.form === 'integral' && r.place.reward ? [r.place.reward] : [])]).map(t => t.toLowerCase()))];
  const poolKey = (r: Range) => `${r.place.manager}:${r.tokens[0]}:${r.tokens[1]}:${r.fee}`.toLowerCase(), pairs = new Map(open.filter(r => r.place.factory).map(r => [poolKey(r), r]));
  const [facts, addresses] = await Promise.all([run(names.map(t => native(t) ? [] : [askCoin(t, 'symbol'), askCoin(t, 'decimals')])), run([...pairs.values()].map(r => [isAlgebra(r.place) ? askAlgebra(r.place.factory!, 'poolByPair', [...r.tokens]) : (r.place.form === 'slipstream' ? askSlip : askFactory)(r.place.factory!, 'getPool', [r.tokens[0], r.tokens[1], r.fee])]))]);
  const known = new Map(names.map((t, i) => [t, native(t) ? { symbol: networks[network].nativeSymbol, decimals: 18 } : { symbol: String(facts[i][0] ?? '?').slice(0, 40), decimals: facts[i][1] as number | null }])), pools = new Map([...pairs.keys()].map((k, i) => [k, addresses[i][0] as string | null]));
  // What the pool itself holds, for the threshold; and the farm's own counter of rewards for a price range, or the fee of today.
  const keys = [...pairs.entries()].filter(([k]) => pools.get(k)), inside = await run(keys.map(([k, r]) => [...r.tokens.map(t => askCoin(t, 'balanceOf', [pools.get(k)!])), isAlgebra(r.place) ? (r.place.form === 'integral' ? askIntegral : askAlgebra)(pools.get(k)!, 'globalState') : r.place.form === 'slipstream' ? askSlip(pools.get(k)!, 'fee') : askFarm(pools.get(k)!, 'lmPool')])), poolHas = new Map(keys.map(([k], i) => [k, inside[i]]));
  for (const r of open) {
    const { place } = r, info = r.tokens.map(t => known.get(t.toLowerCase())!), pool = r.key ? infinityPoolId(r.key) : pools.get(poolKey(r));
    if (!pool || pool === zeroAddress || info.some(k => typeof k.decimals !== 'number' || k.decimals > 36)) { problems.set(place.name, missing); continue; }
    const tokens = r.tokens.map((address, i): PoolToken => ({ address: address.toLowerCase(), symbol: info[i].symbol, decimals: info[i].decimals!, balance: 0, fees: 0, priceUsd: null, valueUsd: null, feesUsd: null }));
    const slip = place.form === 'slipstream', paid = r.staked ? reward.get(r.staked.at)?.toLowerCase() : undefined, paidCoin = paid ? known.get(paid) : undefined, rewards: PoolReward[] = paid && typeof paidCoin?.decimals === 'number' ? [{ address: paid, symbol: paidCoin.symbol, amount: r.staked!.pending === null ? null : whole(r.staked!.pending, paidCoin.decimals), priceUsd: null, valueUsd: null }] : [];
    if (r.staked && !rewards.length) problems.set(place.name, 'The reward of a staked position could not be read. It is unknown and left out.');
    const state = isAlgebra(place) ? poolHas.get(poolKey(r))?.[2] as readonly [bigint, number, number, number?, number?] | null | undefined : null, voters = place.form === 'integral' && !!place.reward && state?.[4] === 1000;
    if (voters) rewards.push({ address: place.reward!, symbol: known.get(place.reward!.toLowerCase())?.symbol ?? '?', amount: null, priceUsd: null, valueUsd: null });
    const rights = r.key && !native(r.key.hooks) ? infinityHookRights(r.key.parameters) : null;
    const position: PoolPosition = {
      id: `${slip ? place.key : place.name}:${r.id}`, pool, tokenId: String(r.id), liquidity: String(r.liquidity), tokens, ...(r.staked ? { stakedIn: `the ${place.name} ${slip ? 'gauge' : 'farm'}` } : {}), ...(r.staked || voters ? { rewards } : {}), liquidityUsd: null, feesUsd: null, netValueUsd: null,
      // A fee with its top bit set is decided by the hook, trade by trade.
      feeTier: slip ? poolHas.get(poolKey(r))?.[2] as number | null ?? null : isAlgebra(place) ? state?.[2] ?? null : r.fee >= 0x800000 ? null : r.fee, inRange: null, tickLower: r.lower, tickUpper: r.upper, ...(rights !== null ? { hooks: r.key!.hooks, hookClass: hookClassOf(rights) } : {}), url: urlOf(place, network, r.id),
      notes: ['Worth the coins you can take out plus the trading fees that wait.', ...(!r.staked ? [] : slip ? [place.voter ? `A staked position earns ${paidCoin?.symbol ?? 'rewards'} and no trading fees.` : oldGauge] : isAlgebra(place) ? ['A staked position earns the trading fees. What the farm still owes is not known.'] : ['A staked position earns the trading fees and CAKE.']), ...(voters ? ['This pool gives its trading fees to the exchange’s voters. Its owners earn NEST, which nest pays out apart from the pool. What waits there can’t be read.'] : [])],
    };
    const lm = slip ? null : poolHas.get(poolKey(r))?.[2] as string | null | undefined;
    const options: RangeOptions = { ...(r.key ? {} : { layout: place.form as Layout }), ...(slip ? { idle: !!r.staked } : {}), ...(voters ? { rewards: [{ units: 0n, scale: Q128, decimals: known.get(place.reward!.toLowerCase())?.decimals ?? 18, priceUsd: null }] } : rewards.length ? { rewards: [{ units: r.staked!.units, scale: Q128, decimals: paidCoin!.decimals!, priceUsd: null }], extra: slip ? gaugeReads(pool, r.staked!.at, r.lower, r.upper, place.voter) : { reads: [askFarm(lm && !native(lm) ? lm : pool, 'getRewardGrowthInside', [r.lower, r.upper])], earned: x => [x[0] as bigint | null] } } : {}) };
    const model = r.key ? clModel(position, place.poolManager!, pool, r.liquidity, r.lower, r.upper) : v3Model(position, pool, r.liquidity, r.lower, r.upper, options), has = poolHas.get(poolKey(r));
    found.push({ exchange: place.exchange, name: place.name, ...(r.key ? { manager: place.manager as Address } : {}), model: r.liquidity > 0n ? model : { ...model, reads: [], parse: () => ({ amounts: [0, 0] }) },
      fees: now => r.owed.map((o, i) => whole(o + (now.counters && !options.idle ? r.liquidity * sub256(now.counters[i], r.last[i]) / Q128 : 0n), tokens[i].decimals)),
      ...(has ? { inside: tokens.map((t, i) => has[i] === null ? null : whole(has[i] as bigint, t.decimals)) } : {}) });
  }
  return { found, problems, small };
}
/** The liquidity that earns rewards, and the reward that waits; null when the farm or gauge did not answer. `first`: the first position in this gauge. */
function stakeOf(place: Place, row: unknown[], liquidity: bigint, first: boolean): { units: bigint; pending: bigint | null } | null {
  if (place.form === 'v3') { const [info, pending] = row as [readonly bigint[] | null, bigint | null]; return info && { units: BigInt(info[1]), pending }; }
  if (isAlgebra(place)) return { units: liquidity, pending: null };
  const [earned, base, penalty] = row as (bigint | null)[]; if (earned === null) return { units: liquidity, pending: null };
  // Aero adds what waits from earlier positions to every answer, so it is counted with the first position only.
  if (place.voter) return { units: liquidity, pending: base === null ? null : first ? earned : earned - base };
  // The first gauges keep what was counted earlier beside `earned`. The later ones, with a penalty for leaving early, include it.
  return { units: liquidity, pending: penalty !== null ? earned : base === null ? null : earned + base };
}
const urlOf = (p: Place, network: NetworkId, id: bigint) => p.exchange === 'pancakeswap' ? `https://pancakeswap.finance/liquidity/position/${p.form === 'infinity' ? 'infinityCl' : 'v3'}/${id}?chain=${network === 'ethereum' ? 'eth' : network === 'arbitrum' ? 'arb' : network}` : appUrl[p.exchange] ?? protocolDescriptions.find(d => d.protocol === p.exchange)!.risk.evidence[0];
