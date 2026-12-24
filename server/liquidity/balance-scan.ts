import type { Address, Hex } from 'viem';
import type { ChainClient } from '../rpc.js';
import { leanMulticall } from '../lean-multicall.js';
/**
 * The wallet's balance in many contracts with one small request. The call carries a tiny program (never deployed) that asks
 * each address `balanceOf(wallet)`: 20 bytes a contract instead of the 224 a multicall needs. Program: store the question,
 * then for every 20 bytes after its own code: load the address, ask with at most 100,000 gas, keep the answer, or all ones
 * when the contract did not answer with a number.
 */
const PROGRAM = ['7f70a082310000000000000000000000000000000000000000000000000000000060005273', '6004526080607f5b80381115607657601481604c3960208260246000604051620186a0fa601f3d1116606a5760001982525b60140190602001906040565b50608080910390f3'] as const;
/** The answer of such a program may have at most 24,576 bytes, which is 768 balances. */
const PER_REQUEST = 700, NO_ANSWER = (1n << 256n) - 1n;
export const encodeScan = (wallet: Address, targets: readonly string[]): Hex => `0x${PROGRAM[0]}${wallet.slice(2).toLowerCase()}${PROGRAM[1]}${targets.map(t => { if (!/^0x[\da-fA-F]{40}$/.test(t)) throw new Error('Invalid address'); return t.slice(2).toLowerCase(); }).join('')}`;
/** Null where the contract has no such balance. Throws when the network did not answer: then nothing is known. */
export async function scanBalances(client: ChainClient, wallet: Address, targets: readonly string[], block: bigint): Promise<(bigint | null)[]> {
  const parts: string[][] = []; for (let i = 0; i < targets.length; i += PER_REQUEST) parts.push(targets.slice(i, i + PER_REQUEST));
  return (await Promise.all(parts.map(async part => {
    try {
      const { data } = await client.call({ data: encodeScan(wallet, part), blockNumber: block });
      if (!data || data.length !== 2 + part.length * 64) throw new Error('Incomplete balance scan');
      return part.map((_, i) => { const v = BigInt(`0x${data.slice(2 + i * 64, 66 + i * 64)}`); return v === NO_ANSWER ? null : v; });
    } catch {
      const rows = await leanMulticall(client, part.map(t => ({ target: t as Address, data: `0x70a08231${wallet.slice(2).toLowerCase().padStart(64, '0')}` as Hex })), block, 400);
      return rows.map(r => r.success && r.data.length === 66 ? BigInt(r.data) : null);
    }
  }))).flat();
}
