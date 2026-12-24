import type { Address, Hex } from 'viem';
import type { ChainClient } from './rpc.js';

/**
 * Multicall3 `aggregate3` with hand-written ABI encoding, for scans of many
 * thousands of identical calls (e.g. every Uniswap v2 pair's balanceOf).
 * viem's generic multicall checksums every address on encode and decode, which
 * made such scans CPU-bound on the small API host. Values are still read at the
 * requested block; only the encoding is simpler.
 */
export const MULTICALL3: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';
const AGGREGATE3 = '82ad56cb';
export interface LeanCall { target: Address; data: Hex }
/** `reason`: the contract's own error, where it gave one. */
export type LeanResult = { success: true; data: Hex } | { success: false; reason?: Hex };

const word = (value: number | bigint) => value.toString(16).padStart(64, '0');
const pad = (hex: string) => hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');

export function encodeAggregate3(calls: LeanCall[]): Hex {
  const heads: string[] = [], tails: string[] = [];
  let offset = calls.length * 32;
  for (const call of calls) {
    if (!/^0x[\da-fA-F]{40}$/.test(call.target) || !/^0x(?:[\da-fA-F]{2})*$/.test(call.data)) throw Error('Invalid multicall input');
    const data = call.data.slice(2), tail = word(BigInt(call.target)) + word(1) + word(0x60) + word(data.length / 2) + pad(data);
    heads.push(word(offset)); tails.push(tail); offset += tail.length / 2;
  }
  return `0x${AGGREGATE3}${word(0x20)}${word(calls.length)}${heads.join('')}${tails.join('')}`;
}

export function decodeAggregate3(result: Hex, expected: number): LeanResult[] {
  const hex = result.slice(2);
  if (!/^0x[\da-fA-F]*$/.test(result) || hex.length % 64) throw Error('Malformed multicall result');
  const read = (byte: number) => {
    if (byte < 0 || byte % 32 || (byte + 32) * 2 > hex.length) throw Error('Malformed multicall result');
    const value = BigInt(`0x${hex.slice(byte * 2, byte * 2 + 64)}`);
    if (value > BigInt(hex.length)) throw Error('Malformed multicall result');
    return Number(value);
  };
  const base = read(0), count = read(base);
  if (count !== expected) throw Error('Incomplete multicall result');
  const start = base + 32, rows: LeanResult[] = [];
  for (let i = 0; i < count; i++) {
    const tuple = start + read(start + i * 32), success = read(tuple), dataAt = tuple + read(tuple + 32), length = read(dataAt);
    if (success > 1 || (dataAt + 32 + length) * 2 > hex.length) throw Error('Malformed multicall result');
    const data = `0x${hex.slice((dataAt + 32) * 2, (dataAt + 32 + length) * 2)}` as Hex;
    rows.push(success ? { success: true, data } : length ? { success: false, reason: data } : { success: false });
  }
  return rows;
}

/** Splits calls into requests of `perRequest`; all requests share the provider's in-flight limit. */
export async function leanMulticall(client: ChainClient, calls: LeanCall[], blockNumber: bigint, perRequest: number): Promise<LeanResult[]> {
  const chunks: LeanCall[][] = [];
  for (let i = 0; i < calls.length; i += perRequest) chunks.push(calls.slice(i, i + perRequest));
  const results = await Promise.all(chunks.map(async chunk => {
    const { data } = await client.call({ to: MULTICALL3, data: encodeAggregate3(chunk), blockNumber, batch: false });
    if (!data) throw Error('Empty multicall result');
    return decodeAggregate3(data, chunk.length);
  }));
  return results.flat();
}
