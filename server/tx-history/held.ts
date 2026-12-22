import { parseAbi, type Abi } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { protocolDescriptions, type Instrument } from '../protocol-descriptions.js';
/**
 * Contracts that keep the wallet's tokens without giving a receipt token, such as a farm (config/protocols, `heldIn`).
 * Tokens sent there are still the wallet's: they move to the location `held:<contract>`, not out of net value.
 */
export interface HeldInstrument {
  protocol: string; name: string; instrument: Instrument; holds: string[];
  balance: { name: string; abi: Abi; args: (wallet: string, token: string) => string[]; amount: (data: `0x${string}`) => bigint };
}
const held = new Map<string, HeldInstrument>();
for (const d of protocolDescriptions) for (const i of d.instruments) for (const [network, contracts] of Object.entries(i.heldIn ?? {})) for (const contract of contracts) {
  const b = i.balance!, name = b.read.slice(0, b.read.indexOf('('));
  held.set(`${network}:${contract}`, { protocol: d.protocol, name: d.name, instrument: i, holds: i.holds?.[network as NetworkId] ?? [], balance: {
    name, abi: parseAbi([`function ${b.read} view returns (${Array(b.values).fill('uint256').join(',')})`] as never) as Abi,
    args: (wallet, token) => b.args.map(a => a === 'wallet' ? wallet : token),
    // Every value the read returns is one 32-byte word.
    amount: data => b.take.reduce((sum, word) => sum + BigInt(`0x${data.slice(2 + word * 64, 66 + word * 64) || '0'}`), 0n),
  } });
}
export const heldInstrument = (network: NetworkId, contract: string): HeldInstrument | null => held.get(`${network}:${contract.toLowerCase()}`) ?? null;
