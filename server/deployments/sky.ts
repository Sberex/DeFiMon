import type { Address } from 'viem';
// Official Sky Chainlog, https://chainlog.sky.money/api/mainnet/active.json,
// verified against app.sky.money's deployed earn configuration on 2026-12-05.
// Savings DAI: canonical Maker/Sky sDAI ERC-4626 deployment.
export const SKY_USDS = '0xdC035D45d973E3EC169d2276DDab16f1e407384F' as Address;
export const SKY_SAVINGS = [
  { address: '0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD', label: 'Sky Savings · sUSDS', asset: SKY_USDS, rate: 'ssr', rateAddress: '0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD', url: 'https://app.sky.money/earn/savings' },
  { address: '0x99CD4Ec3f88A45940936F469E4bB72A2A701EEB9', label: 'Sky Staking USDS · stUSDS', asset: SKY_USDS, rate: 'str', rateAddress: '0x99CD4Ec3f88A45940936F469E4bB72A2A701EEB9', url: 'https://app.sky.money/earn/stusds' },
  { address: '0x83F20F44975D03b1b09e64809B757c47f942BEeA', label: 'Sky legacy savings · sDAI', asset: '0x6B175474E89094C44Da98b954EedeAC495271d0F', rate: 'dsr', rateAddress: '0x197E90f9FAD81970bA7976f33CbD77088E5D7cf7', url: 'https://app.sky.money/earn' },
] as const;
export const SKY_REWARDS = [
  { address: '0x0650CAF159C5A49f711e8169D4336ECB9b950275', label: 'Sky USDS rewards · SKY', reward: '0x56072C95FAA701256059aa122697B133aDEd9279', symbol: 'SKY' },
  { address: '0x173e314C7635B45322cd8Cb14f44b312e079F3af', label: 'Sky USDS rewards · SPK', reward: '0xc20059e0317DE91738d13af027DfC4a50781b066', symbol: 'SPK' },
  { address: '0x4E41488C19cD35EB4de3083Fc3e204854c75c86a', label: 'Sky USDS rewards · GROVE', reward: '0xB30FE1Cf884B48a22a50D22a9282004F2c5E9406', symbol: 'GROVE' },
  { address: '0x10ab606B067C9C461d8893c47C7512472E19e2Ce', label: 'Sky USDS · Chronicle Points', reward: '0x0000000000000000000000000000000000000000', symbol: 'Chronicle Points' },
] as const;
export const SKY_COVERAGE = 'Ethereum Sky Savings (sUSDS), Staking USDS (stUSDS), legacy sDAI and the USDS SKY/SPK/GROVE/Chronicle reward pools. Direct holdings only; excludes SKY governance staking, linked accounts and partner fixed-term vaults. Unclaimed rewards are displayed separately and excluded from Net value.';
export const skyReceiptTokens = (network: string): Address[] => network === 'ethereum' ? SKY_SAVINGS.map(v => v.address) : [];
