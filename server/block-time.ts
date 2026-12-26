import parameters from '../config/config.json' with { type: 'json' };
import type { NetworkId } from '../src/types.js';
import { YEAR_SECONDS } from './rates.js';
import type { ChainClient } from './rpc.js';
/**
 * How many blocks a network makes in a year, from its own latest blocks. Some lenders give their rate for each block, and the
 * number of blocks a year in their contracts can be years old: Compound v2's stands for one every 15 seconds, and Ethereum
 * makes one every 12, so its loans cost a quarter more than that number says.
 */
const LOOK_BACK = BigInt(parameters.loanRates.blockTimeBlocks), KEEP_MS = parameters.loanRates.blockTimeCacheMinutes * 60_000;
const known = new Map<NetworkId, { perYear: number; until: number }>();
export async function blocksPerYear(client: ChainClient, network: NetworkId, block: bigint, now = Date.now): Promise<number> {
  const held = known.get(network); if (held && held.until > now()) return held.perYear;
  const [end, start] = await Promise.all([client.getBlock({ blockNumber: block }), client.getBlock({ blockNumber: block - LOOK_BACK })]);
  const seconds = Number(end.timestamp - start.timestamp); if (!(seconds > 0)) throw new Error('No time between two blocks');
  const perYear = YEAR_SECONDS * Number(LOOK_BACK) / seconds; known.set(network, { perYear, until: now() + KEEP_MS });
  return perYear;
}
