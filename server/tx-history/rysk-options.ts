import { decodeEventLog, decodeFunctionResult, encodeFunctionData, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { LeanCall, LeanResult } from '../lean-multicall.js';
import { abi, deposited, settled } from '../rysk/abis.js';
import { deployments } from '../rysk/deployments.js';
import type { RawLog } from './types.js';
/**
 * Money locked behind sold options at Rysk (config/protocols/rysk.json). It moves to a pool that holds the coins of all
 * sellers together, so its own events say whose it is: each option is a numbered vault of its seller.
 */
export type OptionMove = { vault: string } & ({ kind: 'locked'; token: string; amount: bigint } | { /** The option ended: what is left of the locked coins goes back. */ kind: 'settled' });
const contracts = (network: NetworkId) => network === 'ethereum' || network === 'hyperevm' ? deployments[network].contracts : null;
export function optionMoves(network: NetworkId, logs: RawLog[], wallet: string): OptionMove[] {
  const c = contracts(network), out: OptionMove[] = []; if (!c) return out;
  for (const l of logs) {
    const address = l.address.toLowerCase(); if (address !== c.Controller && address !== c.ControllerLogic) continue;
    let e; try { e = decodeEventLog({ abi: [deposited, settled], topics: l.topics as [Hex, ...Hex[]], data: l.data as Hex }); } catch { continue; }
    if (e.args.owner.toLowerCase() !== wallet) continue;
    const vault = String(e.args.vault);
    out.push(e.eventName === 'VaultSettled' ? { vault, kind: 'settled' } : { vault, kind: 'locked', token: e.args.asset.toLowerCase(), amount: e.args.amount });
  }
  return out;
}
/** Reads what a vault keeps. */
export const vaultCall = (network: NetworkId, wallet: string, vault: string): LeanCall | null => {
  const c = contracts(network);
  return c && { target: c.Controller, data: encodeFunctionData({ abi, functionName: 'getVaultWithDetails', args: [wallet as Hex, BigInt(vault)] }) };
};
/** The coins in a vault, raw amounts by token. Null when it could not be read, which is never the same as empty. */
export function vaultCoins(result: LeanResult | undefined): Map<string, bigint> | null {
  if (!result?.success) return null;
  try {
    const [v] = decodeFunctionResult({ abi, functionName: 'getVaultWithDetails', data: result.data }), out = new Map<string, bigint>();
    v.collateral.forEach((token, i) => out.set(token.toLowerCase(), (out.get(token.toLowerCase()) ?? 0n) + (v.balances[i] ?? 0n)));
    return out;
  } catch { return null; }
}
