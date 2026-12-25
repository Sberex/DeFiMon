import { parseAbi, type Address } from 'viem';
import type { ExchangeResult, ExchangeShare } from '../../src/exchanges.js';
import { networkExplorers } from '../../src/networks.js';
import { readAll, reader, split, whole } from '../liquidity/reads.js';
import type { ChainClient } from '../rpc.js';
import { configuredTokenCategory, configuredWalletTokens } from '../token-registry.js';
import { EXCHANGES, label, remember } from './client.js';
/**
 * The pools of Gains (gUSDC, gDAI, gETH, …), each a share of the money that stands against the traders in one coin. Read from the
 * contracts. A locked deposit lies in the pool's own contract and belongs to whoever holds its ticket, an NFT, so the balance of the
 * wallet alone would miss it. Shares that were asked back stay in the wallet until they are collected.
 */
const APP = 'https://gains.trade/vault', USD = 8, PRICE = 18, LOOK_AHEAD = 4, FULL = 1000;
const NETWORKS = { arbitrum: { name: 'Arbitrum', exchange: '0xFF162c694eAA571f685030649814282eA457f169' }, base: { name: 'Base', exchange: '0x6cD5aC19a07518A8092eEFfDA4f1174C72704eeb' }, polygon: { name: 'Polygon', exchange: '0x209A9A01980377916851af2cA075C2b170452018' } } as const;
export type GainsChain = keyof typeof NETWORKS;
export const gainsAbi = parseAbi([
  'function getCollateralsCount() view returns (uint8)', 'function getGToken(uint8) view returns (address)', 'function getCollateralPriceUsd(uint8) view returns (uint256)',
  'function asset() view returns (address)', 'function lockedDepositNft() view returns (address)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function shareToAssetsPrice() view returns (uint256)', 'function withdrawEpochsTimelock() view returns (uint256)', 'function currentEpoch() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)', 'function totalSharesBeingWithdrawn(address) view returns (uint256)', 'function withdrawRequests(address, uint256) view returns (uint256)', 'function tokenOfOwnerByIndex(address, uint256) view returns (uint256)',
  'function getLockedDeposit(uint256) view returns ((address owner, uint256 shares, uint256 assetsDeposited, uint256 assetsDiscount, uint256 atTimestamp, uint256 lockDuration))',
]);
const ask = reader(gainsAbi), big = (x: unknown) => (x as bigint | null) ?? 0n, amountOf = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
interface Pool { address: Address; symbol: string; ticket: Address | null; coin: string; coinAddress: string; stable: boolean; decimals: number; /** Dollars for one share. */ worth: number | null; /** Dollars for one coin. */ price: number | null; wait: number | null; period: bigint }

export function createGains(chain: (network: GainsChain) => ChainClient, now: () => number = Date.now) {
  const keep = EXCHANGES.marketsMinutes * 60_000, ids = Object.keys(NETWORKS) as GainsChain[];
  const pools = Object.fromEntries(ids.map(id => [id, remember(keep, async (): Promise<Pool[]> => {
    const client = chain(id), { exchange } = NETWORKS[id], at = (await client.getBlock()).number, [count] = await readAll(client, [ask(exchange, 'getCollateralsCount')], at) as [number | null]; if (count === null) throw new Error('Gains named no pools');
    const all = Array.from({ length: count }, (_, i) => i + 1), found = await readAll(client, all.flatMap(i => [ask(exchange, 'getGToken', [i]), ask(exchange, 'getCollateralPriceUsd', [i])]), at), at0 = all.flatMap((_, i) => { const address = found[2 * i] as Address | null; if (!address) throw new Error('Gains did not name a pool'); return /^0x0+$/.test(address) ? [] : [{ address, price: found[2 * i + 1] as bigint | null }]; });
    const facts = split(await readAll(client, at0.flatMap(p => (['symbol', 'decimals', 'asset', 'lockedDepositNft', 'shareToAssetsPrice', 'withdrawEpochsTimelock', 'currentEpoch'] as const).map(f => ask(p.address, f))), at), at0.map(() => 7)), named = new Map(configuredWalletTokens(id).map(t => [t.address.toLowerCase(), t.symbol]));
    return at0.map((p, i): Pool => {
      const [symbol, decimals, asset, ticket, share, wait, period] = facts[i] as [string | null, number | null, Address | null, Address | null, bigint | null, bigint | null, bigint | null]; if (symbol === null || decimals === null || !asset || period === null) throw new Error('A pool of Gains did not answer');
      const price = p.price ? whole(p.price, USD) : null; return { address: p.address, symbol: label(symbol), ticket: ticket && !/^0x0+$/.test(ticket) ? ticket : null, coin: named.get(asset.toLowerCase()) ?? label(symbol).replace(/^g/, ''), coinAddress: asset.toLowerCase(), stable: configuredTokenCategory(id, asset) !== undefined && configuredTokenCategory(id, asset) !== 'Other', decimals, price, worth: share && price !== null ? whole(share, PRICE) * price : null, wait: wait === null ? null : Number(wait), period };
    });
  }, keep, now)])) as Record<GainsChain, () => Promise<Pool[]>>;

  async function read(id: GainsChain, wallet: Address, miss: (text: string) => void): Promise<ExchangeShare[]> {
    const client = chain(id), { name } = NETWORKS[id], [all, block] = await Promise.all([pools[id](), client.getBlock()]), at = block.number, tickets = all.map(p => p.ticket);
    const first = await readAll(client, all.flatMap((p, i) => [ask(p.address, 'balanceOf', [wallet]), ask(p.address, 'totalSharesBeingWithdrawn', [wallet]), ...(tickets[i] ? [ask(tickets[i]!, 'balanceOf', [wallet])] : [])]), at), mine = split(first, all.map((_, i) => tickets[i] ? 3 : 2)) as (bigint | null)[][];
    if (first.includes(null)) miss(`A balance in the pools of Gains on ${name} could not be read. The total may be too low.`);
    const shares: ExchangeShare[] = [];
    for (const [i, p] of all.entries()) {
      const [held, asked, locked] = mine[i]!.map(big) as [bigint, bigint, bigint?]; if (!held && !locked) continue;
      const ids = Array.from({ length: Math.min(Number(locked ?? 0n), FULL) }, (_, n) => BigInt(n)), epochs = asked > 0n ? Array.from({ length: LOOK_AHEAD }, (_, n) => p.period + BigInt(n)) : [];
      const [which, waits] = split(await readAll(client, [...ids.map(n => ask(tickets[i]!, 'tokenOfOwnerByIndex', [wallet, n])), ...epochs.map(e => ask(p.address, 'withdrawRequests', [wallet, e]))], at), [ids.length, epochs.length]) as [(bigint | null)[], (bigint | null)[]];
      const deposits = await readAll(client, which.filter(x => x !== null).map(x => ask(p.address, 'getLockedDeposit', [x])), at) as ({ shares: bigint; assetsDeposited: bigint; atTimestamp: bigint; lockDuration: bigint } | null)[];
      if (which.includes(null) || deposits.includes(null)) miss(`A locked deposit in ${p.symbol} on ${name} could not be read. It is left out of the total.`);
      if (p.worth === null) miss(`${p.symbol} on ${name} could not be valued. It is left out of the total.`);
      const wayOut = p.wait === null ? 'Ask for it, then collect it some days later' : p.wait === 0 ? 'At once' : `Ask for it, and collect it ${p.wait === 1 ? 'in the next period' : `${p.wait} periods later`}, only in that period. A period is about 3 days`;
      const row = (part: string, title: string, units: bigint, more: Partial<ExchangeShare>) => {
        const amount = whole(units, p.decimals), valueUsd = p.worth === null ? null : amount * p.worth; if (valueUsd !== null && valueUsd < EXCHANGES.smallestUsd) return;
        shares.push({ id: `${id}:${p.address.toLowerCase()}${part}`, name: title, kind: 'pool', url: `${networkExplorers[name]}/token/${p.address}`, amount, symbol: p.symbol, coin: p.coin, valueUsd, paidUsd: null, resultUsd: null, wayOut, ...(p.wait === null ? {} : { waitDays: p.wait * 3 }), freeOn: null, notes: [], ...(valueUsd === null ? {} : { holds: [{ symbol: p.coin, address: p.coinAddress, usd: valueUsd, stable: p.stable }] }), ...more });
      };
      const ready = big(waits[0]), notes = ['It earns the traders’ fees and stands against their trades.', ...(asked > 0n ? [`You asked for ${amountOf(whole(asked, p.decimals))} of them back.${ready > 0n ? ` ${amountOf(whole(ready, p.decimals))} can be collected now, before this period ends.` : ''}`] : [])];
      if (held > 0n) row('', `${p.symbol} on ${name}`, held, { notes, token: { chain: name, address: p.address } });
      deposits.forEach((d, n) => {
        if (!d) return; const free = Number(d.atTimestamp + d.lockDuration) * 1000, paid = p.stable && p.price !== null ? whole(d.assetsDeposited, p.decimals) * p.price : null, value = p.worth === null ? null : whole(d.shares, p.decimals) * p.worth;
        row(`:${which.filter(x => x !== null)[n]}`, `Locked ${p.symbol} on ${name}`, d.shares, { paidUsd: paid, resultUsd: paid === null || value === null ? null : value - paid, freeOn: free > now() ? free : null, ...(free > now() ? {} : { wayOut: `The lock is over. Unlock it, then: ${wayOut[0]!.toLowerCase()}${wayOut.slice(1)}` }), notes: [] });
      });
    }
    return shares;
  }

  return async function readGains(address: string): Promise<ExchangeResult> {
    const result: ExchangeResult = { exchange: 'gains', url: APP, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] }, miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    const all = await Promise.all(ids.map(id => read(id, address as Address, miss).catch(() => null))); if (all.every(r => r === null)) throw new Error('Gains did not answer');
    all.forEach((r, i) => { if (!r) miss(`The pools of Gains on ${NETWORKS[ids[i]!].name} did not answer. What the wallet has there is not in the total.`); else result.shares.push(...r); });
    result.shares.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)); return result;
  };
}
