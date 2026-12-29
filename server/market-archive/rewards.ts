import { campaignPlaces } from '../merkl-list.js';
import { dayOf, planned, shift } from './day.js';
import { chainName, mapLimit } from './yields.js';
import { settings, json, num, type Row } from './types.js';
const root = 'https://api.merkl.xyz/v4/';
type Get = (url: string) => Promise<any>;
type Campaign = {
  id: string;
  type: string;
  startTimestamp: number | string;
  endTimestamp: number | string;
  opportunityId: string;
  Opportunity?: { type: string; chainId: number };
};
/**
 * A whole list of Merkl. Hidden entries are taken out of a page after it was cut, so a short or even an empty page can stand
 * in the middle of the list. Only the count says how many pages there are.
 */
async function all(get: Get, list: 'opportunities' | 'campaigns', query: string): Promise<any[]> {
  const count = Number(await get(root + list + '/count?' + query));
  if (!Number.isSafeInteger(count) || count > 100_000) throw Error('Invalid count');
  const pages = await mapLimit(
    Array.from({ length: Math.ceil(count / 100) }, (_, page) => page),
    async (page) => {
      const rows = await get(root + list + '/?items=100&page=' + page + '&' + query);
      if (!Array.isArray(rows)) throw Error('Invalid page');
      return rows;
    },
    3,
  );
  return [...new Map(pages.flat().map((o) => [String(o.id), o])).values()];
}
const active = (campaigns: Campaign[], time: number) =>
  campaigns.filter((c) => Number(c.startTimestamp) <= time && time < Number(c.endTimestamp));
const placesOf = (campaigns: Campaign[]) => [...new Set(campaigns.flatMap(campaignPlaces).map((p) => p.toLowerCase()))];
const lastEnd = (campaigns: Campaign[]) => (campaigns.length ? Math.max(...campaigns.map((c) => Number(c.endTimestamp))) : null);
const share = (percent: number | null) => (percent === null ? null : percent / 100);

async function today(time: number, get: Get): Promise<Row[]> {
  return (await all(get, 'opportunities', 'status=LIVE&campaigns=true')).map((o): Row => {
    const now = active(o.campaigns ?? [], time);
    return {
      t: 'reward',
      id: String(o.id),
      type: o.type,
      net: chainName(o.chainId),
      places: placesOf(now),
      apr: share(num(o.apr)),
      size: num(o.tvl),
      dollarsADay: num(o.dailyRewards),
      ends: lastEnd(now) ?? num(o.latestCampaignEnd),
    };
  });
}
/** A past day: the campaigns that ran then, also those that have ended since, with Merkl's own records of that day. */
async function before(day: string, time: number, get: Get): Promise<Row[]> {
  const programmes = new Map<string, Campaign[]>();
  const list: Campaign[] = await all(
    get,
    'campaigns',
    'endTimestamp=' + time + '&createdBefore=' + shift(day, 2) + '&withOpportunity=true',
  );
  for (const c of active(list, time))
    if (c.Opportunity && c.type !== 'INVALID')
      programmes.set(String(c.opportunityId), [...(programmes.get(String(c.opportunityId)) ?? []), c]);
  // The same 90 days are asked for every day in them, so that a repair of many days can use an answer again.
  const start = Math.floor(time / (90 * 86400)) * 90 * 86400,
    midnight = time - 43200;
  let asked = 0,
    failed = 0;
  const rows = await mapLimit(
    [...programmes],
    async ([id, campaigns]): Promise<Row> => {
      const records = async (field: string, key: string) => {
        asked++;
        const found: number[] = [];
        // One line for each campaign and day, newest first.
        for (let page = 0; page < 100; page++) {
          const lines = await get(
            root + 'opportunities/' + encodeURIComponent(id) + '/' + field + '-records?from=' + start +
              '&to=' + (start + 90 * 86400 - 1) + '&items=200&page=' + page,
          ).catch(() => null);
          if (!Array.isArray(lines)) {
            failed++;
            return null;
          }
          for (const line of lines) {
            if (Number(line.timestamp) !== midnight) continue;
            const value = num(line[key]);
            if (value === null) return null;
            found.push(value);
          }
          if (lines.length < 200 || Number(lines.at(-1).timestamp) < midnight) break;
        }
        return found.length ? found : null;
      };
      const [apr, size, dollars] = await Promise.all([
        records('apr', 'apr'),
        records('tvl', 'total'),
        records('daily-rewards', 'value'),
      ]);
      return {
        t: 'reward',
        id,
        type: campaigns[0].Opportunity!.type,
        net: chainName(campaigns[0].Opportunity!.chainId),
        places: placesOf(campaigns),
        apr: share(apr?.[0] ?? null),
        size: size?.[0] ?? null,
        dollarsADay: dollars?.reduce((a, b) => a + b, 0) ?? null,
        ends: lastEnd(campaigns),
      };
    },
    3,
  );
  if (failed > asked * (1 - settings.leastRowsShare)) throw Error('History unavailable');
  return rows;
}
export const rewards = (day: string, get: Get = json) =>
  day < dayOf() ? before(day, planned(day), get) : today(planned(day), get);
