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
/**
 * The last block at or before noon, from the first node that finds it. Some nodes need half a minute for an old block or don't
 * have it at all, and one slow node must not cost every lender of its network.
 */
export async function firstBlock(clients: Promise<ChainClient>[], time: number, net: NetworkId) {
  let found = false;
  // The search stops by the clock, so the slower nodes stop as soon as one has answered.
  const clock = () => (found ? Infinity : Date.now());
  const block = await Promise.any(clients.map(async (client) => blockAt(await client, BigInt(time), net, clock)));
  found = true;
  return block;
}
export function collectors(history: typeof json = json): Collector {
  const known = new Map<string, Promise<any>>(),
    failures = new Map<string, number>();
  // Lenders of one network share an answer. A failure is asked again by the next lender, but not for ever.
  function shared<T>(key: string, ask: () => Promise<T>): Promise<T> {
    if ((failures.get(key) ?? 0) >= settings.requestTries) return Promise.reject(Error('No answer'));
    if (!known.has(key))
      known.set(
        key,
        ask().catch((error) => {
          failures.set(key, (failures.get(key) ?? 0) + 1);
          known.delete(key);
          throw error;
        }),
      );
    return known.get(key)!;
  }
  const node = (net: NetworkId, url: string) =>
    shared(net + url, async () => {
      const client = strict(makeClient(net, url));
      if ((await client.getChainId()) !== networks[net].id) throw Error('Network mismatch');
      return client;
    });
  return async (kind, part, day, prev) => {
    if (kind === 'options') return { rows: await options(part) };
    if (kind === 'rewards') return { rows: await rewards(day, day < dayOf() ? history : json) };
    if (part === 'pendle') return { rows: await pendle(day, day < dayOf() ? history : json) };
    const [network, lender] = part.split('/'),
      net = network as NetworkId,
      time = planned(day);
    const own = process.env[networks[net].rpcVariable],
      open = [...publicNodes[net]].sort((a, b) => Number(b.includes('blastapi')) - Number(a.includes('blastapi'))),
      urls = [...new Set([...(own ? [own] : []), ...open])];
    const block = await shared(net + time, () =>
      firstBlock(
        urls.map((url) => node(net, url)),
        time,
        net,
      ),
    );
    for (const url of urls) {
      try {
        const client = await node(net, url);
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
