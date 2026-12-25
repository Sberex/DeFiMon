import type { PoolResult } from '../../src/pools';
const USDC = '0xb88339cb7199b77e23db6e890353e22632ba630f', HYPE = '0x5555555555555555555555555555555555555555', VAULT = '0xade51f1c5de15010adacccf2d19ad0d0bb610204';
const usdc = (amount: number) => ({ address: USDC, symbol: 'USDC', amount, usd: amount });
/** Two shares of option vaults with made-up amounts: a promise that is far away, and one that counts as used. */
export const ryskShares: PoolResult = {
  network: 'hyperevm', chain: 'HyperEVM', exchange: 'rysk', name: 'Rysk vaults', status: 'ok', blockNumber: '54828203', receiptTokens: [], coverage: 'Read from the contracts at one block.',
  positions: [{
    id: VAULT, pool: VAULT, name: 'Accumulator HYPE', liquidity: '1500', tokens: [{ address: USDC, symbol: 'USDC', decimals: 6, balance: 112_209.13, fees: 0, priceUsd: 1, valueUsd: 112_209.13, feesUsd: 0 }], liquidityUsd: 112_209.13, feesUsd: 0, netValueUsd: 112_209.13, feeTier: null, inRange: null, feesInside: true, url: 'https://app.rysk.finance/accumulator/', notes: [],
    profit: { days: 24.8, startBlock: '', endBlock: '54828203', averageUsd: 97_500, resultUsd: 5_000, feesUsd: null, impermanentLossUsd: null },
    share: {
      kind: 'options', shares: 1500, places: [{ where: 'collect', shares: 1500 }], perShareUsd: 66.6667, official: { usd: 66.34, at: 1_797_594_441 }, held: [usdc(100_000)], queued: [usdc(10_000)], ready: [usdc(2_209.13)], paid: { coins: [usdc(95_000)], usd: 95_000, at: 1_796_053_195 }, against: 'keeping USDC',
      options: [{ address: HYPE, symbol: 'HYPE', priceUsd: 70, put: true, quantity: 1800, strike: 55, strikeSymbol: 'USDC', strikeUsd: 55, expiry: 1_798_790_400, used: false }],
      exit: 'Rysk handles withdrawals on Fridays, between two rounds of options, always for all shares you ask for. You get the coin instead of dollars when the options were used. A deposit that waits can’t be taken back by you.',
    },
  }, {
    id: '0xa26801f689fbdf0ff96eff52077b958d1062ba85', pool: '0xa26801f689fbdf0ff96eff52077b958d1062ba85', name: 'Hyperion HiHYPE/USDC PUT', liquidity: '100', tokens: [{ address: HYPE, symbol: 'WHYPE', decimals: 18, balance: 50, fees: 0, priceUsd: 70, valueUsd: 3500, feesUsd: 0 }], liquidityUsd: 3500, feesUsd: 0, netValueUsd: 3500, feeTier: null, inRange: null, feesInside: true, url: 'https://premium.rysk.finance/', notes: [],
    profit: { days: 14, startBlock: '1', endBlock: '2', averageUsd: 3750, resultUsd: -500, feesUsd: null, impermanentLossUsd: null },
    share: { kind: 'options', shares: 100, places: [{ where: 'wallet', shares: 90 }, { where: 'leaving', shares: 10 }], perShareUsd: 35, official: { usd: 40, at: 1_797_594_441 }, held: [{ address: HYPE, symbol: 'WHYPE', amount: 50, usd: 3500 }], queued: [], ready: [], against: 'keeping USDC', options: [{ address: HYPE, symbol: 'HYPE', priceUsd: 70, put: true, quantity: 50, strike: 80, strikeSymbol: 'USDC', strikeUsd: 80, expiry: 1_798_790_400, used: true }], exit: 'The vault’s manager handles withdrawals between two rounds of options.' },
  }],
};
