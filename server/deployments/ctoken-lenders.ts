import type { Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { moonwellLosses } from './moonwell-losses.js';

/**
 * Lenders that run Compound v2's code (docs/lending/lending-specification.md, step 8). One controller holds a list of markets, and each
 * market lends one coin: whoever lends gets a token of the market whose coins grow. One more copy is one more line here.
 */
export interface CTokenLender {
  /** The reader that holds the position, and the lender's name in a market search. */
  protocol: string; name: string; network: NetworkId; comptroller: Address;
  /** The name of the account, because a wallet has one for all markets together. */
  title: string;
  /**
   * Where the controller keeps how much of a coin counts. `one`: a single number for borrowing and for the forced sale.
   * `two`: a second, higher one for the forced sale. `account`: it also depends on the group of similar coins that the wallet chose.
   */
  limits: 'one' | 'two' | 'account';
  /** What its rates count: blocks, or seconds under one of two function names. */
  clock: 'block' | 'second' | 'timestamp';
  /** Venus lends a dollar coin of its own beside the markets. */
  ownCoin?: { token: Address; symbol: string; decimals: number };
  /** Losses that the markets' own books don't name, by market, as DeFiMon counted them on that day. Their loans still add interest that nobody pays. */
  losses?: { on: string; share: Readonly<Record<string, number>> };
  /** Where a wallet looks after its position. */
  url: string;
}
// Venus: https://docs-v4.venus.io/deployed-contracts/markets. Its pools on Base ($42,000) and Optimism ($3,000) are left out for their size.
// BENQI: https://docs.benqi.fi/resources/contracts/core-markets. Compound v2: https://docs.compound.finance/v2/.
// Flux: https://docs.fluxfinance.com/addresses. Moonwell: https://docs.moonwell.fi/moonwell/protocol-information/contracts, without Optimism ($384,000).
// All read on chain on 26 December 2026.
export const ctokenLenders: readonly CTokenLender[] = [
  { protocol: 'venus', name: 'Venus', network: 'bsc', comptroller: '0xfD36E2c2a6789Db23113685031d7F16329158384', title: 'Core pool', limits: 'account', clock: 'block', ownCoin: { token: '0x4BD17003473389A42DAF6a0a729f6Fdb328BbBd7', symbol: 'VAI', decimals: 18 }, url: 'https://app.venus.io/' },
  { protocol: 'venus', name: 'Venus', network: 'ethereum', comptroller: '0x687a01ecF6d3907658f7A7c714749fAC32336D1B', title: 'Core pool', limits: 'two', clock: 'block', url: 'https://app.venus.io/' },
  { protocol: 'venus', name: 'Venus', network: 'arbitrum', comptroller: '0x317c1A5739F39046E20b08ac9BeEa3f10fD43326', title: 'Core pool', limits: 'two', clock: 'second', url: 'https://app.venus.io/' },
  { protocol: 'benqi', name: 'BENQI', network: 'avalanche', comptroller: '0x486Af39519B4Dc9a7fCcd318217352830E8AD9b4', title: 'Core markets', limits: 'one', clock: 'timestamp', url: 'https://app.benqi.fi/markets' },
  { protocol: 'compound-v2', name: 'Compound v2', network: 'ethereum', comptroller: '0x3d9819210A31b4961b30EF54bE2aeD79B9c9Cd3B', title: 'Compound v2 account', limits: 'one', clock: 'block', url: 'https://app.compound.finance/?market=v2' },
  { protocol: 'flux', name: 'Flux Finance', network: 'ethereum', comptroller: '0x95Af143a021DF745bc78e845b54591C53a8B3A51', title: 'Flux account', limits: 'one', clock: 'block', url: 'https://fluxfinance.com/' },
  { protocol: 'moonwell', name: 'Moonwell', network: 'base', comptroller: '0xfBb21d0380beE3312B33c4353c8936a0F13EF26C', title: 'Core markets', limits: 'one', clock: 'timestamp', losses: moonwellLosses, url: 'https://moonwell.fi/' },
];
export const ctokenLender = (protocol: string, network: NetworkId) => ctokenLenders.find(l => l.protocol === protocol && l.network === network);
export const ctokenProtocols = [...new Set(ctokenLenders.map(l => l.protocol))];
export const isCTokenLender = (protocol: string) => ctokenProtocols.includes(protocol);
export const ctokenCoverage = (l: CTokenLender) => `${l.name} on this network: every market of its ${l.protocol === 'venus' ? 'core pool' : 'account'}, coins that count as collateral and coins that don’t, loans${l.ownCoin ? `, ${l.ownCoin.symbol} loans` : ''} and unpaid rewards.${l.protocol === 'venus' ? ' Closed isolated pools, fixed-rate vaults and staked XVS are not covered.' : l.protocol === 'benqi' ? ' Isolated markets and staked QI are not covered.' : l.protocol === 'moonwell' ? ' Staked WELL is not covered. Moonwell’s vaults on Morpho are listed under Morpho.' : ''}`;
