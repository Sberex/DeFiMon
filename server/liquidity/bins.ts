import { encodeAbiParameters, keccak256, parseAbi, type Address, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { PoolPosition, PoolReward, PoolToken } from '../../src/pools.js';
import { protocolDescriptions } from '../protocol-descriptions.js';
import type { ChainClient } from '../rpc.js';
import type { BinPool, CatalogNetwork } from './catalog.js';
import type { PoolModel } from './profit.js';
import { readAll, reader, split, storage, whole } from './reads.js';
import type { FoundPool } from './reader.js';
/**
 * Liquidity Book: LFJ and its copy at Pharaoh. A pool is a row of bins, each with one fixed price and its own shares. Nothing lists
 * the bins of an owner, so a tiny program (never deployed) walks from bin to bin inside the network and returns only those with
 * a balance: one small request for 6,000 bins. It asks `getActiveId`, then `getNextNonEmptyBin` down and up from there, and
 * `balanceOf(owner, bin)` of each. The first word of its answer is the number of bins it saw, then pairs: pool << 32 | bin, balance.
 */
const PROGRAM = ['7f00fdd58e0000000000000000000000000000000000000000000000000000000060005273', '6004527fa41a01fb000000000000000000000000000000000000000000000000000000006060527fdbe65edc0000000000000000000000000000000000000000000000000000000060c0526101a06101205261018a610140525b386101405110156101775760146101405161010c39602060e0600460c0610100515afa156101845760e051806101605260845260016064526100f7565b602060e060446060610100515afa156101845760e0518060845262ffffff606451021461014e575b6001610180510161018052608451602452602060e060446000610100515afa156101845760e051156100cf576101405160201b60845101610120515260e051602061012051015260406101205101610120526100cf565b60645115610167576000606452610160516084526100cf565b6014610140510161014052610092565b6101806101205103610180f35b60006000fd'] as const, SIZE = 394;
export const encodeWalk = (wallet: string, pools: readonly string[]): Hex => `0x${PROGRAM[0]}${wallet.slice(2).toLowerCase()}${PROGRAM[1]}${pools.map(p => { if (!/^0x[\da-f]{40}$/i.test(p)) throw new Error('Invalid address'); return p.slice(2).toLowerCase(); }).join('')}`;
/** A bin costs about 5,000 gas, and networks stop a request at 50 million. */
const BINS_PER_REQUEST = 6_000;
export interface HeldBin { id: number; shares: bigint }
export interface Walk { bins: number; held: HeldBin[] }
/** The bins of a wallet in each pool; null where a pool did not answer. */
export async function walkBins(client: ChainClient, wallet: Address, pools: readonly { pool: string; bins: number }[], block: bigint): Promise<(Walk | null)[]> {
  const parts: number[][] = []; let sum = Infinity;
  pools.forEach((p, i) => { if (sum + p.bins > BINS_PER_REQUEST) { parts.push([]); sum = 0; } parts.at(-1)!.push(i); sum += p.bins; });
  const out: (Walk | null)[] = pools.map(() => null);
  const ask = async (part: number[]): Promise<void> => {
    try {
      const { data } = await client.call({ data: encodeWalk(wallet, part.map(i => pools[i].pool)), blockNumber: block }), words = data?.slice(2).match(/.{64}/g) ?? []; if (words.length % 2 !== 1) throw new Error('Incomplete answer');
      const seen = part.map((): HeldBin[] => []); for (let i = 1; i < words.length; i += 2) { const w = BigInt(`0x${words[i]}`); seen[(Number(w >> 32n) - SIZE) / 20].push({ id: Number(w & 0xffffffffn), shares: BigInt(`0x${words[i + 1]}`) }); }
      part.forEach((i, k) => { out[i] = { bins: part.length === 1 ? Number(BigInt(`0x${words[0]}`)) : pools[i].bins, held: seen[k].sort((a, b) => a.id - b.id) }; });
    } catch (error) {
      // One pool that fails, or too long an answer, must not hide the others. A network that is down is not asked again.
      if (part.length > 1 && /revert|gas|size|incomplete/i.test(`${(error as { details?: string }).details ?? ''}${(error as Error).message}`)) { const half = part.length >> 1; await Promise.all([ask(part.slice(0, half)), ask(part.slice(half))]); }
    }
  };
  await Promise.all(parts.map(ask)); return out;
}
const pair = parseAbi(['function getActiveId() view returns(uint24)', 'function getBin(uint24) view returns(uint128,uint128)', 'function totalSupply(uint256) view returns(uint256)', 'function getLBHooksParameters() view returns(bytes32)']);
const rewarder = parseAbi(['function getRewardToken() view returns(address)', 'function getPendingRewards(address,uint256[]) view returns(uint256)', 'function symbol() view returns(string)', 'function decimals() view returns(uint8)']);
const askPair = reader(pair), askRewarder = reader(rewarder), ZERO_BIN = 2 ** 23;
/**
 * Coins behind the shares of each bin. The counter of fees is the worth of the shares at the fixed price of each bin: trading
 * swaps one coin for the other at that price, so only fees can raise it.
 */
export function binsModel(position: PoolPosition, pool: string, step: number, held: HeldBin[]): PoolModel {
  return {
    position,
    reads: [askPair(pool, 'getActiveId'), ...held.flatMap(b => [askPair(pool, 'getBin', [b.id]), askPair(pool, 'totalSupply', [BigInt(b.id)])])],
    parse: rows => {
      const active = rows[0] as number | null; if (active === null) return null;
      const raw = [0, 0]; let index = 0;
      for (const [i, b] of held.entries()) {
        const coins = rows[1 + i * 2] as readonly bigint[] | null, supply = rows[2 + i * 2] as bigint | null;
        // A bin that nobody used then has no shares, so there is nothing to compare with.
        if (!coins || !supply) return null;
        const mine = coins.slice(0, 2).map(v => Number(v * b.shares / supply)); raw[0] += mine[0]; raw[1] += mine[1]; index += mine[0] * (1 + step / 10_000) ** (b.id - ZERO_BIN) + mine[1];
      }
      return { amounts: raw.map((v, i) => v / 10 ** position.tokens[i].decimals), index, tick: active };
    },
  };
}
/**
 * Pharaoh's rewarder counts what one share of a bin has earned (`accRewardsPerShareX64`, DLMMRewarder.sol) and has no function that
 * tells it. The first words of its storage are the pool and the reward coin; the counters are in the mapping at place 6.
 */
const COUNTERS: Partial<Record<string, bigint>> = { pharaoh: 6n };
const counterReads = (hook: string, place: bigint, held: HeldBin[]) => storage(hook, [0n, 1n, ...held.map(b => BigInt(keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [BigInt(b.id), place]))))]);
/** What the shares of today have earned since the pool began, in the reward coin's smallest units × 2^128. Null when the contract is not laid out as expected. */
export function binsEarned(words: bigint[] | null, pool: string, token: string, held: HeldBin[]): bigint | null {
  const at = (w: bigint) => `0x${(w & (1n << 160n) - 1n).toString(16).padStart(40, '0')}`;
  return !words || at(words[0]) !== pool.toLowerCase() || at(words[1]) !== token.toLowerCase() ? null : held.reduce((s, b, i) => s + words[2 + i] * b.shares, 0n);
}
const binUrl: Record<string, string> = { lfj: 'https://lfj.gg/', pharaoh: 'https://www.phar.gg/liquidity' };
/** Every bin position of the wallet on a network, in the pools of the daily list. */
export async function readBins(client: ChainClient, wallet: Address, block: bigint, network: NetworkId, catalog: CatalogNetwork | undefined): Promise<{ found: FoundPool[]; problems: Map<string, string> }> {
  const found: FoundPool[] = [], problems = new Map<string, string>();
  const places = protocolDescriptions.flatMap(d => (d.pools ?? []).filter(p => p.family === 'bins' && p.networks.includes(network)).flatMap(p => (catalog?.bins?.[`${d.protocol}:${p.id}`] ?? []).map(([pool, x, y, step, bins]: BinPool) => ({ exchange: d.protocol, name: p.name, pool, coins: [x, y], step, bins }))));
  if (!places.length) return { found, problems };
  const walks = await walkBins(client, wallet, places, block); walks.forEach((w, i) => { if (!w) problems.set(places[i].name, `Some ${places[i].name} pools did not answer. What the wallet has there is unknown and left out.`); });
  const mine = places.flatMap((p, i) => walks[i]?.held.length ? [{ ...p, held: walks[i]!.held }] : []); if (!mine.length) return { found, problems };
  // The contract that a pool calls before every step pays its rewards, where there are any.
  const hooks = (await readAll(client, mine.map(p => askPair(p.pool, 'getLBHooksParameters')), block) as (Hex | null)[]).map(h => h && BigInt(h) & (1n << 160n) - 1n ? `0x${h.slice(-40)}` : null);
  const asked = split(await readAll(client, mine.flatMap((p, i) => hooks[i] ? [askRewarder(hooks[i], 'getRewardToken'), askRewarder(hooks[i], 'getPendingRewards', [wallet, p.held.map(b => BigInt(b.id))])] : []), block), hooks.map(h => h ? 2 : 0));
  const paid = asked.map(r => typeof r[0] === 'string' && BigInt(r[0]) ? r[0].toLowerCase() : null), facts = split(await readAll(client, paid.flatMap(t => t ? [askRewarder(t, 'symbol'), askRewarder(t, 'decimals')] : []), block), paid.map(t => t ? 2 : 0));
  mine.forEach((p, i) => {
    const tokens = p.coins.map((address): PoolToken => ({ address, symbol: catalog!.coins[address][0], decimals: catalog!.coins[address][1], balance: 0, fees: 0, priceUsd: null, valueUsd: null, feesUsd: null })), decimals = facts[i][1];
    const rewards: PoolReward[] = paid[i] && typeof decimals === 'number' ? [{ address: paid[i]!, symbol: String(facts[i][0] ?? '?').slice(0, 40), amount: typeof asked[i][1] === 'bigint' ? whole(asked[i][1] as bigint, decimals) : null, priceUsd: null, valueUsd: null }] : [];
    const place = COUNTERS[p.exchange], position: PoolPosition = {
      id: p.pool, pool: p.pool, liquidity: String(p.held.reduce((s, b) => s + b.shares, 0n)), bins: p.held.length, tickLower: p.held[0].id, tickUpper: p.held.at(-1)!.id + 1, tokens, ...(rewards.length ? { rewards } : {}), liquidityUsd: null, feesUsd: null, netValueUsd: null,
      feeTier: null, inRange: null, feesInside: true, url: binUrl[p.exchange] ?? protocolDescriptions.find(d => d.protocol === p.exchange)!.risk.evidence[0],
      notes: ['Worth the coins you would get for your shares of each bin today. Trading fees stay in the bins.', ...(rewards.length && place === undefined ? ['Only the rewards that wait are known. The pool keeps no public record of what it paid in the last days.'] : [])],
    }, model = binsModel(position, p.pool, p.step, p.held), n = model.reads.length;
    const paying: PoolModel = { ...model, reads: [...model.reads, ...(place === undefined ? [] : [counterReads(hooks[i]!, place, p.held)])], parse: rows => { const r = model.parse(rows); return r && { ...r, earned: [place === undefined ? null : binsEarned(rows[n] as bigint[] | null, p.pool, paid[i]!, p.held)] }; }, rewards: [{ units: 1n, scale: 1n << 128n, decimals: decimals as number, priceUsd: null }] };
    found.push({ exchange: p.exchange, name: p.name, model: rewards.length ? paying : model });
  });
  return { found, problems };
}
