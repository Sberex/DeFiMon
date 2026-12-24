import { decodeFunctionResult, encodeFunctionData, type Abi, type Address, type Hex } from 'viem';
import type { ChainClient } from '../rpc.js';
import { leanMulticall } from '../lean-multicall.js';
/** One read of a contract that can be put to any block. */
export interface Read { target: Address; data: Hex; decode: (data: Hex) => unknown }
export const reader = <const A extends Abi>(abi: A) => (target: string, functionName: string, args: readonly unknown[] = []): Read => ({
  target: target as Address,
  data: encodeFunctionData({ abi, functionName, args } as never),
  decode: data => decodeFunctionResult({ abi, functionName, data } as never),
});
/**
 * All reads at one block, in as few requests as possible. A read that the contract refuses, or that nobody answers, is
 * null. A provider that fails makes the whole call fail: then nothing is known, which is not the same as nothing there.
 */
export async function readAll(client: ChainClient, reads: Read[], block: bigint, perRequest = 400): Promise<unknown[]> {
  if (!reads.length) return [];
  const rows = await leanMulticall(client, reads, block, perRequest).catch(() => leanMulticall(client, reads, block, Math.ceil(perRequest / 4)));
  return rows.map((r, i) => { if (!r.success || r.data === '0x') return null; try { return reads[i].decode(r.data); } catch { return null; } });
}
/** Cuts the answers back into the groups the questions came in. */
export function split<T>(rows: T[], sizes: number[]): T[][] { let at = 0; return sizes.map(n => rows.slice(at, at += n)); }
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const whole = (value: bigint, decimals: number) => Number(value) / 10 ** decimals;
