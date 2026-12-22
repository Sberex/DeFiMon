import { encodeAbiParameters, encodeEventTopics, parseAbi, type AbiEvent } from 'viem';
import { describe, expect, it } from 'vitest';
import { MONAD_STAKING, stakeAmount, stakeCalls, stakingMoves } from '../server/tx-history/monad-staking.js';
import { stakeTransactionsIn, unexplainedBlocks } from '../server/tx-history/missing.js';
import type { Rpc } from '../server/tx-history/rpc.js';
import type { RawLog } from '../server/tx-history/types.js';
const W = '0x5ca1ab1e0000000000000000000000000000beef', OTHER = '0x5ca1ab1e0000000000000000000000000000cafe', MON = 10n ** 18n;
const abi = parseAbi(['event Delegate(uint64 indexed validatorId, address indexed delegator, uint256 amount, uint64 activationEpoch)', 'event Withdraw(uint64 indexed validatorId, address indexed delegator, uint8 withdrawId, uint256 amount, uint64 withdrawEpoch)', 'event ClaimRewards(uint64 indexed validatorId, address indexed delegator, uint256 amount, uint64 epoch)']);
const log = (name: 'Delegate' | 'Withdraw' | 'ClaimRewards', args: Record<string, unknown>, address = MONAD_STAKING): RawLog => {
  const item = abi.find(x => x.name === name) as AbiEvent, all = { validatorId: 5n, delegator: W, activationEpoch: 1n, withdrawEpoch: 1n, epoch: 1n, withdrawId: 0, ...args } as Record<string, unknown>, plain = item.inputs.filter(i => !i.indexed);
  return { address, topics: encodeEventTopics({ abi: [item], eventName: name, args: all } as never) as string[], data: encodeAbiParameters(plain, plain.map(i => all[i.name!]) as never), logIndex: '0x0', transactionHash: '0x', blockNumber: '0x1' };
};
const word = (v: bigint) => v.toString(16).padStart(64, '0'), ok = (...v: bigint[]) => ({ success: true, data: `0x${v.map(word).join('')}` as const });
describe('Monad staking', () => {
  it('stakes the coins sent along: they left the wallet with the transaction, so the stake alone moves', () => {
    expect(stakingMoves([log('Delegate', { amount: 100n * MON })], W, 100)).toEqual([{ validator: '5', stake: 100, coin: 0, reward: false }]);
  });
  it('compounds a claimed reward: income once, and the stake grows by it', () => {
    const moves = stakingMoves([log('ClaimRewards', { amount: 3n * MON }), log('Delegate', { amount: 3n * MON })], W, 0);
    expect(moves).toEqual([{ validator: '5', stake: 0, coin: 3, reward: true }, { validator: '5', stake: 3, coin: -3, reward: false }]);
    expect(moves.reduce((s, m) => s + m.coin, 0)).toBe(0);
  });
  it('a withdrawal gives the stake back to the wallet and is never income', () => {
    expect(stakingMoves([log('Withdraw', { amount: 40n * MON })], W, 0)).toEqual([{ validator: '5', stake: -40, coin: 40, reward: false }]);
  });
  it('ignores other wallets and other contracts with the same events', () => {
    expect(stakingMoves([log('Withdraw', { amount: MON, delegator: OTHER }), log('Withdraw', { amount: MON }, OTHER)], W, 0)).toEqual([]);
  });
  it('counts what is active, what starts next, and what was asked back but not paid yet', () => {
    const calls = stakeCalls('5', W); expect(calls.length).toBe(9); expect(calls.every(c => c.target === MONAD_STAKING)).toBe(true);
    const empty = ok(0n, 0n, 0n), results = [ok(100n, 0n, 7n, 20n, 5n, 1n, 1n), ok(30n, 0n, 9n), ...Array.from({ length: 7 }, () => empty)];
    // The unclaimed reward (7) is not stake: it is income when claimed.
    expect(stakeAmount(results)).toBe(155n);
  });
  it('a failed read is unknown, never an empty stake', () => { expect(stakeAmount([{ success: false } as never])).toBeNull(); expect(stakeAmount([])).toBeNull(); });
  it('a stake paid back by a transaction someone else sent is found from the stake itself', async () => {
    // Staked 24,000 in block 100; it earns until block 900,000, when a helper withdraws all of it for the wallet.
    const stake = async (b: number) => b < 100 || b >= 900_000 ? 0 : 24_000 + b / 1_000, marks = await Promise.all([1, 300_000, 600_000, 1_000_000].map(async block => ({ block, amount: await stake(block) })));
    const blocks = await unexplainedBlocks(marks, [{ block: 100, amount: 24_000 }], stake, 2_400); expect(blocks.map(b => b.block)).toEqual([900_000]);
    const asked: unknown[] = [], rpc = { call: async (_m: string, p: unknown[]) => { asked.push(...p); return [{ transactionHash: '0xAB' }, { transactionHash: '0xab' }]; } } as unknown as Rpc;
    expect(await stakeTransactionsIn(rpc, MONAD_STAKING, W, 900_000)).toEqual(['0xab']); expect(asked).toEqual([{ address: MONAD_STAKING, fromBlock: '0xdbba0', toBlock: '0xdbba0', topics: [null, null, `0x${'0'.repeat(24)}${W.slice(2)}`] }]);
  });
});
