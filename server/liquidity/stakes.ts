import { parseAbi, type Address, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { PoolReward } from '../../src/pools.js';
import type { ChainClient } from '../rpc.js';
import type { StakeKind } from './catalog.js';
import { poolContract } from '../protocol-descriptions.js';
import { readAll, reader, split, whole, type Read } from './reads.js';
/**
 * Places that keep a pool share for its owner and pay a coin for it. For each one: what waits for the owner now, and the counters
 * that say what one staked unit earned between two moments (Manifest rules 41 and 45).
 */
export interface StakeRewards {
  rewards: PoolReward[];
  /** One for each reward: how much one step of its counter pays. */
  counters: { units: bigint; scale: bigint; decimals: number }[];
  reads: Read[];
  earned: (rows: unknown[]) => (bigint | null)[];
}
export interface StakedShare { kind: StakeKind; at: string; units: bigint }
const E18 = 10n ** 18n, E27 = 10n ** 27n;
const gauge = parseAbi(['function claimable_tokens(address) view returns(uint256)', 'function working_balances(address) view returns(uint256)', 'function integrate_fraction(address) view returns(uint256)', 'function integrate_inv_supply_of(address) view returns(uint256)', 'function reward_tokens(uint256) view returns(address)', 'function claimable_reward(address,address) view returns(uint256)', 'function totalSupply() view returns(uint256)', 'function factory() view returns(address)', 'function minted(address,address) view returns(uint256)', 'function getCurrentBlockTimestamp() view returns(uint256)']);
const convex = parseAbi(['function earned(address) view returns(uint256)', 'function rewardPerToken() view returns(uint256)', 'function extraRewardsLength() view returns(uint256)', 'function extraRewards(uint256) view returns(address)', 'function rewardToken() view returns(address)', 'function token() view returns(address)', 'function totalSupply() view returns(uint256)']);
const stakeDao = parseAbi(['function ACCOUNTANT() view returns(address)', 'function getRewardTokens() view returns(address[])', 'function earned(address,address) view returns(uint128)', 'function rewardPerToken(address) view returns(uint128)', 'function vaults(address) view returns(uint256,uint256,uint256)', 'function accounts(address,address) view returns(uint256,uint256,uint256)']);
/** PancakeSwap's farm for one pool share (V2Wrapper.sol, exact match on Sourcify): reward per boosted unit, in steps of PRECISION_FACTOR. */
const wrapper = parseAbi(['function pendingReward(address) view returns(uint256)', 'function userInfo(address) view returns(uint256,uint256,uint256,uint256,uint256)', 'function rewardToken() view returns(address)', 'function accTokenPerShare() view returns(uint256)', 'function PRECISION_FACTOR() view returns(uint256)', 'function lastRewardTimestamp() view returns(uint256)', 'function endTimestamp() view returns(uint256)', 'function rewardPerSecond() view returns(uint256)', 'function totalBoostedShare() view returns(uint256)']);
/** Gauges of pool shares: Aero counts by a projection, its two predecessors as Synthetix' farms did. */
const aero = parseAbi(['function earned(address) view returns(uint256)', 'function projectedRewardPerToken() view returns(uint256)', 'function rewardPerToken() view returns(uint256)', 'function rewardToken() view returns(address)']);
const coin = parseAbi(['function symbol() view returns(string)', 'function decimals() view returns(uint8)']);
const askGauge = reader(gauge), askConvex = reader(convex), askSd = reader(stakeDao), askCoin = reader(coin), askWrapper = reader(wrapper), askAero = reader(aero);
/** `reward_data(token)` differs between gauge versions, but its last four words are always: end, rate, last update, counter. */
const rewardData = (target: string, token: string): Read => ({ target: target as Address, data: `0x48e9c65e${token.slice(2).toLowerCase().padStart(64, '0')}`, decode: (data: Hex) => { const w = data.slice(2).match(/.{64}/g) ?? []; if (w.length < 5) throw new Error('Another reward layout'); return w.slice(-4).map(x => BigInt(`0x${x}`)); } });
const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11', MINTER = '0xd061D61a4d941c39E5453435B6345Dc261C2fcE0';
/** Convex's holder of all its Curve stakes. It is in most gauges, so its counters stand in for owners who came later. */
const CONVEX_HOLDER = '0x989AEb4d175e16225E39E87d0D97A3360524AD80';
const CVX = '0x4e3fbd56cd56c3e72c1403e103b45db9da5b9d2b';
/** CRV on each network, from config/token-matches.json. */
export const crvToken: Partial<Record<NetworkId, string>> = { ethereum: '0xd533a949740bb3306d119cc777fa900ba034cd52', arbitrum: '0x11cdb42b0eb46d95f990bedd4695a6e3fa034978', base: '0x8ee73c484a26e0a5df2ee2a4960b789967dd0415', optimism: '0x0994206dfe8de6ec6920ff4d779b0d950605fb53', polygon: '0x172370d5cd63279efa6d502dab29171933a610af', avalanche: '0x47536f17f4ff30e64a96a7555826b8f9e66ec468' };
/** CVX paid beside 1 CRV: Convex prints less with every 100,000 CVX, up to 100 million (ConvexToken.mint). */
export const cvxPerCrv = (supply: bigint) => { const cliff = supply / (100_000n * E18); return cliff >= 1000n ? 0 : Number(1000n - cliff) / 1000; };
/** BAL on each network, and the contract that paid it out on Ethereum. The payments ended with Balancer; what was earned before still waits. */
const balToken: Partial<Record<NetworkId, string>> = { ethereum: '0xba100000625a3754423978a60c9317c58a424e3d', arbitrum: '0x040d1edc9569d4bab2d15287dc5a4f10f56a56b8', base: '0x4158734d47fc9692176b5085e0f52ee0da5d47f1', optimism: '0xfe8b128ba8c78aabc59d4c64cee7ff28e9379921', polygon: '0x9a71012b13ca4d3d0cdc72a177df3ef03b0e76a3' }, BAL_MINTER = '0x239e55f427d44c3cc793f49bfb507ebe76638a2b';
/** Balancer took its gauges over from Curve, so they answer the same questions. */
const likeCurve = (s: StakedShare) => s.kind === 'curve-gauge' || s.kind === 'balancer-gauge';
interface Draft { address: string; amount: bigint | null; units: bigint; scale: bigint; reads: Read[]; counter: (rows: unknown[]) => bigint | null }
const big = (v: unknown) => typeof v === 'bigint' ? v : null, real = (v: unknown): v is string => typeof v === 'string' && !/^0x0{40}$/.test(v);
export async function readStakes(client: ChainClient, network: NetworkId, block: bigint, wallet: Address, stakes: StakedShare[]): Promise<StakeRewards[]> {
  if (!stakes.length) return [];
  const run = async (groups: Read[][]) => split(await readAll(client, groups.flat(), block), groups.map(g => g.length));
  const crv = crvToken[network], indexes = [0n, 1n, 2n, 3n];
  // Asking for one extra reward too many burns all gas of the request, so their number comes first.
  const extras = await run(stakes.map(s => s.kind === 'convex' ? [askConvex(s.at, 'extraRewardsLength')] : []));
  const first = await run(stakes.map((s, n) => likeCurve(s) ? [askGauge(s.at, 'claimable_tokens', [wallet]), askGauge(s.at, 'working_balances', [wallet]), askGauge(s.at, 'working_balances', [CONVEX_HOLDER]), askGauge(s.at, 'factory'), ...indexes.map(i => askGauge(s.at, 'reward_tokens', [i]))]
    : s.kind === 'stakedao-v1' ? indexes.map(i => askGauge(s.at, 'reward_tokens', [i]))
    : s.kind === 'convex' ? [askConvex(s.at, 'earned', [wallet]), askConvex(CVX, 'totalSupply'), ...Array.from({ length: Math.min(12, Number(extras[n][0] ?? 0)) }, (_, i) => askConvex(s.at, 'extraRewards', [BigInt(i)]))]
    : s.kind === 'pancake-farm' ? [askWrapper(s.at, 'pendingReward', [wallet]), askWrapper(s.at, 'userInfo', [wallet]), askWrapper(s.at, 'rewardToken'), askWrapper(s.at, 'PRECISION_FACTOR')]
    : s.kind === 'aero-gauge' ? [askAero(s.at, 'earned', [wallet])] : s.kind === 'solidly-gauge' ? [askAero(s.at, 'earned', [wallet]), askAero(s.at, 'rewardToken')]
    : [askSd(s.at, 'ACCOUNTANT'), askSd(s.at, 'getRewardTokens')]));
  const second = await run(stakes.map((s, n) => { const r = first[n];
    return likeCurve(s) ? r.slice(4).filter(real).map(t => askGauge(s.at, 'claimable_reward', [wallet, t])) : s.kind === 'stakedao-v1' ? r.filter(real).map(t => askGauge(s.at, 'claimable_reward', [wallet, t]))
      : s.kind === 'convex' ? r.slice(2).filter(real).flatMap(p => [askConvex(p, 'rewardToken'), askConvex(p, 'earned', [wallet])])
      : s.kind === 'pancake-farm' || s.kind === 'aero-gauge' || s.kind === 'solidly-gauge' ? [] : real(r[0]) ? [askSd(r[0], 'accounts', [s.at, wallet]), askSd(r[0], 'vaults', [s.at]), ...((r[1] as string[] | null) ?? []).map(t => askSd(s.at, 'earned', [wallet, t]))] : []; }));
  // Convex wraps some extra coins in a contract that only names the coin.
  const wrapped = await run(stakes.map((s, n) => s.kind === 'convex' ? second[n].filter((_, i) => i % 2 === 0).map(t => real(t) ? askConvex(t, 'token') : askConvex(CVX, 'token')) : []));
  const drafts = stakes.map((s, n): Draft[] => {
    const r = first[n], more = second[n], extra = (token: string, i: number): Draft => ({ address: token, amount: big(more[i]), units: s.units, scale: E18, reads: [rewardData(s.at, token), askGauge(s.at, 'totalSupply'), askGauge(MULTICALL, 'getCurrentBlockTimestamp')],
      // The counter waits for the next visitor, so what ran up since then is added.
      counter: rows => { const [d, supply, now] = rows as [bigint[] | null, bigint | null, bigint | null]; if (!d || !supply || !now) return null; const until = now < d[0] ? now : d[0]; return d[3] + (until > d[2] ? d[1] * (until - d[2]) * E18 / supply : 0n); } });
    if (s.kind === 'stakedao-v1') return r.filter(real).map(extra);
    if (s.kind === 'aero-gauge' || s.kind === 'solidly-gauge') {
      const token = s.kind === 'aero-gauge' ? poolContract('aero', 'basic', 'reward', network) : r[1]; if (!real(token)) return [];
      return [{ address: token, amount: big(r[0]), units: s.units, scale: E18, reads: [askAero(s.at, s.kind === 'aero-gauge' ? 'projectedRewardPerToken' : 'rewardPerToken')], counter: rows => big(rows[0]) }];
    }
    if (s.kind === 'pancake-farm') {
      const [waits, info, token, factor] = r as [bigint | null, readonly bigint[] | null, unknown, bigint | null]; if (!real(token) || !info || !factor) return [];
      return [{ address: token, amount: waits, units: info[3], scale: factor, reads: [askWrapper(s.at, 'accTokenPerShare'), askWrapper(s.at, 'lastRewardTimestamp'), askWrapper(s.at, 'endTimestamp'), askWrapper(s.at, 'rewardPerSecond'), askWrapper(s.at, 'totalBoostedShare'), askGauge(MULTICALL, 'getCurrentBlockTimestamp')],
        counter: rows => { const [per, last, end, rate, shares, now] = rows.map(big); if (per === null || last === null || end === null || rate === null || !shares || now === null) return null; const until = now < end ? now : end; return per + (until > last ? (until - last) * rate * factor / shares : 0n); } }];
    }
    if (likeCurve(s)) {
      const own = s.kind === 'curve-gauge' ? crv : balToken[network];
      const list = r.slice(4).filter(real).map(extra), working = big(r[1]); if (!own || big(r[0]) === null || working === null) return list;
      const who = big(r[2]) ? CONVEX_HOLDER : wallet, minter = real(r[3]) && network !== 'ethereum' ? r[3] : s.kind === 'curve-gauge' ? MINTER : BAL_MINTER;
      return [{ address: own, amount: big(r[0]), units: working, scale: E18, reads: [askGauge(s.at, 'claimable_tokens', [who]), askGauge(minter, 'minted', [who, s.at]), askGauge(s.at, 'integrate_fraction', [who]), askGauge(s.at, 'integrate_inv_supply_of', [who]), askGauge(s.at, 'working_balances', [who])],
        // Everything this owner earned until now, less what the gauge had written down at their last visit, on their working balance.
        counter: rows => { const [waits, minted, noted, at, balance] = rows.map(big); return waits === null || minted === null || noted === null || at === null || !balance || waits + minted < noted ? null : at + (waits + minted - noted) * E18 / balance; } }, ...list];
    }
    if (s.kind === 'convex') {
      const rate = cvxPerCrv(big(r[1]) ?? 10n ** 30n), millionths = BigInt(Math.round(rate * 1e6)), earned = big(r[0]), pools = r.slice(2).filter(real), one = (at: string): Pick<Draft, 'reads' | 'counter'> => ({ reads: [askConvex(at, 'rewardPerToken')], counter: rows => big(rows[0]) });
      return [{ address: crvToken.ethereum!, amount: earned, units: s.units, scale: E18, ...one(s.at) }, ...(millionths ? [{ address: CVX, amount: earned === null ? null : earned * millionths / 1_000_000n, units: s.units * millionths / 1_000_000n, scale: E18, ...one(s.at) }] : []),
        ...pools.flatMap((p, i) => { const token = real(wrapped[n][i]) ? wrapped[n][i] : more[i * 2]; return real(token) ? [{ address: token, amount: big(more[i * 2 + 1]), units: s.units, scale: E18, ...one(p) }] : []; })];
    }
    const [accountant, tokens] = r as [string | null, string[] | null], account = more[0] as readonly bigint[] | null, vault = more[1] as readonly bigint[] | null; if (!real(accountant)) return [];
    return [{ address: crv ?? crvToken.ethereum!, amount: account && vault ? account[2] + s.units * (vault[0] - account[1]) / E27 : null, units: s.units, scale: E27, reads: [askSd(accountant, 'vaults', [s.at])], counter: rows => (rows[0] as readonly bigint[] | null)?.[0] ?? null },
      ...(tokens ?? []).map((t, i): Draft => ({ address: t, amount: big(more[2 + i]), units: s.units, scale: E18, reads: [askSd(s.at, 'rewardPerToken', [t])], counter: rows => big(rows[0]) }))];
  });
  const names = [...new Set(drafts.flat().map(d => d.address.toLowerCase()))], facts = await run(names.map(t => [askCoin(t, 'symbol'), askCoin(t, 'decimals')])), known = new Map(names.map((t, i) => [t, facts[i]]));
  return drafts.map(list => {
    // One coin can come from two places of one stake (CVX beside CRV and as an extra); both stay, because their counters differ.
    const kept = list.flatMap(d => { const [symbol, decimals] = known.get(d.address.toLowerCase())!; return typeof symbol === 'string' && typeof decimals === 'number' && decimals <= 36 ? [{ ...d, symbol: symbol.slice(0, 40), decimals }] : []; });
    return { rewards: kept.map(d => ({ address: d.address.toLowerCase(), symbol: d.symbol, amount: d.amount === null ? null : whole(d.amount, d.decimals), priceUsd: null, valueUsd: null })), counters: kept.map(d => ({ units: d.units, scale: d.scale, decimals: d.decimals })), reads: kept.flatMap(d => d.reads), earned: rows => split(rows, kept.map(d => d.reads.length)).map((part, i) => kept[i].counter(part)) };
  });
}
