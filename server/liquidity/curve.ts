import { parseAbi } from 'viem';
import type { PoolPosition } from '../../src/pools.js';
import type { CatalogShare } from './catalog.js';
import type { CountedReading } from './profit.js';
import { reader, whole, type Read } from './reads.js';
/**
 * Curve. Every pool, stable or not, pays each owner the same share of all its balances, so the value is balances × LP ÷ supply.
 * `virtual_price` is not a price: it only says how much the pool grew, and that is the fee counter.
 */
const pool = parseAbi(['function balances(uint256) view returns(uint256)', 'function get_virtual_price() view returns(uint256)', 'function stored_rates() view returns(uint256[])', 'function totalSupply() view returns(uint256)']);
const signedPool = parseAbi(['function balances(int128) view returns(uint256)']);
const lido = parseAbi(['function getPooledEthByShares(uint256) view returns(uint256)']), aave = parseAbi(['function getReserveNormalizedIncome(address) view returns(uint256)']);
const ask = reader(pool), askSigned = reader(signedPool);
/** Coins whose balance grows in a wallet, and the read that says by how much. Lido's own contract; Aave v2's lending pool. */
const AAVE_V2 = '0x7d2768de32b0b80b7a3454c06bdac94a69ddc7a9';
export const growingCoins: Record<string, Read> = {
  '0xae7ab96520de3a18e5e111b5eaab095312d7fe84': reader(lido)('0xae7ab96520de3a18e5e111b5eaab095312d7fe84', 'getPooledEthByShares', [10n ** 27n]),
  '0x028171bca77440897b824ca71d1c56cac55b68a3': reader(aave)(AAVE_V2, 'getReserveNormalizedIncome', ['0x6b175474e89094c44da98b954eedeac495271d0f']),
  '0xbcca60bb61934080951369a648fb03df4f96263c': reader(aave)(AAVE_V2, 'getReserveNormalizedIncome', ['0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48']),
  '0x3ed3b47dd13ec9a98b44e6204a523e766b225811': reader(aave)(AAVE_V2, 'getReserveNormalizedIncome', ['0xdac17f958d2ee523a2206206994597c13d831ec7']),
};
/** They grow in a wallet as well, but nobody can say by how much for a pool, so the result is a little too good or too bad. */
export const uncertainGrowth = new Set(['0x2a8e1e676ec238d8a992307b495b45b3feaa5e86', '0x856c4efb76c1d1ae02e20ceb03a2a6a08b0b8dc3']);
/** The coins a position is shown in: the LP token of another pool is opened into that pool's coins (Manifest rule 41). */
export const curveCoins = (share: CatalogShare) => share.coins.flatMap(c => share.base && c === share.base.lp ? share.base.coins : [c]);
export function curveReads(position: PoolPosition, share: CatalogShare, units: bigint): { reads: Read[]; parse: (rows: unknown[]) => (CountedReading & { share: number }) | null } {
  const balances = (at: { pool: string; coins: string[]; signed?: true }) => at.coins.map((_, i) => (at.signed ? askSigned : ask)(at.pool, 'balances', [BigInt(i)])), n = share.coins.length, base = share.base, b = base?.coins.length ?? 0;
  const grow = curveCoins(share).map((c, i) => ({ i, read: growingCoins[c] })).filter(g => g.read);
  const reads = [ask(share.pool, 'get_virtual_price'), ask(share.lp ?? share.pool, 'totalSupply'), ask(share.pool, 'stored_rates'), ...balances(share), ...(base ? [ask(base.lp, 'totalSupply'), ask(base.pool, 'stored_rates'), ...balances(base)] : []), ...grow.map(g => g.read)];
  return { reads, parse: rows => {
    const [price, supply, rates] = rows as [bigint | null, bigint | null, readonly bigint[] | null], own = rows.slice(3, 3 + n) as (bigint | null)[];
    if (!price || !supply || own.some(v => v === null)) return null;
    const baseSupply = rows[3 + n] as bigint | null, baseRates = rows[4 + n] as readonly bigint[] | null, below = rows.slice(5 + n, 5 + n + b) as (bigint | null)[], after = 3 + n + (base ? 2 + b : 0);
    if (base && (!baseSupply || below.some(v => v === null))) return null;
    const amounts: number[] = [], rate: (number | null)[] = []; let at = 0;
    share.coins.forEach((c, i) => {
      const mine = own[i]! * units / supply;
      if (base && c === base.lp) below.forEach((v, j) => { amounts.push(whole(v! * mine / baseSupply!, position.tokens[at++].decimals)); rate.push(baseRates?.[j] ? Number(baseRates[j]) : null); });
      else { amounts.push(whole(mine, position.tokens[at++].decimals)); rate.push(rates?.[i] ? Number(rates[i]) : null); }
    });
    const grows: (number | null)[] = amounts.map(() => null); grow.forEach((g, i) => { const v = rows[after + i] as bigint | null; grows[g.i] = v ? Number(v) : null; });
    return { amounts, ...(share.mixed ? {} : { index: Number(price) }), rates: rate, grows, share: Number(units) / Number(supply) };
  } };
}
