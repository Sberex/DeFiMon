import { parseAbi, type Abi } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { protocolDescriptions, type Instrument } from '../protocol-descriptions.js';
/**
 * Contracts that keep the wallet's tokens without giving a receipt token, such as a farm (config/protocols, `heldIn`).
 * Tokens sent there are still the wallet's: they move to the location `held:<contract>`, not out of net value.
 */
export interface HeldInstrument { protocol: string; name: string; instrument: Instrument; holds: string[]; balance: { name: string; abi: Abi } | null }
const held = new Map<string, HeldInstrument>();
for (const d of protocolDescriptions) for (const i of d.instruments) for (const [network, contracts] of Object.entries(i.heldIn ?? {})) for (const contract of contracts)
  held.set(`${network}:${contract}`, { protocol: d.protocol, name: d.name, instrument: i, holds: i.holds?.[network as NetworkId] ?? [],
    balance: i.balance ? { name: i.balance.slice(0, i.balance.indexOf('(')), abi: parseAbi([`function ${i.balance} view returns (uint256)`] as never) as Abi } : null });
export const heldInstrument = (network: NetworkId, contract: string): HeldInstrument | null => held.get(`${network}:${contract.toLowerCase()}`) ?? null;
