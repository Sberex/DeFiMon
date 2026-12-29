import { type Kind, type Level, type Loan, type Row } from './types.js';
import { rateBetween } from '../month-rates.js';
import { openArchive, type Archive } from './store.js';
import { shift } from './day.js';
export function weighted(levels: Level[], size: number) {
  if (!(size > 0)) return null;
  let left = size,
    cost = 0;
  for (const [price, amount] of levels) {
    if (amount <= 0 || price < 0) return null;
    const take = Math.min(amount, left);
    cost += price * take;
    left -= take;
    if (left <= 0) return cost / size;
  }
  return null;
}
type Market = Pick<Loan, 'net' | 'lender' | 'id'>;
type Coin = { net: string; coin: string; source?: string };
export function reader(open: () => Promise<Archive> = openArchive) {
  const readDay = async (kind: Kind, day: string) => (await open()).read(kind, day);
  const archiveDays = async (kind: Kind) => (await open()).days(kind);
  async function rate(m: Market, from: string, to: string, side: 'debt' | 'deposit') {
    const store = await open();
    const get = async (day: string) => {
      const row = (await store.read('loans', day))?.rows.find(
        (r) => r.t === 'loan' && r.net === m.net && r.lender === m.lender && r.id === m.id,
      );
      const v = row?.t === 'loan' && row[side];
      return v ? { value: v[0], time: v[1] } : null;
    };
    const a = await get(from);
    if (!a || from >= to) return null;
    for (const day of [
      to,
      ...store
        .list('loans')
        .map((d) => d.day)
        .filter((d) => d > to),
    ]) {
      const b = await get(day);
      if (!b) {
        if (day === to) return null;
        continue;
      }
      if (b.time === a.time) continue;
      const value = rateBetween(a, b, side === 'deposit');
      return value === null ? null : { rate: value, day, extended: day !== to, fromTime: a.time, toTime: b.time };
    }
    return null;
  }
  async function optionPrice(id: string, day: string, size: number, side: 'buy' | 'sell') {
    const row = (await readDay('options', day))?.rows.find((r) => r.t === 'option' && r.id === id);
    return row?.t === 'option' ? weighted(side === 'buy' ? row.asks : row.bids, size) : null;
  }
  async function coinYield(c: Coin, from: string, to: string) {
    const db = await open();
    const get = async (day: string) =>
      (await db.read('yields', day))?.rows.filter(
        (r): r is Extract<Row, { t: 'yield' }> =>
          r.t === 'yield' && r.net === c.net && r.coin === c.coin && (!c.source || c.source === r.source),
      );
    const a = await get(from),
      b = await get(to);
    if (a?.length !== 1 || b?.length !== 1 || a[0].source !== b[0].source || !a[0].value || !b[0].value || b[0].time <= a[0].time)
      return null;
    const gap = (v: (typeof a)[number]) => (v.price && v.value && v.basePrice ? v.price / (v.value * v.basePrice) - 1 : null);
    const growth = b[0].value / a[0].value - 1;
    return { growth, rate: (growth * 31536000) / (b[0].time - a[0].time), startGap: gap(a[0]), endGap: gap(b[0]) };
  }
  async function rewardRate(market: { net: string; id: string }, from: string, to: string) {
    const db = await open();
    let sum = 0,
      days = 0;
    for (let d = from; d <= to; d = shift(d, 1)) {
      const matches = (await db.read('rewards', d))?.rows.filter(
        (r): r is Extract<Row, { t: 'reward' }> =>
          r.t === 'reward' && r.net === market.net && (r.places.includes(market.id) || r.id === market.id),
      );
      if (matches?.length && matches.every((r) => r.apr !== null)) {
        days++;
        sum += matches.reduce((s, r) => s + r.apr!, 0);
      }
    }
    return { days, rate: days ? sum / days : null };
  }
  return {
    readDay,
    archiveDays,
    optionPrice,
    coinYield,
    rewardRate,
    loanCost: (m: Market, a: string, b: string) => rate(m, a, b, 'debt'),
    depositYield: (m: Market, a: string, b: string) => rate(m, a, b, 'deposit'),
  };
}
export const { archiveDays, readDay, optionPrice, coinYield, rewardRate, loanCost, depositYield } = reader();
