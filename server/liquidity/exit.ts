import parameters from '../../config/config.json' with { type: 'json' };
import { decodeErrorResult, encodeFunctionData, parseAbi, zeroAddress, type Address, type Hex } from 'viem';
import type { PoolExit, PoolPosition } from '../../src/pools.js';
import type { ChainClient } from '../rpc.js';
import { MULTICALL3, decodeAggregate3, encodeAggregate3, type LeanCall } from '../lean-multicall.js';
import { same, whole } from './reads.js';
/**
 * Exit rehearsal: one eth_call that acts as the owner, takes the money out of the pool and measures the coins that arrive.
 * It is a simulation at a past block. Nothing is signed and nothing is sent, and no key is involved.
 */
const byte = (n: number) => n.toString(16).padStart(2, '0');
/**
 * Code for the owner's address during the simulation: takes the coin of the network, accepts position NFTs, and passes
 * every other call to Multicall3 in the owner's place, so the pool sees its real owner.
 */
export const OWNER_CODE = (() => {
  const head = '36' + '6005' + '57' + '00' + '5b' + '5f35' + '60e01c' + '80' + '63150b7a02' + '14' + '60BB' + '57' + '50', at = head.length / 2;
  const body = `363d3d373d3d3d363d73${MULTICALL3.slice(2).toLowerCase()}5af43d82803e903d9160${byte(at + 0x2b)}57fd5bf3`;
  return `0x${head.replace('BB', byte(at + body.length / 2))}${body}5b60e01b5f5260205ff3` as Hex;
})();
const balances = parseAbi(['function getEthBalance(address) view returns(uint256)', 'function balanceOf(address) view returns(uint256)']);
const wrapped = parseAbi(['error WrappedError(address target, bytes4 selector, bytes reason, bytes details)']);
export type Rehearsal = { got: bigint[] } | { refused: NonNullable<PoolExit['by']> | 'pool' };
/** Uniswap v4 names the contract that refused. A coin that refuses to move is worth nothing certain; a hook may open again. */
export function refusedBy(data: Hex, tokens: string[], hook?: string): NonNullable<PoolExit['by']> | 'pool' {
  try {
    const { args: [target, selector] } = decodeErrorResult({ abi: wrapped, data });
    if (hook && same(target, hook)) return 'hook';
    if (selector === '0xa9059cbb' || tokens.some(t => same(t, target))) return 'coin';
  } catch { /* another error */ }
  return 'pool';
}
export async function rehearse(client: ChainClient, owner: Address, block: bigint, tokens: string[], calls: LeanCall[], hook?: string): Promise<Rehearsal | null> {
  const asks: LeanCall[] = tokens.map(t => t === zeroAddress ? { target: MULTICALL3, data: encodeFunctionData({ abi: balances, functionName: 'getEthBalance', args: [owner] }) } : { target: t as Address, data: encodeFunctionData({ abi: balances, functionName: 'balanceOf', args: [owner] }) });
  const all = [...asks, ...calls, ...asks];
  try {
    const { data } = await client.call({ account: owner, to: owner, data: encodeAggregate3(all), blockNumber: block, gas: 25_000_000n, stateOverride: [{ address: owner, code: OWNER_CODE }] });
    const rows = decodeAggregate3(data!, all.length), read = (i: number) => { const r = rows[i]; if (!r.success) throw new Error('Unread balance'); return BigInt(r.data); };
    for (let i = 0; i < calls.length; i++) { const r = rows[tokens.length + i]; if (!r.success) return { refused: refusedBy(r.reason ?? '0x', tokens, hook) }; }
    return { got: tokens.map((_, i) => read(tokens.length + calls.length + i) - read(i)) };
  } catch { return null; }
}

/** What arrived may differ from the formula by this share (rounding of the smallest units is always allowed). */
const TOLERANCE = parameters.liquidityPools.withdrawalDifferencePercent / 100;
/** Puts the result of the rehearsal on the position (Manifest rule 46). What really arrives wins over the formula. */
export function applyExit(p: PoolPosition, result: Rehearsal | null): void {
  if (!result || 'refused' in result && result.refused === 'pool') { p.exit = { outcome: 'unknown' }; p.notes.push('A test withdrawal could not be simulated here, so the amounts come from the formula alone.'); return; }
  if ('refused' in result) {
    p.exit = { outcome: 'refused', by: result.refused as PoolExit['by'] };
    if (result.refused === 'hook') { p.locked = true; p.notes.push('Locked: a simulated withdrawal was refused by this pool\'s hook. The value still counts, but the coins can\'t leave now.'); }
    else p.notes.push('A coin of this pool refused to move in a simulated withdrawal, so the value is not known.');
    return;
  }
  const got = result.got.map((v, i) => whole(v, p.tokens[i].decimals)), differs = p.tokens.some((t, i) => { const want = t.balance + (t.fees ?? 0); return Math.abs(got[i] - want) > Math.max(want * TOLERANCE, 1000 / 10 ** t.decimals); });
  if (!differs) { p.exit = { outcome: 'pays' }; return; }
  p.exit = { outcome: 'differs' }; p.notes.push('The hook changes what you get: the amounts are those of a simulated withdrawal, not of the formula.');
  p.tokens.forEach((t, i) => { const paid = Math.max(0, got[i]), fees = Math.min(t.fees ?? 0, paid); t.fees = fees; t.balance = paid - fees; });
}
