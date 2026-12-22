import { decodeEventLog, parseAbiItem, toEventSelector, type AbiEvent, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { protocolDescriptions, type ProtocolDescription } from '../protocol-descriptions.js';
import type { RawLog } from './types.js';
/**
 * Exit queues described in config/protocols (`queue`). A wallet asks a protocol for its money back, the shares wait in the
 * queue, and somebody else's transaction pays days or minutes later. Until then they are still the wallet's
 * (DeFiMon Manifest: in transit), at `redeem:<queue contract>`.
 */
export interface QueueMove { queue: string; name: string; /** The share the queue keeps. */ token: string; asked: boolean; /** Raw amount, or null where the event only says how much was paid. */ shares: bigint | null }
interface Described { name: string; token: string; asked: boolean; item: AbiEvent; owner: string; shares?: string }
export function queueReader(descriptions: readonly ProtocolDescription[] = protocolDescriptions) {
  const events = new Map<string, Described>(), tokens = new Map<string, string>();
  for (const d of descriptions) for (const i of d.instruments) if (i.queue) for (const [network, contracts] of Object.entries(i.core ?? {})) for (const contract of contracts) {
    const token = i.holds![network as NetworkId]![0]!; tokens.set(`${network}:${contract}`, token);
    for (const part of ['asked', 'paid'] as const) for (const q of i.queue[part]) { const item = parseAbiItem(`event ${q.event}`) as AbiEvent; events.set(`${network}:${contract}:${toEventSelector(item)}`, { name: d.name, token, asked: part === 'asked', item, owner: q.owner, shares: q.shares }); }
  }
  return {
    /** The share a queue contract keeps, or null for any other contract. */
    keeps: (network: NetworkId, contract: string): string | null => tokens.get(`${network}:${contract}`) ?? null,
    /** What one log says about the wallet's place in a queue. */
    move(network: NetworkId, log: RawLog, wallet: string): QueueMove | null {
      const queue = log.address.toLowerCase(), e = events.get(`${network}:${queue}:${log.topics[0]}`); if (!e) return null;
      try {
        const args = decodeEventLog({ abi: [e.item], data: log.data as Hex, topics: log.topics as [Hex, ...Hex[]] }).args as unknown as Record<string, unknown>;
        if (String(args[e.owner]).toLowerCase() !== wallet) return null;
        return { queue, name: e.name, token: e.token, asked: e.asked, shares: e.shares ? args[e.shares] as bigint : null };
      } catch { return null; }
    },
  };
}
export const exitQueues = queueReader();
