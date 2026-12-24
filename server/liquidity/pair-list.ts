import type { Address, Hex } from 'viem';
import type { ChainClient } from '../rpc.js';
/**
 * Every pair of a Uniswap v2 factory. The largest copy has 137,000 pairs, so a tiny program (never deployed, it stands in for an
 * unused address during the call) asks `allPairs`, `token0`, `token1` and `getReserves` inside the network and returns five words
 * a pair. Used once a day for the list of pools, not in wallet checks.
 */
const LISTER: Hex = '0x7f1e3dd18b000000000000000000000000000000000000000000000000000000006000527f0dfe1681d21220a70902f1ac000000000000000000000000000000000000000060405260806020355b80604035111560a05780600452602082602460006000355afa50815160208360200160046040845afa5060208360400160046044845afa5060408360600160046048845afa50506001019060a00190604d565b50608080910390f3';
const AT: Address = '0x000000000000000000000000000000000000c0DE', PER_REQUEST = 500;
export interface ListedPair { pool: string; coins: [string, string]; reserves: [bigint, bigint] }
const word = (v: bigint) => v.toString(16).padStart(64, '0'), address = (w: string) => `0x${w.slice(24)}`;
export async function listPairs(client: ChainClient, factory: string, length: number, block: bigint): Promise<ListedPair[]> {
  const ask = async (from: number, to: number): Promise<ListedPair[]> => {
    const { data } = await client.call({ to: AT, data: `0x${[BigInt(factory), BigInt(from), BigInt(to)].map(word).join('')}`, blockNumber: block, batch: false, stateOverride: [{ address: AT, code: LISTER }] });
    const words = data?.slice(2).match(/.{64}/g) ?? []; if (words.length !== (to - from) * 5) throw new Error('The factory did not list its pairs');
    return Array.from({ length: to - from }, (_, i) => { const w = words.slice(i * 5, i * 5 + 5); return { pool: address(w[0]), coins: [address(w[1]), address(w[2])], reserves: [BigInt(`0x${w[3]}`), BigInt(`0x${w[4]}`)] }; });
  };
  // Free nodes allow different amounts of gas, so a part that is refused is asked again in halves.
  const patient = async (from: number, to: number): Promise<ListedPair[]> => {
    try { return await ask(from, to); } catch (error) { if (to - from < 50) throw error; const half = from + (to - from >> 1); return [...await patient(from, half), ...await patient(half, to)]; }
  };
  const starts = Array.from({ length: Math.ceil(length / PER_REQUEST) }, (_, i) => i * PER_REQUEST), out: ListedPair[] = [];
  for (let i = 0; i < starts.length; i += 4) out.push(...(await Promise.all(starts.slice(i, i + 4).map(from => patient(from, Math.min(length, from + PER_REQUEST))))).flat());
  return out;
}
