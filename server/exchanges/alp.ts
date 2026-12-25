import { parseAbi, type Address } from 'viem';
import type { ExchangeResult, ExchangeShare } from '../../src/exchanges.js';
import { networkExplorers } from '../../src/networks.js';
import { readAll, reader, whole } from '../liquidity/reads.js';
import type { ChainClient } from '../rpc.js';
import { configuredTokenCategory, configuredWalletTokens } from '../token-registry.js';
import { EXCHANGES, label, remember } from './client.js';
/**
 * ALP, a pool of Aster on BNB Chain, read from the contracts. Its price is the contract's own, worked out from the coins in the pool.
 * More than half of all shares are staked in Aster's contract, where the balance of a wallet does not show them.
 */
const ALP: Address = '0x4E47057f45adF24ba41375a175dA0357cB3480E5', ASTER: Address = '0x1b6F2d3844C6ae7D56ceb3C3643b9060ba28FEb0', NETWORK = 'Binance Smart Chain', SHARE = 18, PRICE = 8, DOLLARS = 18, HOUR = 3600;
export const alpAbi = parseAbi([
  'function balanceOf(address) view returns (uint256)', 'function stakeOf(address) view returns (uint256)', 'function alpPrice() view returns (uint256)', 'function coolingDuration() view returns (uint256)', 'function symbol() view returns (string)',
  'function totalValue() view returns ((address tokenAddress, int256 value, uint8 decimals, int256 valueUsd, uint16 targetWeight, uint16 feeBasisPoints, uint16 taxBasisPoints, bool dynamicFee)[])',
]);
const ask = reader(alpAbi), total = (all: number[]) => all.reduce((s, x) => s + x, 0);
export type ReadShares = (address: string, miss: (text: string) => void) => Promise<ExchangeShare[]>;

export function createAlp(chain: () => ChainClient, now: () => number = Date.now): ReadShares {
  const keep = EXCHANGES.marketsMinutes * 60_000;
  const pool = remember(keep, async () => {
    const client = chain(), at = (await client.getBlock()).number, [price, cooling, coins] = await readAll(client, [ask(ASTER, 'alpPrice'), ask(ASTER, 'coolingDuration'), ask(ASTER, 'totalValue')], at) as [bigint | null, bigint | null, readonly { tokenAddress: Address; valueUsd: bigint }[] | null];
    if (!price) throw new Error('No price for ALP');
    const held = (coins ?? []).map(c => ({ address: c.tokenAddress.toLowerCase(), usd: whole(c.valueUsd, DOLLARS) })).filter(c => c.usd > 0), all = total(held.map(c => c.usd)), named = new Map(configuredWalletTokens('bsc').map(t => [t.address.toLowerCase(), t.symbol])), names = await readAll(client, held.map(c => ask(c.address, 'symbol')), at);
    return { price: whole(price, PRICE), hours: cooling === null ? null : Math.round(Number(cooling) / HOUR), parts: held.map((c, i) => ({ symbol: named.get(c.address) ?? (names[i] ? label(names[i]) : 'Coin'), address: c.address, part: c.usd / all, stable: (configuredTokenCategory('bsc', c.address) ?? 'Other') !== 'Other' })) };
  }, keep, now);

  return async (address, miss) => {
    const wallet = address as Address, client = chain(), [held, staked] = await readAll(client, [ask(ALP, 'balanceOf', [wallet]), ask(ASTER, 'stakeOf', [wallet])], (await client.getBlock()).number) as [bigint | null, bigint | null];
    if (held === null || staked === null) miss('ALP, the pool of Aster on BNB Chain, could not be read in full. The total may be too low.');
    const units = (held ?? 0n) + (staked ?? 0n); if (!units) return [];
    const p = await pool().catch(() => null), amount = whole(units, SHARE), valueUsd = p && amount * p.price; if (!p) miss('ALP could not be valued. It is left out of the total.'); if (valueUsd !== null && valueUsd < EXCHANGES.smallestUsd) return [];
    const part = staked ? staked === units ? ' All of them are staked.' : ` ${whole(staked, SHARE).toLocaleString('en-US', { maximumFractionDigits: 2 })} of them are staked.` : '';
    return [{ id: 'alp', name: 'ALP', kind: 'pool', url: `${networkExplorers[NETWORK]}/token/${ALP}`, amount, symbol: 'ALP', coin: 'USDT', valueUsd, paidUsd: null, resultUsd: null, wayOut: `${p?.hours ? `${p.hours} hours after the last deposit` : 'Some time after the last deposit'}, for a small fee`, ...(p?.hours ? { waitDays: p.hours / 24 } : {}), freeOn: null, notes: [`It earns the traders’ fees and stands against their trades.${part}`], ...(p && valueUsd !== null ? { holds: p.parts.map(c => ({ symbol: c.symbol, address: c.address, usd: valueUsd * c.part, stable: c.stable })) } : {}), ...(held ? { token: { chain: NETWORK, address: ALP } } : {}) }];
  };
}

/** Aster's answer with the wallet's part of ALP. The pool shows even when the trading account is private or Aster's service is down. */
export const withAlp = (read: (address: string) => Promise<ExchangeResult>, shares: ReadShares) => async (address: string): Promise<ExchangeResult> => {
  const warnings: string[] = [], [main, more] = await Promise.allSettled([read(address), shares(address, text => { warnings.push(text); })]), pool = more.status === 'fulfilled' ? more.value : [];
  if (main.status === 'rejected' && !pool.length) throw main.reason; if (more.status === 'rejected') warnings.push('ALP, the pool of Aster on BNB Chain, could not be checked.');
  const r: ExchangeResult = main.status === 'fulfilled' ? main.value : { exchange: 'aster', url: 'https://www.asterdex.com', status: 'partial', updatedAt: new Date().toISOString(), warnings: ['Aster did not answer. The trading account is not in the total.'], accounts: [], shares: [] };
  return { ...r, status: warnings.length ? 'partial' : r.status, warnings: [...r.warnings, ...warnings], shares: [...r.shares, ...pool] };
};
