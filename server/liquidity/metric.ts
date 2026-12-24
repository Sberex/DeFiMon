import parameters from '../../config/config.json' with { type: 'json' };
import { encodeAbiParameters, isAddress, keccak256, parseAbi, type Address, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { PoolPosition, PoolToken } from '../../src/pools.js';
import { networks } from '../networks.js';
import { protocolDescriptions } from '../protocol-descriptions.js';
import type { ChainClient } from '../rpc.js';
import type { PoolModel } from './profit.js';
import { readAll, reader, same, split, whole } from './reads.js';
import type { FoundPool } from './reader.js';
/**
 * Metric: a row of bins around a price that an oracle names. The bins move with that price, and trades swap what is inside them.
 * A position is an owner, a random number (`salt`) and shares of some bins. The pool lists neither, so Metric's own service
 * proposes the numbers, and the shares and coins are read from the pool's storage (PoolStateLibrary.sol) at the block of the check.
 */
const pool = parseAbi(['struct Fixed { address factory; address token0; address token1; uint256 scale0; uint256 scale1; uint256 first0; uint256 first1; uint256 least; address priceProvider; int256 lowestBin; int256 highestBin; address[7] extensions; uint256 beforeAdd; uint256 afterAdd; uint256 beforeRemove; uint256 afterRemove; uint256 beforeSwap; uint256 afterSwap; }', 'function getImmutables() view returns(Fixed)', 'function extsload(bytes32[]) view returns(bytes32[])', 'function isPool(address) view returns(bool)']);
const coin = parseAbi(['function symbol() view returns(string)', 'function decimals() view returns(uint8)']);
const ask = reader(pool), askCoin = reader(coin), word = (v: bigint): Hex => `0x${v.toString(16).padStart(64, '0')}`;
const at = (key: Hex | bigint, place: bigint) => keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [typeof key === 'bigint' ? word(BigInt.asUintN(256, key)) : key, place]));
/** Places of the pool's storage: what a bin holds (4), all shares of a bin (5), and the shares of one position in a bin (6). */
export const binSlots = (bins: readonly number[]) => [...bins.map(b => at(BigInt(b), 4n)), ...bins.map(b => at(BigInt(b), 5n))];
export const shareSlot = (owner: string, salt: bigint, bin: number) => at(keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint80' }, { type: 'int16' }], [owner as Address, salt, bin])), 6n);
const LOW = (1n << 104n) - 1n, HALF = (1n << 128n) - 1n;
/** Coins behind the shares of each bin. What traders paid stays in the bins and can't be told apart from what the price did. */
export function metricModel(position: PoolPosition, address: string, scale: [bigint, bigint], held: { bin: number; shares: bigint }[]): PoolModel {
  return {
    position,
    reads: [ask(address, 'extsload', [[word(0n), ...binSlots(held.map(b => b.bin))]])],
    parse: ([answer]) => {
      const words = (answer as Hex[] | null)?.map(BigInt); if (words?.length !== held.length * 2 + 1) return null;
      const raw: [bigint, bigint] = [0n, 0n];
      for (const [i, b] of held.entries()) {
        const inside = words[1 + i], all = words[1 + held.length + i]; if (!all) return null;
        raw[0] += (inside & LOW) * b.shares / all; raw[1] += (inside >> 104n & LOW) * b.shares / all;
      }
      return { amounts: raw.map((v, i) => whole(v / scale[i], position.tokens[i].decimals)), tick: Number(BigInt.asIntN(16, words[0] >> 8n)) };
    },
  };
}
export interface Proposed { pool: string; salt: bigint; bins: number[] }
/** What Metric's service says the wallet has. It is only a hint: everything is checked and read on the network. */
export async function proposedPositions(network: NetworkId, wallet: string, get: typeof fetch = fetch): Promise<Proposed[]> {
  const response = await get(`https://api.metric.xyz/public/v1/evm/${networks[network].id}/positions/${wallet}`, { signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json' } }); if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const rows = await response.json() as { poolAddress?: unknown; provider?: unknown; salt?: unknown; bins?: { binIdx?: unknown }[] }[]; if (!Array.isArray(rows)) throw new Error('Unexpected answer');
  return rows.map(r => {
    const bins = [...new Set((r.bins ?? []).map(b => Number(b.binIdx)))].sort((a, b) => a - b);
    if (typeof r.poolAddress !== 'string' || !isAddress(r.poolAddress, { strict: false }) || typeof r.provider !== 'string' || !same(r.provider, wallet) || typeof r.salt !== 'string' || !/^\d{1,25}$/.test(r.salt) || BigInt(r.salt) >= 1n << 80n || bins.some(b => !Number.isInteger(b) || Math.abs(b) > 500)) throw new Error('Unexpected answer');
    return { pool: r.poolAddress.toLowerCase(), salt: BigInt(r.salt), bins };
  }).filter(p => p.bins.length);
}
const MOST_POSITIONS = parameters.liquidityPools.mostPositions;
export async function readMetric(client: ChainClient, wallet: Address, block: bigint, network: NetworkId, proposed: typeof proposedPositions = proposedPositions): Promise<{ found: FoundPool[]; problems: Map<string, string> }> {
  const found: FoundPool[] = [], problems = new Map<string, string>(), kind = protocolDescriptions.find(d => d.protocol === 'metric')?.pools?.[0], factory = kind?.contracts?.factory?.[network];
  if (!kind || !factory) return { found, problems };
  let list: Proposed[]; try { list = await proposed(network, wallet); } catch { problems.set(kind.name, 'Metric did not say which positions the wallet has. What is there is unknown and left out.'); return { found, problems }; }
  if (list.length > MOST_POSITIONS) { problems.set(kind.name, `Only ${MOST_POSITIONS} of ${list.length} positions are shown.`); list = list.slice(0, MOST_POSITIONS); }
  if (!list.length) return { found, problems };
  const pools = [...new Set(list.map(p => p.pool))], run = async (groups: ReturnType<typeof ask>[][]) => split(await readAll(client, groups.flat(), block), groups.map(g => g.length));
  const [facts, shares] = await Promise.all([run(pools.map(p => [ask(factory, 'isPool', [p]), ask(p, 'getImmutables'), ask(p, 'extsload', [[word(1n)]])])), run(list.map(p => [ask(p.pool, 'extsload', [p.bins.map(b => shareSlot(wallet, p.salt, b))])]))]);
  type Fixed = { token0: string; token1: string; scale0: bigint; scale1: bigint; beforeRemove: bigint; afterRemove: bigint };
  const known = new Map(pools.map((p, i) => [p, { real: facts[i][0] === true, fixed: facts[i][1] as Fixed | null, totals: (facts[i][2] as Hex[] | null)?.[0] }])), coins = [...new Set([...known.values()].flatMap(k => k.real && k.fixed ? [k.fixed.token0, k.fixed.token1] : []).map(a => a.toLowerCase()))];
  const named = new Map((await run(coins.map(c => [askCoin(c, 'symbol'), askCoin(c, 'decimals')]))).map((r, i) => [coins[i], r] as const));
  list.forEach((p, i) => {
    const { real, fixed, totals } = known.get(p.pool)!, mine = shares[i][0] as Hex[] | null, pair = fixed ? [fixed.token0.toLowerCase(), fixed.token1.toLowerCase()] : [];
    if (!real || !fixed || !mine || pair.some(c => typeof named.get(c)?.[1] !== 'number')) { problems.set(kind.name, 'Some Metric positions could not be read. Their value is unknown and left out.'); return; }
    const held = p.bins.map((bin, k) => ({ bin, shares: BigInt(mine[k]) })).filter(b => b.shares > 0n); if (!held.length) return;
    const tokens = pair.map((address): PoolToken => ({ address, symbol: String(named.get(address)![0] ?? '?').slice(0, 40), decimals: named.get(address)![1] as number, balance: 0, fees: 0, priceUsd: null, valueUsd: null, feesUsd: null })), scale: [bigint, bigint] = [fixed.scale0, fixed.scale1];
    const position: PoolPosition = {
      id: `${p.pool}:${p.salt}`, pool: p.pool, liquidity: String(held.reduce((s, b) => s + b.shares, 0n)), bins: held.length, tickLower: held[0].bin, tickUpper: held.at(-1)!.bin + 1, tokens, liquidityUsd: null, feesUsd: null, netValueUsd: null,
      feeTier: null, inRange: null, feesInside: true, url: `https://app.metric.xyz/portfolio/pools/${networks[network].id}/${p.pool}`,
      notes: ['Worth the coins you would get for your shares of each bin today. Trading fees stay in the bins and can’t be told apart from what the price did.', ...(fixed.beforeRemove || fixed.afterRemove ? ['This pool asks another contract before it pays out, and that contract can refuse.'] : [])],
    };
    const total = totals ? BigInt(totals) : null;
    found.push({ exchange: 'metric', name: kind.name, model: metricModel(position, p.pool, scale, held), ...(total === null ? {} : { inside: [total & HALF, total >> 128n].map((v, k) => whole(v / scale[k], tokens[k].decimals)) }) });
  });
  return { found, problems };
}
