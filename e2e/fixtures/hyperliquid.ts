import type { HyperliquidResult } from '../../src/hyperliquid';
const owner = '0x' + 'a'.repeat(40);
/** Fictional account with one of everything, in separate mode. Net value 120,500 USDC. */
export const hyperliquidFixture: HyperliquidResult = {
  status: 'ok', updatedAt: '2026-12-22T21:00:00.000Z', warnings: [], usdcUsd: 1,
  accounts: [{
    address: owner, name: null, mode: 'separate', perpUsdc: 14_400, margin: { ratio: 600 / 12_300, limit: 1 }, pools: [{ equityUsdc: 12_300, needsUsdc: 600, balances: false }], loanHealthFactor: 2.5, netUsdc: 120_500, officialUsdc: 120_510, unpriced: 0,
    perps: [
      { coin: 'BTC', dex: null, kind: 'crypto', side: 'long', size: 0.5, entryPrice: 50_000, markPrice: 48_000, liquidationPrice: 24_000, valueUsdc: 24_000, unrealizedPnlUsdc: -1_000, marginUsdc: 2_400, leverage: 10, isolated: false, needsUsdc: 600, pool: 0, fundingUsdc: -35, fundingApr: -0.1095 },
      { coin: 'TSLA', dex: 'xyz', kind: 'other', side: 'short', size: 10, entryPrice: 420, markPrice: 400, liquidationPrice: 600, valueUsdc: 4_000, unrealizedPnlUsdc: 200, marginUsdc: 2_100, leverage: 2, isolated: true, needsUsdc: 100, pool: null, fundingUsdc: 4, fundingApr: 0.05 },
    ],
    balances: [{ symbol: 'USDC', evmAddress: null, amount: 10_600, valueUsdc: 10_600 }, { symbol: 'UBTC', evmAddress: '0x9fdbda0a5e284c32744d2f17ee5c74b284993463', amount: 0.25, valueUsdc: 12_000 }, { symbol: 'DUST', evmAddress: null, amount: 1, valueUsdc: 0.001 }],
    loans: [{ symbol: 'HYPE', evmAddress: null, supplied: 100, borrowed: 0, suppliedUsdc: 7_000, borrowedUsdc: 0, supplyApr: 0, borrowApr: 0.05, ltv: 0.65 }, { symbol: 'USDC', evmAddress: null, supplied: 0, borrowed: 1_500, suppliedUsdc: 0, borrowedUsdc: 1_500, supplyApr: 0.028, borrowApr: 0.05, ltv: 0 }],
    vaults: [{ address: '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303', name: 'Hyperliquidity Provider (HLP)', equityUsdc: 71_000, leaderPartUsdc: 0, paidUsdc: 65_000, month: { days: 30, result: 0.0059, fall: 0.0066, largestFall: 0.0577 }, allTimePnlUsdc: 6_000, since: 1_734_786_976_034, lockedUntil: 1_798_200_000_000, vaultUsdc: 136_000_000, payableUsdc: 4_600_000, leaderFee: 0, leads: false, closed: false }],
    staked: { amount: 100, leaving: 10, valueUsdc: 7_000, freeOn: 1_798_300_000_000, suspended: 0, month: { rewards: 0.18, rewardsUsdc: 12.4, rate: 0.022, priceUsdc: -350 } },
  }],
};
