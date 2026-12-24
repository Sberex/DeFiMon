import type { NetworkId } from '../../src/types.js';
import { makeClient, type ChainClient } from '../rpc.js';
import { ETHEREUM_SAVINGS_ARCHIVE_FALLBACK } from '../savings-rates.js';
export interface Moment { client: ChainClient; number: bigint; timestamp: number }
const KEEP_MS = 600_000, PROBE = 100_000n, DAY = 86_400;
/**
 * A block about `days` before `end`, found with two reads from the average time of a block. Its own time says how many
 * days lie between, so it does not have to be exact. Kept for ten minutes: every pool of a network shares it.
 */
export function createPast(options: { clientFor?: (network: NetworkId, fallback: boolean) => ChainClient | null; now?: () => number } = {}) {
  const now = options.now ?? Date.now, kept = new Map<string, { expires: number; moment: Promise<Moment> }>();
  const clientFor = options.clientFor ?? ((network: NetworkId, fallback: boolean) => {
    const own = process.env[`${network.toUpperCase()}_ARCHIVE_RPC_URL`];
    if (!fallback) return makeClient(network, own, undefined, { retryCount: 2 });
    return network === 'ethereum' && !own ? makeClient(network, ETHEREUM_SAVINGS_ARCHIVE_FALLBACK, undefined, { retryCount: 2 }) : null;
  });
  async function find(client: ChainClient, end: bigint, days: number): Promise<Moment> {
    const back = end > PROBE ? PROBE : end - 1n;
    const [last, probe] = await Promise.all([client.getBlock({ blockNumber: end }), client.getBlock({ blockNumber: end - back })]);
    const target = Number(last.timestamp) - days * DAY; let number = end, time = Number(last.timestamp), pace = (time - Number(probe.timestamp)) / Number(back);
    // Block times change (a faster network this week than last month), so the first guess is corrected.
    for (let i = 0; i < 4 && Math.abs(time - target) > days * DAY / 100; i++) {
      if (!(pace > 0)) throw new Error('Unreadable block times');
      const guess = number + BigInt(Math.round((target - time) / pace));
      if (guess <= 0n) throw new Error('The network is younger');
      const block = await client.getBlock({ blockNumber: guess }), at = Number(block.timestamp);
      if (guess !== number && at !== time) pace = Math.abs((at - time) / Number(guess - number));
      number = guess; time = at;
    }
    if (Math.abs(time - target) > days * DAY / 10) throw new Error('No block near that day');
    return { client, number, timestamp: time };
  }
  return async (network: NetworkId, end: bigint, days: number, fallback = false): Promise<Moment | null> => {
    const key = `${network}:${days}:${fallback}`, found = kept.get(key);
    if (found && found.expires > now()) return found.moment;
    const client = clientFor(network, fallback); if (!client) return null;
    const entry = { expires: now() + KEEP_MS, moment: find(client, end, days) }; kept.set(key, entry);
    entry.moment.catch(() => { if (kept.get(key) === entry) kept.delete(key); });
    return entry.moment;
  };
}
export const past = createPast();
