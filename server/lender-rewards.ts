import { decodeFunctionResult, encodeFunctionData, formatUnits, parseAbi, type Address } from 'viem';
import coins from '../config/token-matches.json' with { type: 'json' };
import type { LenderReward } from '../src/lender-rewards.js';
import type { NetworkId } from '../src/types.js';
import { tokenMetadata } from './market-liquidity.js';
import type { ChainClient } from './rpc.js';
/**
 * What the lenders themselves pay in their own coin, and whether it would arrive (Manifest rule 99). Each claim is tried in a
 * simulation at the same block: no transaction is sent and nothing is signed. A contract that has run out of coins owes them
 * on paper only.
 */
// compound-finance/comet main, deployments/*/*/roots.json, `rewards`. Each names COMP for its markets (read on chain, 26 December 2026).
export const COMPOUND_REWARDS: Partial<Record<NetworkId, Address>> = {
  ethereum: '0x1B0e765F6224C21223AeA2af16c1C46E38885a40', arbitrum: '0x88730d254A2f7e6AC8388c3198aFd694bA9f7fae', base: '0x123964802e6ABabBE1Bc9547D72Ef1B69B00A6b1',
  polygon: '0x45939657d1CA34A8FA39A924B71D28Fe8431e581', optimism: '0x443EA0340cb75a160F31A440722dec7b5bc3C2E9',
};
/** Ethereum's gauges are paid by one contract. On other networks each gauge names its own. */
const CURVE_MINTER: Address = '0xd061D61a4d941c39E5453435B6345Dc261C2fcE0';
const multicall = '0xcA11bde05977b3631167028862bE2a173976CA11';
const multiAbi = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)']);
const compoundAbi = parseAbi(['function getRewardOwed(address comet, address account) returns (address token, uint256 owed)', 'function claim(address comet, address src, bool shouldAccrue)']);
const gaugeAbi = parseAbi([
  'function integrate_fraction(address) view returns (uint256)', 'function claimable_tokens(address) returns (uint256)', 'function factory() view returns (address)', 'function mint(address gauge)',
  'function reward_count() view returns (uint256)', 'function reward_tokens(uint256) view returns (address)', 'function claimable_reward(address user, address token) view returns (uint256)', 'function claim_rewards(address user)',
]);
interface Raw { token: Address; owed: bigint; paid: boolean }
/** One row for each coin. */
async function byCoin(client: ChainClient, block: bigint, found: Raw[]): Promise<LenderReward[]> {
  const sums = new Map<string, { token: Address; owed: bigint; claimable: bigint }>();
  for (const { token, owed, paid } of found) if (owed > 0n) { const key = token.toLowerCase(), row = sums.get(key) ?? { token: key as Address, owed: 0n, claimable: 0n }; row.owed += owed; if (paid) row.claimable += owed; sums.set(key, row); }
  return Promise.all([...sums.values()].map(async ({ token, owed, claimable }) => { const { symbol, decimals } = await tokenMetadata(client, token, block); return { symbol, address: token, owed: Number(formatUnits(owed, decimals)), claimable: Number(formatUnits(claimable, decimals)), priceUsd: null }; }));
}
/** Compound: every market is asked what it owes, and then all claims are tried one after the other, so that they share the coins the contract holds. Null when it can't be read. */
export async function readCompoundRewards(client: ChainClient, wallet: Address, block: bigint, network: NetworkId, markets: Address[]): Promise<LenderReward[] | null> {
  const target = COMPOUND_REWARDS[network]; if (!target || !markets.length) return null;
  try {
    const calls = [...markets.map(m => encodeFunctionData({ abi: compoundAbi, functionName: 'getRewardOwed', args: [m, wallet] })), ...markets.map(m => encodeFunctionData({ abi: compoundAbi, functionName: 'claim', args: [m, wallet, true] }))];
    const { data } = await client.call({ to: multicall, data: encodeFunctionData({ abi: multiAbi, functionName: 'aggregate3', args: [calls.map(callData => ({ target, allowFailure: true, callData }))] }), blockNumber: block });
    const rows = data && decodeFunctionResult({ abi: multiAbi, functionName: 'aggregate3', data });
    if (!rows || rows.length !== calls.length || rows.slice(0, markets.length).some(r => !r.success)) return null;
    return await byCoin(client, block, markets.map((_, i) => { const [token, owed] = decodeFunctionResult({ abi: compoundAbi, functionName: 'getRewardOwed', data: rows[i]!.returnData }); return { token, owed, paid: rows[markets.length + i]!.success }; }));
  } catch { return null; }
}
/** Curve: CRV and other coins for shares that are, or once were, staked in a gauge. Null when it can't be read. */
export async function readCurveRewards(client: ChainClient, wallet: Address, block: bigint, network: NetworkId, gauges: Address[]): Promise<LenderReward[] | null> {
  const crv = (coins.CRV as Record<string, unknown>)[network] as Address | undefined; if (!crv) return null; if (!gauges.length) return [];
  const at = { blockNumber: block, abi: gaugeAbi } as const, works = (work: Promise<unknown>) => work.then(() => true, () => false);
  try {
    // Zero for a wallet that never staked there. Working out what waits is far more expensive, so the others are left alone.
    const staked = await client.multicall({ blockNumber: block, allowFailure: false, contracts: gauges.map(address => ({ address, abi: gaugeAbi, functionName: 'integrate_fraction', args: [wallet] }) as const) });
    const found = await Promise.all(gauges.filter((_, i) => staked[i]! > 0n).map(async (address): Promise<Raw[]> => {
      const [owed, count, minter] = await Promise.all([client.simulateContract({ ...at, address, functionName: 'claimable_tokens', args: [wallet] }).then(r => r.result), client.readContract({ ...at, address, functionName: 'reward_count' }), network === 'ethereum' ? CURVE_MINTER : client.readContract({ ...at, address, functionName: 'factory' })]);
      const tokens = await Promise.all(Array.from({ length: Number(count) }, (_, i) => client.readContract({ ...at, address, functionName: 'reward_tokens', args: [BigInt(i)] })));
      const more = await Promise.all(tokens.map(async token => ({ token, owed: await client.readContract({ ...at, address, functionName: 'claimable_reward', args: [wallet, token] }) })));
      const [mints, pays] = await Promise.all([owed > 0n && works(client.simulateContract({ ...at, address: minter, functionName: 'mint', args: [address], account: wallet })), more.some(m => m.owed > 0n) && works(client.simulateContract({ ...at, address, functionName: 'claim_rewards', args: [wallet], account: wallet }))]);
      return [{ token: crv, owed, paid: mints }, ...more.map(m => ({ ...m, paid: pays }))];
    }));
    return await byCoin(client, block, found.flat());
  } catch { return null; }
}
