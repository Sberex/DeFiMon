import { campaignPlaces } from '../merkl-list.js';
import { dayOf, planned } from './day.js';
import { chainName, mapLimit } from './yields.js';
import { json, num, type Row } from './types.js';
const root = 'https://api.merkl.xyz/v4/opportunities/';
export async function rewards(day: string, get = json) {
  const past = day < dayOf(),
    time = planned(day),
    list = new Map();
  for (let page = 0; page < 200; page++) {
    const data = await get(root + '?items=100&campaigns=true&page=' + page + (past ? '' : '&status=LIVE'));
    if (!Array.isArray(data)) throw Error('Invalid page');
    for (const o of data) list.set(o.id, o);
    if (data.length < 100) break;
    if (page === 199) throw Error('Too many pages');
  }
  const selected = [...list.values()].filter(
    (o) => !past || (Number(o.earliestCampaignStart) <= time && Number(o.latestCampaignEnd) > time),
  );
  let responses = 0;
  const result = await mapLimit(
    selected,
    async (o): Promise<Row> => {
      const records = async (field: string, key: string) => {
        const start = Math.floor(time / (90 * 86400)) * 90 * 86400;
        const rows = await get(
          root + encodeURIComponent(o.id) + '/' + field + '-records?from=' + start + '&to=' + (start + 90 * 86400 - 1),
        ).catch(() => null);
        if (!Array.isArray(rows)) return null;
        responses++;
        const matches = rows.filter((r: { timestamp: string }) => Number(r.timestamp) === time - 43200);
        if (!matches.length) return null;
        if (field !== 'daily-rewards') return num(matches[0][key]);
        const amounts = matches.map((r: { value: unknown }) => num(r.value));
        return amounts.every((amount) => amount !== null) ? amounts.reduce((a, b) => a + b, 0) : null;
      };
      const [apr, size, dollarsADay] = past
        ? await Promise.all([records('apr', 'apr'), records('tvl', 'total'), records('daily-rewards', 'dailyRewards')])
        : [num(o.apr), num(o.tvl), num(o.dailyRewards)];
      const active = (o.campaigns ?? []).filter(
        (c: { startTimestamp: number; endTimestamp: number }) => c.startTimestamp <= time && time < c.endTimestamp,
      );
      const places: string[] = active.flatMap(campaignPlaces);
      return {
        t: 'reward',
        id: String(o.id),
        type: o.type,
        net: chainName(o.chainId),
        places: [...new Set(places.map((p) => p.toLowerCase()))],
        apr: apr === null ? null : apr / 100,
        size,
        dollarsADay,
        ends: active.length
          ? Math.max(...active.map((c: { endTimestamp: number }) => Number(c.endTimestamp)))
          : num(o.latestCampaignEnd),
      };
    },
    3,
  );
  if (past && !responses) throw Error('History unavailable');
  return result;
}
