import config from '../../config/config.json' with { type: 'json' };
export const settings = config.marketArchive;
export const FORMAT = 1;
export const kinds = ['options', 'loans', 'yields', 'rewards'] as const;
export type Kind = (typeof kinds)[number];
/** `short`: fewer rows than the day before, taken on the last try because the sources gave no more. */
export type Part = { tries: number; filled?: boolean; late?: boolean; short?: boolean } & (
  { state: 'missing'; reason: string } | { state: 'saved'; time: number; block?: string; rows: number }
);
export interface Header {
  t: 'header';
  format: typeof FORMAT;
  kind: Kind;
  day: string;
  planned: number;
  parts: Record<string, Part>;
}
export type Level = [number, number];
export type Counter = [number, number];
type N = number | null;
export type Loan = {
  t: 'loan';
  net: string;
  lender: string;
  id: string;
  lent: string | null;
  collateral: string | null;
  lentDecimals: N;
  collateralDecimals: N;
  supplied: string | null;
  borrowed: string | null;
  debt: Counter | null;
  deposit: Counter | null;
  borrowRate: N;
  supplyRate: N;
  limit: N;
  supplyCap: string | null;
  borrowCap: string | null;
  price: string | null;
  priceScale: N;
  flags: string[];
};
export type Option = {
  changeId?: number | null;
  t: 'option';
  id: string;
  time: number;
  /** null: the order book was not read. An empty list is a book without offers. */
  bids: Level[] | null;
  asks: Level[] | null;
  mark: N;
  iv: N;
  coin: N;
  future: string | null;
  open: N;
  volume: N;
  flags: string[];
};
export type Row =
  | Loan
  | Option
  | { t: 'future' | 'index'; id: string; time: number; bid: N; ask: N; mark: N; open: N; funding: N }
  | { t: 'yield'; net: string; coin: string; source: string; value: N; time: number; price: N; priceTime: N; basePrice?: N }
  | { t: 'pendle'; net: string; id: string; coin: string; expiry: N; fixedRate: N; baseRate: N; size: N }
  | { t: 'reward'; net: string; id: string; type: string; places: string[]; apr: N; size: N; dollarsADay: N; ends: N };
export type FileDay = { header: Header; rows: Row[] };
export type Batch = { rows: Row[]; block?: string; time?: number };
export type Collector = (kind: Kind, part: string, day: string, previous: Row[]) => Promise<Batch>;
export const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
// Retain only completed public history responses, only for the life of a fill process.
export function reuseHistory() {
  const requests = new Map<string, Promise<any>>();
  return (url: string) => {
    const known = requests.get(url);
    if (known) return known;
    const result = json(url).catch((error) => {
      requests.delete(url);
      throw error;
    });
    requests.set(url, result);
    if (requests.size > 4000) requests.delete(requests.keys().next().value!);
    return result;
  };
}
const pause = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));
/** Asks again after a refusal or a lost connection: one failed request must not cost a whole part of the day. */
export async function json(url: string, tries = settings.requestTries, wait = pause): Promise<any> {
  for (let i = 1; ; i++) {
    const res = await fetch(url, {
      headers: { 'User-Agent': process.env.VITEST ? 'Claude-test-script' : 'DeFiMon/market-archive' },
      signal: AbortSignal.timeout(20000),
    }).catch(() => null);
    if (res?.ok) return res.json();
    if (i >= tries || (res && res.status < 500 && ![408, 429].includes(res.status))) throw Error('Source unavailable');
    await wait(2 * i);
  }
}
