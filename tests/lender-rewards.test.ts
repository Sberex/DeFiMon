import { decodeFunctionData, encodeFunctionResult, parseAbi } from 'viem';
import { expect, it } from 'vitest';
import { COMPOUND_REWARDS, readCompoundRewards, readCurveRewards } from '../server/lender-rewards';
import type { ChainClient } from '../server/rpc';
import { applyProtocolUsdPrices } from '../server/usd-valuation';
import { lenderRewards, notPaidOut, type LenderReward } from '../src/lender-rewards';
import { networkNetValues } from '../src/network-net-values';
import { orderOverviewMarkets } from '../src/overview-order';
import { portfolioTotals } from '../src/portfolio-totals';
import type { Portfolio, ProtocolResult } from '../src/types';
import { compactPortfolio } from '../src/wallet-snapshot-compact';
// A lender's own coin counts from the moment it can really be claimed (Manifest rule 99).
const wallet = `0x${'1'.repeat(40)}` as const, A = `0x${'a'.repeat(40)}` as const, B = `0x${'b'.repeat(40)}` as const, COMP = `0x${'c'.repeat(40)}` as const, OTHER = `0x${'d'.repeat(40)}` as const, E18 = 10n ** 18n;
const multi = parseAbi(['function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])']);
const compound = parseAbi(['function getRewardOwed(address comet, address account) returns (address token, uint256 owed)', 'function claim(address comet, address src, bool shouldAccrue)']);
/** A reward contract that holds a number of coins, and pays claims one after the other until they run out. */
const contract = (owed: Record<string, bigint>, held: bigint) => ({
  call: async ({ data, blockNumber }: { data: `0x${string}`; blockNumber: bigint }) => {
    expect(blockNumber).toBe(9n); let left = held;
    return { data: encodeFunctionResult({ abi: multi, functionName: 'aggregate3', result: decodeFunctionData({ abi: multi, data }).args[0].map(c => {
      expect(c.target).toBe(COMPOUND_REWARDS.base); const { functionName, args } = decodeFunctionData({ abi: compound, data: c.callData }), waits = owed[args[0].toLowerCase()]!; expect(args[1]).toBe(wallet);
      if (functionName === 'getRewardOwed') return { success: true, returnData: encodeFunctionResult({ abi: compound, functionName, result: [COMP, waits] }) };
      if (waits > left) return { success: false, returnData: '0x' as const }; left -= waits; return { success: true, returnData: '0x' as const };
    }) }) };
  },
  readContract: async ({ functionName }: { functionName: string }) => functionName === 'decimals' ? 18 : 'COMP',
}) as unknown as ChainClient;
it('Compound: owed coins count only as far as the contract can pay them', async () => {
  const read = (owed: bigint[], held: bigint) => readCompoundRewards(contract({ [A]: owed[0]!, [B]: owed[1]! }, held), wallet, 9n, 'base', [A, B]);
  expect(await read([5n * E18, 2n * E18], 100n * E18)).toEqual([{ symbol: 'COMP', address: COMP, owed: 7, claimable: 7, priceUsd: null }]);
  // An empty contract pays nobody, and one that holds 6 can't pay 5 and 2.
  expect(await read([5n * E18, 2n * E18], 0n)).toMatchObject([{ owed: 7, claimable: 0 }]); expect(await read([5n * E18, 2n * E18], 6n * E18)).toMatchObject([{ owed: 7, claimable: 5 }]);
  expect(await read([0n, 0n], 0n)).toEqual([]);
});
it('an answer that can’t be read is Not known, never zero', async () => {
  const broken = { call: async () => { throw Error('private-provider-key'); }, multicall: async () => { throw Error('private-provider-key'); } } as unknown as ChainClient;
  expect(await readCompoundRewards(broken, wallet, 9n, 'base', [A])).toBeNull(); expect(await readCurveRewards(broken, wallet, 9n, 'ethereum', [A])).toBeNull(); expect(await readCurveRewards(broken, wallet, 9n, 'ethereum', [])).toEqual([]);
});
it('Curve: asks only gauges where the wallet staked, and tries the claim', async () => {
  const asked: string[] = [], curve = (mints: boolean) => ({
    multicall: async ({ contracts }: { contracts: { address: string }[] }) => contracts.map(c => c.address === A ? 5n : 0n),
    simulateContract: async ({ address, functionName, account }: { address: string; functionName: string; account?: string }) => { asked.push(`${functionName}:${address}`); if (functionName === 'claimable_tokens') return { result: 3n * E18 }; expect(account).toBe(wallet); if (functionName === 'mint' && !mints) throw Error('reverted'); return {}; },
    readContract: async ({ functionName }: { functionName: string }) => ({ reward_count: 1n, reward_tokens: OTHER, claimable_reward: 4n * E18, factory: B, decimals: 18, symbol: 'X' } as Record<string, unknown>)[functionName],
  }) as unknown as ChainClient;
  expect(await readCurveRewards(curve(true), wallet, 9n, 'arbitrum', [A, B])).toMatchObject([{ owed: 3, claimable: 3 }, { address: OTHER, owed: 4, claimable: 4 }]);
  expect(asked).toEqual([`claimable_tokens:${A}`, `mint:${B}`, `claim_rewards:${A}`]);
  expect(await readCurveRewards(curve(false), wallet, 9n, 'ethereum', [A])).toMatchObject([{ owed: 3, claimable: 0 }, { claimable: 4 }]);
});

const reward = (more: Partial<LenderReward> = {}): LenderReward => ({ symbol: 'COMP', address: COMP, owed: 10, claimable: 10, priceUsd: 20, ...more });
const lender = (rewards: LenderReward[] | null | undefined): ProtocolResult => ({ id: 'compound', name: 'Compound', chain: 'Base', status: 'ok', coverage: '', positions: [], ...(rewards === undefined ? {} : { rewards }) });
const portfolio = (...protocols: ProtocolResult[]): Portfolio => ({ address: wallet, chain: 'All networks', blockNumber: '1', updatedAt: '2026-12-26T00:00:00Z', protocols, wallets: [], uniswap: [] }) as unknown as Portfolio;
const none = { address: wallet, status: 'ok', networks: [] } as never;
it('counts in net value and on its network, also when the loan or deposit is gone', () => {
  const p = portfolio(lender([reward()])); expect(portfolioTotals(p, none).netPortfolioValue).toBe(200); expect(networkNetValues(p, none)).toEqual([{ chain: 'Base', netValueUsd: 200 }]);
  expect(orderOverviewMarkets(p.protocols)).toMatchObject({ active: [{ id: 'compound' }], zeroSupply: [] }); expect(compactPortfolio(p).protocols).toMatchObject([{ rewards: [{ owed: 10 }] }]);
  // What the contract can't pay out stands beside net value, not in it.
  const dry = portfolio(lender([reward({ claimable: 0 })])); expect(portfolioTotals(dry, none).netPortfolioValue).toBe(0); expect(notPaidOut(reward({ claimable: 0 }))).toBe(10); expect(networkNetValues(dry, none)).toEqual([]);
});
it('a reward that is not known makes the totals partial', () => {
  expect(lenderRewards([lender(null)])).toMatchObject({ partial: true, valueUsd: 0 }); expect(portfolioTotals(portfolio(lender(null)), none).partialCoverage).toBe(true);
  expect(lenderRewards([lender([reward({ priceUsd: null })])])).toMatchObject({ partial: true }); expect(lenderRewards([lender([reward({ priceUsd: null, claimable: 0 })]), lender(undefined)])).toMatchObject({ partial: false });
});
it('gets the price that the coin has everywhere else', async () => {
  const quote = { priceUsd: 25, source: { kind: 'market' as const } } as never;
  const [p] = await applyProtocolUsdPrices([lender([reward({ priceUsd: null })])], 'base', undefined, async () => new Map(), async (_, asked) => { expect(asked).toEqual([COMP]); return new Map([[COMP, quote]]); });
  expect(p!.rewards).toMatchObject([{ priceUsd: 25 }]); expect(p).not.toHaveProperty('message');
});
