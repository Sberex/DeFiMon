import { decodeFunctionResult, encodeFunctionData, formatUnits, parseAbi, type Address, type Hex } from 'viem';
import type { LenderReward } from '../src/lender-rewards.js';
import type { CTokenLender } from './deployments/ctoken-lenders.js';
import { tokenMetadata } from './market-liquidity.js';
import { networks } from './networks.js';
import type { ChainClient } from './rpc.js';
/**
 * The coins that lenders with Compound v2's code pay on top (Manifest rule 99): XVS at Venus, QI and AVAX at BENQI, COMP at
 * Compound v2, WELL and USDC at Moonwell. The claim is tried in a simulation: what the wallet would have more afterwards is
 * claimable, and what is still written down for it is owed on paper only.
 */
const multicall: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';
const abi = parseAbi([
  'struct Pending { address vToken; address rewardToken; uint256 amount; }', 'struct Emission { address emissionToken; uint256 totalAmount; uint256 supplySide; uint256 borrowSide; }', 'struct MarketRewards { address mToken; Emission[] rewards; }',
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)', 'function getEthBalance(address) view returns (uint256)', 'function balanceOf(address) view returns (uint256)',
  'function getXVSAddress() view returns (address)', 'function venusAccrued(address) view returns (uint256)', 'function claimVenus(address holder, address[] markets)', 'function prime() view returns (address)', 'function getPendingRewards(address user) view returns (Pending[])', 'function claimInterest(address market, address user) returns (uint256)',
  'function qiAddress() view returns (address)', 'function rewardAccrued(uint8 kind, address) view returns (uint256)', 'function claimReward(uint8 kind, address holder)', 'function claimReward(address holder)',
  'function getCompAddress() view returns (address)', 'function compAccrued(address) view returns (uint256)', 'function claimComp(address holder, address[] markets)',
  'function rewardDistributor() view returns (address)', 'function getOutstandingRewardsForUser(address user) view returns (MarketRewards[])',
  'function getRewardDistributors() view returns (address[])', 'function rewardToken() view returns (address)', 'function rewardTokenAccrued(address) view returns (uint256)', 'function claimRewardToken(address holder)',
]);
interface Call { target: Address; callData: Hex }
/** `owed` reads what is still written down for the wallet, coin by coin. `claims` ask the lender to pay. */
interface Plan { coins: (Address | null)[]; claims: Call[]; owed: { call: Call; read(data: Hex): Map<string, bigint> }[] }
const NATIVE = '', keyOf = (coin: Address | null) => coin?.toLowerCase() ?? NATIVE;
export async function readCTokenRewards(client: ChainClient, { protocol, comptroller, network, limits }: CTokenLender, wallet: Address, used: Address[], blockNumber: bigint): Promise<LenderReward[] | null | undefined> {
  if (protocol === 'flux') return undefined;
  const ask = <T,>(address: Address, functionName: string, args: readonly unknown[] = []) => client.readContract({ address, abi, functionName, args, blockNumber } as never) as Promise<T>;
  const call = (target: Address, functionName: string, args: readonly unknown[] = []): Call => ({ target, callData: encodeFunctionData({ abi, functionName, args } as never) }), decode = <T,>(functionName: string, data: Hex) => decodeFunctionResult({ abi, functionName, data } as never) as T;
  const one = (coin: Address | null, target: Address, functionName: string, args: readonly unknown[]) => ({ call: call(target, functionName, args), read: (data: Hex) => new Map([[keyOf(coin), decode<bigint>(functionName, data)]]) });
  const plan = async (): Promise<Plan> => {
    if (protocol === 'benqi') { const qi = await ask<Address>(comptroller, 'qiAddress'); return { coins: [qi, null], claims: [call(comptroller, 'claimReward', [0, wallet]), call(comptroller, 'claimReward', [1, wallet])], owed: [one(qi, comptroller, 'rewardAccrued', [0, wallet]), one(null, comptroller, 'rewardAccrued', [1, wallet])] }; }
    if (protocol === 'compound-v2') { const comp = await ask<Address>(comptroller, 'getCompAddress'); return { coins: [comp], claims: [call(comptroller, 'claimComp', [wallet, used])], owed: [one(comp, comptroller, 'compAccrued', [wallet])] }; }
    if (protocol === 'moonwell') {
      const payer = await ask<Address>(comptroller, 'rewardDistributor'), read = (data: Hex) => { const sums = new Map<string, bigint>(); for (const m of decode<readonly { rewards: readonly { emissionToken: Address; totalAmount: bigint }[] }[]>('getOutstandingRewardsForUser', data)) for (const r of m.rewards) sums.set(keyOf(r.emissionToken), (sums.get(keyOf(r.emissionToken)) ?? 0n) + r.totalAmount); return sums; };
      const owed = call(payer, 'getOutstandingRewardsForUser', [wallet]), now = await client.call({ to: payer, data: owed.callData, blockNumber });
      return { coins: now.data ? [...read(now.data)].filter(([, x]) => x > 0n).map(([coin]) => coin as Address) : [], claims: [call(comptroller, 'claimReward', [wallet])], owed: [{ call: owed, read }] };
    }
    if (limits === 'two') {
      const payers = await ask<readonly Address[]>(comptroller, 'getRewardDistributors'), coins = await Promise.all(payers.map(p => ask<Address>(p, 'rewardToken')));
      return { coins: [...new Map(coins.map(c => [keyOf(c), c])).values()], claims: payers.map(p => call(p, 'claimRewardToken', [wallet])), owed: payers.map((p, i) => one(coins[i]!, p, 'rewardTokenAccrued', [wallet])) };
    }
    const [xvs, prime] = await Promise.all([ask<Address>(comptroller, 'getXVSAddress'), ask<Address>(comptroller, 'prime')]);
    const extra = await ask<readonly { vToken: Address; rewardToken: Address; amount: bigint }[]>(prime, 'getPendingRewards', [wallet]), due = extra.filter(e => e.amount > 0n);
    const read = (data: Hex) => new Map(decode<typeof extra>('getPendingRewards', data).map(e => [keyOf(e.rewardToken), e.amount]));
    return { coins: [xvs, ...due.map(e => e.rewardToken)], claims: [call(comptroller, 'claimVenus', [wallet, used]), ...due.map(e => call(prime, 'claimInterest', [e.vToken, wallet]))], owed: [one(xvs, comptroller, 'venusAccrued', [wallet]), ...(due.length ? [{ call: call(prime, 'getPendingRewards', [wallet]), read }] : [])] };
  };
  try {
    const { coins, claims, owed } = await plan(); if (!coins.length) return [];
    const balances = coins.map(coin => coin ? call(coin, 'balanceOf', [wallet]) : call(multicall, 'getEthBalance', [wallet]));
    const calls = [...balances, ...claims, ...balances, ...owed.map(o => o.call)], { data } = await client.call({ to: multicall, data: encodeFunctionData({ abi, functionName: 'aggregate3', args: [calls.map(c => ({ ...c, allowFailure: true }))] }), blockNumber });
    const rows = data && decodeFunctionResult({ abi, functionName: 'aggregate3', data }), after = coins.length + claims.length; if (!rows || rows.length !== calls.length) return null;
    const amount = (i: number) => { const row = rows[i]!; if (!row.success) throw new Error('A balance could not be read'); return decode<bigint>('balanceOf', row.returnData); };
    const left = new Map<string, bigint>(); owed.forEach(({ read }, i) => { const row = rows[after + coins.length + i]!; if (!row.success) throw new Error('What is owed could not be read'); for (const [coin, x] of read(row.returnData)) left.set(coin, (left.get(coin) ?? 0n) + x); });
    const found = coins.map((coin, i) => ({ coin, paid: amount(after + i) - amount(i), unpaid: left.get(keyOf(coin)) ?? 0n })).filter(f => f.paid > 0n || f.unpaid > 0n);
    return await Promise.all(found.map(async ({ coin, paid, unpaid }) => {
      const { symbol, decimals } = coin ? await tokenMetadata(client, coin, blockNumber) : { symbol: networks[network].nativeSymbol, decimals: 18 }, count = (x: bigint) => Number(formatUnits(x, decimals));
      return { symbol, address: (coin ?? networks[network].wrappedNative).toLowerCase(), owed: count(paid + unpaid), claimable: count(paid), priceUsd: null };
    }));
  } catch { return null; }
}
