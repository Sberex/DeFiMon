import { decodeFunctionResult, encodeFunctionData, type Abi, type Address, type Hex } from 'viem';
import type { ChainClient } from '../rpc.js';
import { leanMulticall, type LeanResult } from '../lean-multicall.js';
/** One read of a contract that can be put to any block. */
export interface Read { target: Address; data: Hex; decode: (data: Hex) => unknown }
export const reader = <const A extends Abi>(abi: A) => (target: string, functionName: string, args: readonly unknown[] = []): Read => ({
  target: target as Address,
  data: encodeFunctionData({ abi, functionName, args } as never),
  decode: data => decodeFunctionResult({ abi, functionName, data } as never),
});
/** A contract that burns all gas spoils its whole request. That is an answer of the contract, not a failure of the network. */
const burnt = (error: unknown) => /out of gas|gas required exceeds|intrinsic gas|gas limit/i.test(String((error as { details?: string } | null)?.details ?? '') + String((error as Error | null)?.message ?? ''));
/**
 * All reads at one block, in as few requests as possible. A read that the contract refuses, or that nobody answers, is
 * null. A provider that fails makes the whole call fail: then nothing is known, which is not the same as nothing there.
 */
export async function readAll(client: ChainClient, reads: Read[], block: bigint, perRequest = 400): Promise<unknown[]> {
  const rows = async (part: Read[], size: number): Promise<LeanResult[]> => {
    const parts: Read[][] = []; for (let i = 0; i < part.length; i += size) parts.push(part.slice(i, i + size));
    return (await Promise.all(parts.map(async p => {
      try { return await leanMulticall(client, p, block, size); }
      catch (error) { if (p.length > 1 && size > 1) return rows(p, Math.ceil(p.length / 5)); if (burnt(error)) return [{ success: false as const }]; throw error; }
    }))).flat();
  };
  return (await rows(reads, perRequest)).map((r, i) => { if (!r.success || r.data === '0x') return null; try { return reads[i].decode(r.data); } catch { return null; } });
}
/** Cuts the answers back into the groups the questions came in. */
export function split<T>(rows: T[], sizes: number[]): T[][] { let at = 0; return sizes.map(n => rows.slice(at, at += n)); }
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const whole = (value: bigint, decimals: number) => Number(value) / 10 ** decimals;
