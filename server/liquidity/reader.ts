import type { Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { minimumPoolUsd } from '../../src/app-config.js';
import type { PoolPosition, PoolResult, PoolToken } from '../../src/pools.js';
import { networks } from '../networks.js';
import { poolContract, protocolDescriptions } from '../protocol-descriptions.js';
import type { ChainClient } from '../rpc.js';
import type { walletPrices } from '../wallet-prices.js';
import { scanBalances, type Question } from './balance-scan.js';
import { readPoolCatalog, type CatalogNetwork, type CatalogShare, type StakeKind } from './catalog.js';
import { curveCoins, curveReads, uncertainGrowth } from './curve.js';
import type { past } from './past.js';
import { addProfits, type CountedReading, type PoolModel } from './profit.js';
import { readBins } from './bins.js';
import { readMetric } from './metric.js';
import { appUrl, oldGauge, readNfts, type NftResult } from './nft.js';
import { readAll, split } from './reads.js';
import { balancerModel, fluidModel, solidlyFeeReads, solidlyFees, solidlyModel, v2Model } from './share.js';
import { rehearseHooked } from './v4-exit.js';
import { readStakes, type StakeRewards } from './stakes.js';
import { poolPrices, valuePosition } from './value.js';
import { YIELDBASIS } from './yieldbasis.js';
import { isShares } from '../../src/shares.js';
/** One position found in the wallet, before it has prices. */
export interface FoundPool {
  exchange: string; name: string; model: PoolModel; receipt?: string;
  /** Fees that wait beside the pool, in whole coins, from the reading of now. */
  fees?: (now: CountedReading) => number[] | null;
  /** What the whole pool holds, in the order of the position's coins; null where a coin did not answer. */
  inside?: (number | null)[];
  /** The contract that lets the position out, where a hook has to be tried. */
  manager?: Address;
}
/** Farms and gauges that are not a coin in the wallet. */
const noReceipt = new Set<StakeKind | null>(['convex', 'pancake-farm', 'aero-gauge', 'solidly-gauge']);
const stakePlace: Partial<Record<StakeKind, string>> = { 'curve-gauge': 'the Curve gauge', convex: 'Convex', 'stakedao-v1': 'Stake DAO', 'stakedao-v2': 'Stake DAO', 'pancake-farm': 'the PancakeSwap farm', 'balancer-gauge': 'the Balancer gauge' };
/** Places that answer with the balance to another question than `balanceOf`. */
const questionOf: Partial<Record<StakeKind, Question>> = { 'pancake-farm': 'userInfo' };
const curveUrl: Partial<Record<NetworkId, string>> = { hyperevm: 'hyperliquid' }, pancakeUrl: Partial<Record<NetworkId, string>> = { ethereum: 'eth', arbitrum: 'arb' };
const poolUrl = (network: NetworkId, s: CatalogShare) => appUrl[s.exchange] ?? (s.exchange === 'balancer' ? 'https://legacy.balancer.fi/' : s.exchange === 'fluid' ? `https://fluid.io/${networks[network].id}/smart-lending` : s.exchange === 'pancakeswap' ? `https://pancakeswap.finance/liquidity/pool/${pancakeUrl[network] ?? network}/${s.pool}` : `https://www.curve.finance/dex/${curveUrl[network] ?? network}/pools/${s.pool}`);
const usd = (v: number) => `$${v.toLocaleString('en-US')}`;
/** The LP tokens in the wallet and in the places where they can be staked. */
async function readShares(client: ChainClient, wallet: Address, block: bigint, network: NetworkId, catalog: CatalogNetwork): Promise<FoundPool[]> {
  const places = catalog.shares.flatMap(share => [{ share, at: share.lp ?? share.pool, kind: null as StakeKind | null }, ...(share.stakes ?? []).map(([kind, at]) => ({ share, at, kind: kind as StakeKind | null }))]);
  const asked = (p: typeof places[number]) => p.kind && questionOf[p.kind] || 'balanceOf', balance = new Map<typeof places[number], bigint | null>();
  await Promise.all([...new Set(places.map(asked))].map(async q => { const list = places.filter(p => asked(p) === q), found = await scanBalances(client, wallet, list.map(p => p.at), block, q); list.forEach((p, i) => balance.set(p, found[i])); }));
  const held = places.flatMap(p => balance.get(p) ? [{ ...p, units: balance.get(p)! }] : []);
  if (!held.length) return [];
  // Fees that wait beside a pool belong to the shares in the wallet. Where all are staked, the pool may still owe what they earned before.
  const beside = held.filter(h => h.share.kind === 'solidly' && (!h.kind || !held.some(o => !o.kind && o.share === h.share)));
  const staked = held.filter(h => h.kind), [earned, owed] = await Promise.all([readStakes(client, network, block, wallet, staked.map(h => ({ kind: h.kind!, at: h.at, units: h.units }))), readAll(client, beside.flatMap(h => solidlyFeeReads(h.share.pool, wallet)), block)]), rewardsOf = new Map(staked.map((h, i) => [h, earned[i]]));
  return held.map(h => ({ exchange: h.share.exchange, name: h.share.name, ...(noReceipt.has(h.kind) ? {} : { receipt: h.at }), ...(beside.includes(h) ? { fees: (now: CountedReading) => solidlyFees(owed.slice(beside.indexOf(h) * 4, beside.indexOf(h) * 4 + 4), h.kind ? 0n : h.units, now.counters!, h.share.coins.map(c => catalog.coins[c][1])) } : {}), model: shareModel(network, catalog, h.share, h.units, h.at, h.kind, rewardsOf.get(h)) }));
}
export function shareModel(network: NetworkId, catalog: Pick<CatalogNetwork, 'coins'>, share: CatalogShare, units: bigint, at: string, kind: StakeKind | null, stake?: StakeRewards): PoolModel {
  const coin = (address: string): PoolToken => ({ address, symbol: catalog.coins[address][0], decimals: catalog.coins[address][1], balance: 0, fees: 0, priceUsd: null, valueUsd: null, feesUsd: null }), coins = curveCoins(share);
  const position: PoolPosition = {
    id: at, pool: share.pool, liquidity: String(units), tokens: coins.map(coin), ...(stake ? { rewards: stake.rewards } : {}), ...(share.base ? { name: share.coins.map(c => catalog.coins[c][0]).join(' / ') } : {}),
    ...(kind ? { stakedIn: stakePlace[kind] ?? `the ${share.name} gauge` } : {}), liquidityUsd: null, feesUsd: null, netValueUsd: null, feeTier: share.fee ?? null, inRange: null, ...(share.kind === 'solidly' ? {} : { feesInside: true }), ...(share.kind === 'balancer' ? { closing: true } : {}),
    url: poolUrl(network, share),
    notes: [`Worth the coins you would get for your share of the pool today. ${share.kind !== 'solidly' ? 'Trading fees stay in the pool balance.' : kind === 'solidly-gauge' ? oldGauge : kind ? 'A staked share earns rewards and no trading fees.' : 'Trading fees wait beside it.'}`, ...(share.kind === 'balancer' ? ['Balancer closed in October 2026, and nobody is paid to look for errors in its contracts any more. Take the coins out on its withdrawal page.'] : []), ...(share.mixed ? ['The coins of this pool also earn lending interest, which can’t be told apart from trading fees.'] : []), ...(coins.some(c => uncertainGrowth.has(c)) ? ['One of these coins also grows in a wallet. That is not taken off the result here.'] : [])],
  };
  const pool = share.kind === 'pair' ? v2Model(position, share.pool, units) : share.kind === 'solidly' ? solidlyModel(position, share.pool, units, !!kind) : share.kind === 'fluid' ? fluidModel(position, networks[network].fluid.dex, share.pool, share.lp!, units) : share.kind === 'balancer' ? balancerModel(position, poolContract('balancer', share.id ? 'v2' : 'v3', 'vault', network)!, share.pool, share.id, units) : curveReads(position, share, units), n = pool.reads.length;
  return { ...pool, position, reads: [...pool.reads, ...(stake?.reads ?? [])], parse: rows => { const r = pool.parse(rows); return r && (stake ? { ...r, earned: stake.earned(rows.slice(n)) } : r); }, ...(stake ? { rewards: stake.counters.map(c => ({ ...c, priceUsd: null })) } : {}) };
}
const coverageOf = (name: string) => `${name} pools with at least ${usd(minimumPoolUsd)} inside, held in the wallet or staked in the places DeFiMon knows. Balances are read at one block.`;
const empty = (network: NetworkId, block: bigint | null, exchange: string, name: string): PoolResult => ({ network, chain: networks[network].name, exchange, name, status: 'ok', blockNumber: block === null ? null : String(block), positions: [], coverage: coverageOf(name), receiptTokens: [] });
/** The exchanges on a network, from `pools` in config/protocols. Uniswap, Yieldbasis and the shares of trading products (server/shares) have readers of their own. */
const OWN_READER = ['uniswap', YIELDBASIS];
const exchangesOn = (network: NetworkId): [string, string][] => [...new Map(protocolDescriptions.filter(d => !OWN_READER.includes(d.protocol) && !isShares({ exchange: d.protocol })).flatMap(d => (d.pools ?? []).filter(p => p.networks.includes(network)).map(p => [p.name, d.protocol]))).entries()].map(([name, exchange]) => [exchange, name]);
export const unavailableLiquidity = (network: NetworkId): PoolResult[] => exchangesOn(network).map(([exchange, name]) => ({ ...empty(network, null, exchange, name), status: 'error', message: `${name} pools could not be checked on this network. Their balances are unknown.` }));
/** Every liquidity position of a wallet outside Uniswap, on one network at one block. */
export async function readLiquidity(client: ChainClient, wallet: Address, block: bigint, network: NetworkId, options: { catalog?: typeof readPoolCatalog; prices?: typeof walletPrices; past?: typeof past; nfts?: typeof readNfts; bins?: typeof readBins; metric?: typeof readMetric } = {}): Promise<PoolResult[]> {
  const results = new Map(exchangesOn(network).map(([exchange, name]) => [name, empty(network, block, exchange, name)])); if (!results.size) return [];
  const fail = (names: Iterable<string>, message: string) => { for (const n of names) { const r = results.get(n)!; r.status = r.positions.length ? 'partial' : 'error'; r.message = message; } };
  const list = await (options.catalog ?? readPoolCatalog)(), catalog = list?.networks[network];
  if (!list) { fail(results.keys(), 'The list of pools could not be loaded, so nobody looked for positions. Refresh to try again.'); return [...results.values()]; }
  let found: FoundPool[], nfts: NftResult;
  try { let binned, priced; [found, nfts, binned, priced] = await Promise.all([catalog ? readShares(client, wallet, block, network, catalog) : [], (options.nfts ?? readNfts)(client, wallet, block, network, catalog), (options.bins ?? readBins)(client, wallet, block, network, catalog), (options.metric ?? readMetric)(client, wallet, block, network)]); found = [...found, ...nfts.found, ...binned.found, ...priced.found]; for (const [n, message] of [...binned.problems, ...priced.problems]) nfts.problems.set(n, message); } catch { return unavailableLiquidity(network); }
  const leftOut = `Pools with less than ${usd(list.minimumPoolUsd)} inside are left out.`;
  for (const n of nfts.small) results.get(n)!.message = leftOut;
  if (!found.length) { for (const [n, message] of nfts.problems) fail([n], message); return [...results.values()]; }
  let readings: (CountedReading | null)[];
  try { readings = split(await readAll(client, found.flatMap(f => f.model.reads), block), found.map(f => f.model.reads.length)).map((rows, i) => found[i].model.parse(rows)); } catch { return unavailableLiquidity(network); }
  const price = await poolPrices(client, network, block, found.flatMap(f => [...f.model.position.tokens, ...(f.model.position.rewards ?? []).map(r => ({ address: r.address, decimals: f.model.rewards![f.model.position.rewards!.indexOf(r)].decimals }))]), options.prices);
  const kept: PoolModel[] = [];
  found.forEach(({ model, name, receipt, fees, inside }, i) => {
    const r = results.get(name)!, now = readings[i], p = model.position; if (receipt) r.receiptTokens.push(receipt);
    if (!now) { fail([name], 'Some positions could not be read. Their value is unknown and left out.'); r.positions.push(p); p.netValueUsd = null; p.profitNote = 'This pool did not answer.'; return; }
    const waits = fees?.(now); if (waits === null) nfts.problems.set(name, 'The fees of some positions could not be read. They are unknown and left out.');
    p.tokens.forEach((t, j) => { t.balance = now.amounts[j]; if (waits) t.fees = waits[j]; }); valuePosition(p, price);
    if (now.tick !== undefined && p.tickLower !== undefined) p.inRange = now.tick >= p.tickLower && now.tick < p.tickUpper!; model.now = now; model.rewards?.forEach((x, j) => { x.priceUsd = price(p.rewards![j].address); });
    if (now.share && p.liquidityUsd !== null && p.liquidityUsd / now.share < list.minimumPoolUsd) { r.message ??= leftOut; return; }
    // Only coins with a price count: a pool made of invented coins is not a pool with something inside.
    if (inside && inside.reduce<number>((s, v, j) => s + (v ?? 0) * (p.tokens[j].priceUsd ?? 0), 0) < list.minimumPoolUsd / (p.tokens.some(t => t.priceUsd === null) ? 2 : 1)) { r.message ??= leftOut; return; }
    if (p.netValueUsd !== null && p.netValueUsd < 0.01) return;
    r.positions.push(p); kept.push(model);
  });
  // Behind a hook of PancakeSwap Infinity a test withdrawal decides, as in Uniswap v4.
  for (const manager of new Set(found.flatMap(f => f.manager && f.model.position.hookClass && kept.includes(f.model) ? [f.manager] : []))) for (const p of await rehearseHooked(client, wallet, block, manager, found.flatMap(f => f.manager === manager && kept.includes(f.model) ? [f.model.position] : []))) valuePosition(p, price);
  await addProfits(client, network, block, kept, options.past);
  for (const [n, message] of nfts.problems) fail([n], message);
  for (const r of results.values()) {
    // An ended reward with nothing waiting says nothing to the owner.
    for (const p of r.positions) if (p.rewards) p.rewards = p.rewards.filter(x => x.amount !== 0);
    if (r.status === 'ok' && r.positions.some(p => p.netValueUsd === null)) { r.status = 'partial'; r.message = 'Some coins have no price. Unknown values are left out of the wallet total.'; }
    else if (r.status === 'ok' && r.positions.some(p => p.rewards?.some(x => x.valueUsd === null))) { r.status = 'partial'; r.message = r.positions.some(p => p.rewards?.some(x => x.amount === null)) ? 'Some rewards could not be read. They are left out of the wallet total.' : 'Some rewards have no price. They are left out of the wallet total.'; }
    r.positions.sort((a, b) => (b.netValueUsd ?? -1) - (a.netValueUsd ?? -1) || a.id.localeCompare(b.id));
  }
  return [...results.values()];
}
