import { encodeFunctionData, parseAbi, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { LeanCall, LeanResult } from '../lean-multicall.js';
import type { RawLog } from './types.js';
/**
 * MakerDAO vaults (now Sky): a coin is pledged and DAI is borrowed against it. The accounts are kept by one contract, the
 * Vat, under the vault's own address, and people use it through a proxy of theirs. The Vat notes each call it gets instead
 * of naming an event; `frob` is the call that changes a vault. Checked against docs.makerdao.com (Vat, Detailed
 * Documentation) and dss/src/vat.sol.
 */
const VAT = '0x35d1b3f3d7966a1dfe207aa4514c12a259a0492b';
/** frob(bytes32,address,address,address,int256,int256), as the first word of the note. */
const FROB = `0x76088703${'0'.repeat(56)}`;
/** Names the coin of each kind of vault (MakerDAO's IlkRegistry). */
export const ILK_REGISTRY = '0x5a464c28d19848f44199d003bef5ecc87d090f87';
export const DAI = '0x6b175474e89094c44da98b954eedeac495271d0f';
export const makerAbi = parseAbi([
  'function urns(bytes32 ilk, address urn) view returns (uint256 ink, uint256 art)',
  'function ilks(bytes32 ilk) view returns (uint256 art, uint256 rate, uint256 spot, uint256 line, uint256 dust)',
  'function gem(bytes32 ilk) view returns (address)',
]);
export interface VaultChange { ilk: Hex; urn: string; /** Coins pledged (18 decimals for every coin). */ pledged: bigint; /** Loan before interest; times the rate of its kind it is DAI. */ loan: bigint }
/** What one log says about a vault, or null. */
export function vaultChange(network: NetworkId, log: Pick<RawLog, 'address' | 'topics' | 'data'>): VaultChange | null {
  if (network !== 'ethereum' || log.address.toLowerCase() !== VAT || log.topics[0] !== FROB || log.topics.length !== 4) return null;
  // The note's data is the call itself: two words of its own, the function, then the call's words. The last two are the changes.
  const word = (n: number) => BigInt.asIntN(256, BigInt(`0x${log.data.slice(138 + n * 64, 202 + n * 64) || '0'}`));
  return { ilk: log.topics[1] as Hex, urn: `0x${log.topics[2]!.slice(26)}`.toLowerCase(), pledged: word(4), loan: word(5) };
}
export const vaultLocation = (c: Pick<VaultChange, 'ilk' | 'urn'>) => `maker:${c.urn}:${c.ilk}`;
/** Reads of a vault at one block: its two amounts, and the rate the loan is multiplied by. */
export function vaultCalls(location: string): LeanCall[] {
  const [, urn, ilk] = location.split(':') as [string, Hex, Hex], call = (functionName: 'urns' | 'ilks', args: readonly unknown[]): LeanCall => ({ target: VAT, data: encodeFunctionData({ abi: makerAbi, functionName, args } as never) });
  return [call('urns', [ilk, urn]), call('ilks', [ilk])];
}
const RAY = 10n ** 27n, words = (r: LeanResult | undefined, n: number) => !r?.success ? null : r.data === '0x' ? 0n : BigInt(`0x${r.data.slice(2 + n * 64, 66 + n * 64)}`);
/** The coins pledged, or the DAI owed as a negative amount. */
export function vaultAmount(results: LeanResult[], side: 'pledged' | 'loan'): bigint | null {
  if (side === 'pledged') return words(results[0], 0);
  const loan = words(results[0], 1), rate = words(results[1], 1); return loan === null || rate === null ? null : -(loan * rate / RAY);
}
export const VAT_ADDRESS = VAT;
