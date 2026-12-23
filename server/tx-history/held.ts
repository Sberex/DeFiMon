import { parseAbi, type Abi } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { protocolDescriptions, type BalanceRead, type Instrument } from '../protocol-descriptions.js';
/**
 * Contracts that keep the wallet's tokens without giving a receipt token, such as a farm (config/protocols, `heldIn`).
 * Tokens sent there are still the wallet's: they move to the location `held:<contract>`, not out of net value.
 */
export interface BalanceCall { name: string; abi: Abi; args: (wallet: string, token: string) => string[]; amount: (data: `0x${string}`) => bigint }
export interface HeldInstrument { protocol: string; name: string; instrument: Instrument; holds: string[]; /** Null where the contract cannot say how much is the wallet's. */ balance: BalanceCall | null }
const balanceCall = (b: BalanceRead): BalanceCall => ({
  name: b.read.slice(0, b.read.indexOf('(')), abi: parseAbi([`function ${b.read} view returns (${Array(b.values).fill('uint256').join(',')})`] as never) as Abi,
  args: (wallet, token) => b.args.map(a => a === 'wallet' ? wallet : token),
  // Every value the read returns is one 32-byte word.
  amount: data => b.take.reduce((sum, word) => sum + BigInt(`0x${data.slice(2 + word * 64, 66 + word * 64) || '0'}`), 0n),
});
const held = new Map<string, HeldInstrument>(), payers = new Map<string, string[]>(), queues = new Map<string, BalanceCall & { token: string }>();
for (const d of protocolDescriptions) for (const i of d.instruments) {
  for (const [network, contracts] of Object.entries(i.heldIn ?? {})) for (const contract of contracts) held.set(`${network}:${contract}`, { protocol: d.protocol, name: d.name, instrument: i, holds: i.holds?.[network as NetworkId] ?? [], balance: i.balance ? balanceCall(i.balance) : null });
  for (const [network, list] of Object.entries(i.payer ?? {})) for (const payer of list) payers.set(`${network}:${payer}`, i.heldIn![network as NetworkId]!);
  if (i.queue && i.balance) for (const [network, contracts] of Object.entries(i.core ?? {})) for (const contract of contracts) queues.set(`${network}:${contract}`, { ...balanceCall(i.balance), token: i.holds![network as NetworkId]![0]! });
}
export const heldInstrument = (network: NetworkId, contract: string): HeldInstrument | null => held.get(`${network}:${contract.toLowerCase()}`) ?? null;
/** The contracts whose coins an address pays back (config/protocols, `payer`), or null for any other address. */
export const paysBackFor = (network: NetworkId, payer: string): string[] | null => payers.get(`${network}:${payer.toLowerCase()}`) ?? null;
/** How many shares an exit queue holds for the wallet, for queues that say so. */
export const queueBalance = (network: NetworkId, contract: string) => queues.get(`${network}:${contract.toLowerCase()}`) ?? null;
