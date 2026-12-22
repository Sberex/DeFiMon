import { decodeEventLog, encodeFunctionData, parseAbi, type Hex } from 'viem';
import type { LeanCall, LeanResult } from '../lean-multicall.js';
import type { RawLog } from './types.js';
/**
 * Monad's network staking (config/protocols/monad-staking.json). The staking contract is built into the network at
 * 0x…1000 and moves MON without a token event, so its own events are read. Interface:
 * https://docs.monad.xyz/reference/staking/api
 */
export const MONAD_STAKING = '0x0000000000000000000000000000000000001000';
const events = parseAbi([
  'event Delegate(uint64 indexed validatorId, address indexed delegator, uint256 amount, uint64 activationEpoch)',
  'event Withdraw(uint64 indexed validatorId, address indexed delegator, uint8 withdrawId, uint256 amount, uint64 withdrawEpoch)',
  'event ClaimRewards(uint64 indexed validatorId, address indexed delegator, uint256 amount, uint64 epoch)',
]);
const views = parseAbi([
  'function getDelegator(uint64 validatorId, address delegator) returns (uint256, uint256, uint256, uint256, uint256, uint64, uint64)',
  'function getWithdrawalRequest(uint64 validatorId, address delegator, uint8 withdrawId) returns (uint256, uint256, uint64)',
]);
/** Withdrawal slots read per validator. A wallet picks the number itself; apps count up from 0. */
const SLOTS = 8;
export interface StakingMove { validator: string; /** MON added to the stake (negative: paid back). */ stake: number; /** MON paid to the wallet's balance (negative: taken from it). */ coin: number; reward: boolean }
/** What a transaction did to the wallet's stake. `sent` = MON sent with the transaction (it already left the wallet's balance). */
export function stakingMoves(logs: RawLog[], wallet: string, sent: number): StakingMove[] {
  const out: StakingMove[] = []; let left = sent;
  for (const l of logs) {
    if (l.address !== MONAD_STAKING) continue;
    let e; try { e = decodeEventLog({ abi: events, topics: l.topics as [Hex, ...Hex[]], data: l.data as Hex }); } catch { continue; }
    if (e.args.delegator.toLowerCase() !== wallet) continue;
    const amount = Number(e.args.amount) / 1e18, validator = String(e.args.validatorId);
    if (e.eventName === 'ClaimRewards') out.push({ validator, stake: 0, coin: amount, reward: true });
    else if (e.eventName === 'Withdraw') out.push({ validator, stake: -amount, coin: amount, reward: false });
    // Staked from the coins sent along, or (compounding) from the reward just claimed.
    else { const fromSent = Math.min(left, amount); left -= fromSent; out.push({ validator, stake: amount, coin: fromSent - amount || 0, reward: false }); }
  }
  return out;
}
/** Reads the stake at a block: active, not active yet, and asked back but not paid out. */
export const stakeCalls = (validator: string, wallet: string): LeanCall[] => [
  { target: MONAD_STAKING as Hex, data: encodeFunctionData({ abi: views, functionName: 'getDelegator', args: [BigInt(validator), wallet as Hex] }) },
  ...Array.from({ length: SLOTS }, (_, id) => ({ target: MONAD_STAKING as Hex, data: encodeFunctionData({ abi: views, functionName: 'getWithdrawalRequest', args: [BigInt(validator), wallet as Hex, id] }) })),
];
export function stakeAmount(results: LeanResult[]): bigint | null {
  const word = (r: LeanResult | undefined, n: number) => r?.success && r.data.length >= 66 + n * 64 ? BigInt(`0x${r.data.slice(2 + n * 64, 66 + n * 64)}`) : null;
  const active = word(results[0], 0); if (active === null) return null;
  return active + (word(results[0], 3) ?? 0n) + (word(results[0], 4) ?? 0n) + results.slice(1).reduce((s, r) => s + (word(r, 0) ?? 0n), 0n);
}
