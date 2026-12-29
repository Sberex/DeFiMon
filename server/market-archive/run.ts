import type { NetworkId } from '../../src/types.js';
import { networks } from '../networks.js';
import { publicNodes } from '../nodes.js';
import { makeClient } from '../rpc.js';
import { blockAt, dayOf, planned, shift } from './day.js';
import { reuseHistory, json, settings, kinds, type Collector } from './types.js';
import { loans } from './loans.js';
import { parts } from './markets.js';
import { options } from './options.js';
import { pendle, yields } from './yields.js';
import { rewards } from './rewards.js';
import type { Archive } from './store.js';

async function pinned(net: NetworkId, time: number, url: string) {
  const client = makeClient(net, url, undefined, { retryCount: 0 });
  if ((await client.getChainId()) !== networks[net].id) throw Error('Network mismatch');
  const block = await blockAt(client, BigInt(time), net);
  return { client, block };
}
export function collectors(history: typeof json = json): Collector {
  const clients = new Map<string, ReturnType<typeof pinned>>();
  let pending: Promise<Awaited<ReturnType<typeof options>>> | undefined;
  const currencies: string[] = [];
  return async (kind, part, day, prev) => {
    if (kind === 'options') {
      // Coalesce only the currencies the store still needs.
      currencies.push(part);
      pending ??= Promise.resolve().then(() => options(currencies));
      const rows = (await pending).get(part);
      if (!rows) throw Error('Books missing');
      return { rows };
    }
    if (kind === 'rewards') return { rows: await rewards(day, day < dayOf() ? history : json) };
    if (part === 'pendle') return { rows: await pendle(day, day < dayOf() ? history : json) };
    const [network, lender] = part.split('/'),
      net = network as NetworkId,
      time = planned(day);
    const urls = [...publicNodes[net]].sort((a, b) => Number(b.includes('blastapi')) - Number(a.includes('blastapi')));
    for (const url of new Set([process.env[networks[net].rpcVariable], ...urls])) {
      if (!url) continue;
      try {
        const key = net + url;
        if (!clients.has(key)) clients.set(key, pinned(net, time, url));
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
  if (failed || (incomplete && (manualFill || new Date(now()).getUTCHours() >= 22))) throw Error('Incomplete archive');
}
export function dates(db: Archive, from?: string, every = 1, today = dayOf()) {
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
    today,
    ...Array.from({ length: settings.repairDays }, (_, i) => shift(today, i - settings.repairDays)).filter((d) => d >= first),
  ];
}
