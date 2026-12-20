import type { RyskResult } from '../../src/rysk';
const owner = '0x' + '1'.repeat(40),
  series = '0x' + '2'.repeat(40);
const eth = { symbol: 'WETH', address: '0x' + '3'.repeat(40), decimals: 18, priceUsd: 3100 };
const usdc = { symbol: 'USDC', address: '0x' + '4'.repeat(40), decimals: 6, priceUsd: 1 };
export const ryskFixture: RyskResult = {
  chain: 'Ethereum',
  network: 'ethereum',
  timestamp: 1797785800,
  block: '26672927',
  status: 'partial',
  unknownVaults: [],
  warnings: ['No verified option marks.'],
  positions: [
    {
      id: ['ethereum', owner, 1, series].join(':'),
      owner,
      series,
      vault: '1',
      underlying: eth,
      collateral: eth,
      strikeAsset: usdc,
      put: false,
      expiry: 1798185600,
      state: 'active',
      quantity: 1,
      quantityRaw: '100000000',
      locked: 1,
      lockedRaw: '1000000000000000000',
      strike: 3200,
      strikeRaw: '320000000000',
      strikeUsd: 3200,
      grossUsd: 3100,
      intrinsicUsd: 0,
      netUsd: null,
      finalUsd: null,
      liabilityUsd: null,
      proceeds: [],
      premium: { amount: 60, token: usdc, raw: '60000000', tx: '0x' + '5'.repeat(64), block: '26672926' },
    },
  ],
};
