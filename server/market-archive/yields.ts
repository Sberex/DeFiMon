import { configuredTokenRegistry } from '../token-registry.js';
import { networks } from '../networks.js';
import { readSource, type Snapshot } from '../savings-rates.js';
import { settings, json, num, type Row } from './types.js';
import { planned, dayOf } from './day.js';
import { llamaCoin } from '../tx-history/prices.js';
import type { NetworkId } from '../../src/types.js';
export const sources = Object.values(configuredTokenRegistry).flatMap((t) => t.intrinsicOracles ?? []);
export const chainName = (id: number) => Object.entries(networks).find(([, v]) => v.id === id)?.[0] ?? String(id);
export async function mapLimit<T, R>(list: T[], run: (t: T) => Promise<R>, limit = 6) {
  const out: R[] = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (i < list.length) {
        const n = i++;
        out[n] = await run(list[n]);
      }
    }),
  );
  return out;
}
export async function prices(net: NetworkId, coins: string[], time: number) {
  const found = new Map<string, { price: number; timestamp: number }>();
  const unique = [...new Set(coins.map((c) => llamaCoin(net, c)))];
  for (let i = 0; i < unique.length; i += 40) {
    const data = await json('https://coins.llama.fi/prices/historical/' + time + '/' + unique.slice(i, i + 40).join(',')).catch(
      () => null,
    );
    for (const [k, v] of Object.entries(data?.coins ?? {}) as [string, { price: number; timestamp: number }][])
      if (v.price > 0 && Math.abs(v.timestamp - time) < 86400) found.set(k.split(':')[1].toLowerCase(), v);
  }
  return found;
}
export async function yields(net: NetworkId, client: Snapshot['client'], block: Snapshot['end'], time: number) {
  const list = sources.filter((s) => s.network === net);
  const quotes = await prices(
    net,
    list.flatMap((s) => [s.token, ...(s.underlying ? [s.underlying] : [])]),
    time,
  );
  const rows = await mapLimit(list, async (s): Promise<Row> => {
    const coin = s.token.toLowerCase(),
      q = quotes.get(coin);
    return {
      t: 'yield',
      net,
      coin,
      source: s.address.toLowerCase(),
      time: Number(block.timestamp),
      value: await readSource(client, s, block).catch(() => null),
      price: q?.price ?? null,
      priceTime: q?.timestamp ?? null,
      basePrice: s.underlying && !s.underlyingOracle ? (quotes.get(s.underlying.toLowerCase())?.price ?? null) : null,
    };
  });
  if (!rows.some((r) => r.t === 'yield' && r.value !== null)) throw Error('No oracle data');
  return rows;
}
// The daily history gives only the money in the trading pool unless these are asked for by name.
const fields = 'impliedApy,underlyingApy,totalTvl,tvl';
export async function pendle(day: string, get: (url: string) => Promise<any> = json): Promise<Row[]> {
  const root = 'https://api-v2.pendle.finance/core/v2/',
    past = day < dayOf();
  const list = [];
  for (let skip = 0; ;) {
    const page = await get(root + 'markets/all?limit=100&skip=' + skip + (past ? '' : '&isActive=true'));
    if (!page.results?.length) throw Error('Missing market page');
    list.push(...page.results);
    skip += page.results.length;
    if (skip >= page.total) break;
  }
  const rows = await mapLimit(
    list.filter(
      (m) => Date.parse(m.expiry) > planned(day) * 1000 && (!m.timestamp || Date.parse(m.timestamp) <= planned(day) * 1000),
    ),
    async (m): Promise<Row | null> => {
      const id = m.address.toLowerCase();
      const details = past
        ? (await get(root + m.chainId + '/markets/' + id + '/historical-data?time_frame=day&fields=' + fields)).results.find(
            (d: { timestamp: string }) => d.timestamp.startsWith(day),
          )
        : m.details;
      const size = num(details?.totalTvl ?? details?.tvl ?? details?.liquidity);
      if (size === null || size < settings.pendleMinimumUsd) return null;
      return {
        t: 'pendle',
        net: chainName(m.chainId),
        id,
        coin: (m.underlyingAsset ?? '').split('-').at(-1).toLowerCase(),
        expiry: Date.parse(m.expiry) / 1000,
        fixedRate: num(details.impliedApy),
        baseRate: num(details.underlyingApy),
        size,
      };
    },
  );
  return rows.filter((r): r is Row => r !== null);
}
