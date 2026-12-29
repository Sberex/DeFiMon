import type { NetworkId } from '../../src/types.js';
import { networks } from '../networks.js';
import { publicNodes } from '../nodes.js';
import { makeClient, type ChainClient } from '../rpc.js';
import { blockAt, dayOf, lastWindow, planned, shift } from './day.js';
import { reuseHistory, json, settings, kinds, type Collector } from './types.js';
import { loans } from './loans.js';
import { parts } from './markets.js';
import { options } from './options.js';
import { pendle, yields } from './yields.js';
import { rewards } from './rewards.js';
import type { Archive } from './store.js';

/**
 * A request that fails as a whole gives every question in it the same empty answer as a market that can't be read. Here it is
 * asked once more and is then an error, so that the next node is tried and no market is saved as unknown by accident.
 */
export function strict(client: ChainClient): ChainClient {
  const multicall = async (request: Parameters<ChainClient['multicall']>[0]) => {
    for (let again = true; ; again = false) {
      const answers = (await client.multicall(request)) as { error?: { functionName?: string } | null }[];
      if (!answers.some((a) => a?.error?.functionName === 'aggregate3')) return answers;
      if (!again) throw Error('Request failed');
    }
  };
  return { ...client, multicall: multicall as ChainClient['multicall'] };
}
async function pinned(net: NetworkId, time: number, url: string) {
  const client = strict(makeClient(net, url));
  if ((await client.getChainId()) !== networks[net].id) throw Error('Network mismatch');
  const block = await blockAt(client, BigInt(time), net);
  return { client, block };
}
export function collectors(history: typeof json = json): Collector {
  const clients = new Map<string, ReturnType<typeof pinned>>(),
    failures = new Map<string, number>();
  return async (kind, part, day, prev) => {
    if (kind === 'options') return { rows: await options(part) };
    if (kind === 'rewards') return { rows: await rewards(day, day < dayOf() ? history : json) };
    if (part === 'pendle') return { rows: await pendle(day, day < dayOf() ? history : json) };
    const [network, lender] = part.split('/'),
      net = network as NetworkId,
      time = planned(day);
    const urls = [...publicNodes[net]].sort((a, b) => Number(b.includes('blastapi')) - Number(a.includes('blastapi')));
    for (const url of new Set([process.env[networks[net].rpcVariable], ...urls])) {
      const key = net + url;
      if (!url || (failures.get(key) ?? 0) >= settings.requestTries) continue;
      try {
        if (!clients.has(key))
          clients.set(
            key,
            pinned(net, time, url).catch((error) => {
              // The next lender asks this node again, but not for ever.
              failures.set(key, (failures.get(key) ?? 0) + 1);
              clients.delete(key);
              throw error;
            }),
          );
        const { client, block } = await clients.get(key)!;
        const rows = kind === 'loans' ? await loans(net, lender, client, block, prev) : await yields(net, client, block, time);
        return { rows, block: String(block.number), time: Number(block.timestamp) };
      } catch {
        /* Try another provider with historical state. */
      }
    }
    throw Error('No historical state');
  };
}
export async function run(db: Archive, days: string[], manualFill = false, make = collectors, now = Date.now) {
  let incomplete = false,
    failed = false;
  const today = dayOf(now()),
    history = reuseHistory();
  for (const day of days) {
    const collect = make(history);
    for (const kind of kinds) {
      if (kind === 'options' && (manualFill || day !== today)) continue;
      try {
        const count = await db.save(kind, day, parts(kind), collect, () => Math.floor(now() / 1000));
        if (count) incomplete = true;
      } catch {
        failed = true;
        console.error(kind, 'verification failed');
      }
    }
  }
  if (failed || (incomplete && (manualFill || lastWindow(now())))) throw Error('Incomplete archive');
}
export function dates(db: Archive, from?: string, every = 1, now = Date.now()) {
  const today = dayOf(now);
  if (from) {
    planned(from);
    if (!Number.isSafeInteger(every) || every < 1 || every > 366) throw Error('Invalid interval');
    const days = [];
    for (let d = from; d < shift(today, -settings.repairDays); d = shift(d, every)) days.push(d);
    return days;
  }
  // Do not fabricate a week of missed runs on initial installation.
  const first = kinds.flatMap((k) => db.list(k).map((d) => d.day)).sort()[0] ?? today;
  return [
    // Before noon there is nothing to read yet: a morning reading would take the place of the one at noon.
    ...(now / 1000 >= planned(today) ? [today] : []),
    ...Array.from({ length: settings.repairDays }, (_, i) => shift(today, i - settings.repairDays)).filter((d) => d >= first),
  ];
}
