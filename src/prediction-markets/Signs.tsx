import { useEffect, useState, type ReactNode } from 'react';
import { apiUrl } from '../api';
import { dateLabel } from './Chart';
import { goodSigns, isSigns, judge, limits, stopSigns, type Facts, type Sale, type SignId, type SignsAnswer } from './signs';

export const whole = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 0 });
const chance = (v: number) => (v < 1 ? 'under 1%' : Number(v.toFixed(1)) + '%');
const billions = (usd: number) => '$' + (Math.abs(usd) / 1e9).toFixed(1).replace(/\.0$/, '') + ' billion';
const flow = (usd: number) => (Math.abs(usd) < 5e7 ? 'almost nothing' : billions(usd) + (usd < 0 ? ' left' : ' came in'));
const month = (key: string) =>
  new Date(key + '-15T00:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
const report = (name: string, coin: string, s: Sale | null) =>
  s === null
    ? `${name}: not known`
    : `${name} ${s.sold ? 'sold' : 'bought'} ${whole(Math.abs(s.change))} ${coin} (${dateLabel(s.date)})`;
const days = (n: number) => (n === 1 ? '1 day' : n + ' days');
const percentBelow = (price: number, average: number) => Math.round(100 * Math.abs(price / average - 1));
const polymarket = 'https://polymarket.com/event/';

type Row = { title: string; now: (f: Facts) => string | null; source: string; url: string };
const rows: Record<SignId, Row> = {
  broken: {
    title: 'Someone calculates a private key of Bitcoin or Ethereum from the public key',
    now: ({ broken: b }) =>
      b &&
      (Math.max(b.btc, b.eth) >= limits.happenedPercent
        ? 'Bettors treat it as proven. Act today.'
        : `Not proven. Bettors give ${chance(b.btc)} for Bitcoin and ${chance(b.eth)} for Ethereum by the end of 2027. If it happens, act on the same day.`),
    source: 'Polymarket',
    url: polymarket + 'bitcoin-cryptography-broken-by',
  },
  brokenBet: {
    title: `The bet that Bitcoin’s protection is broken by the end of 2027 stays above ${limits.brokenBetPercent}% for ${days(limits.brokenBetDays)}`,
    now: ({ brokenBet: b }) =>
      b && `${chance(b.now)} now, between ${chance(b.low)} and ${chance(b.high)} in the last ${days(limits.brokenBetDays)}.`,
    source: 'Polymarket',
    url: polymarket + 'bitcoin-cryptography-broken-by',
  },
  sales: {
    title: `Strategy sold bitcoin, or BitMine sold ETH, in the last ${days(limits.saleDays)}`,
    now: ({ sales: s }) =>
      s && `Newest reports: ${report('Strategy', 'BTC', s.strategy)}, ${report('BitMine', 'ETH', s.bitmine)}.`,
    source: 'CoinGecko',
    url: 'https://www.coingecko.com/en/treasuries',
  },
  outflow: {
    title: `The US Bitcoin funds lose more than ${billions(limits.outflowUsd)} in ${days(limits.outflowDays)}`,
    now: ({ funds: f }) => f && `In the ${days(limits.outflowDays)} up to ${dateLabel(f.through)}: ${flow(f.recent)}.`,
    source: 'BGeometrics',
    url: 'https://charts.bgeometrics.com/etf_btc_dark.html',
  },
  ethInBtc: {
    title: `For ETH: one ETH costs less than ${limits.ethInBtc} BTC`,
    now: ({ ethInBtc: p }) => (p === null ? null : `${p.toFixed(4)} BTC now.`),
    source: 'Binance',
    url: 'https://www.binance.com/en/trade/ETH_BTC',
  },
  trend: {
    title: `BTC closes above its ${limits.trendAverageDays}-day average for ${days(limits.trendDays)} in a row`,
    now: ({ trend: t }) =>
      t &&
      `${t.days < limits.trendDays ? `${t.days} of ${days(limits.trendDays)} so far` : days(t.days) + ' in a row'}. BTC is ${percentBelow(t.price, t.average)}% ${t.price < t.average ? 'below' : 'above'} the average of $${whole(t.average)}.`,
    source: 'Binance',
    url: 'https://www.binance.com/en/trade/BTC_USDT',
  },
  inflow: {
    title: `The US Bitcoin funds take in money for ${limits.inflowMonths} months in a row`,
    now: ({ funds: f }) => f && f.months.map((m) => `${month(m.month)}: ${flow(m.usd)}`).join(', ') + '.',
    source: 'BGeometrics',
    url: 'https://charts.bgeometrics.com/etf_btc_dark.html',
  },
  swing: {
    title: `The yearly price swing that option traders expect for BTC falls below ${limits.swingPercent}%`,
    now: ({ swing: v }) => (v === null ? null : `${Math.round(v)}% now.`),
    source: 'Deribit',
    url: 'https://www.deribit.com/options/BTC',
  },
  upgrade: {
    title: 'A quantum-safe upgrade starts on Bitcoin or Ethereum',
    now: ({ upgrade: u }) =>
      u &&
      (Math.max(u.btc, u.eth) >= limits.happenedPercent
        ? `Bettors treat it as done for ${u.btc >= limits.happenedPercent ? 'Bitcoin' : 'Ethereum'}.`
        : `Not yet. Bettors give ${chance(u.btc)} for Bitcoin and ${chance(u.eth)} for Ethereum by the end of 2027.`),
    source: 'Polymarket',
    url: polymarket + 'ethereum-quantum-resistant-signature-upgrade-activated-by',
  },
};

export type Loaded = SignsAnswer | 'failed' | undefined;
/** The signs and the long averages change slowly, so they are read once. Only a missing value is asked for again. */
export function useSigns(): Loaded {
  const [loaded, setLoaded] = useState<Loaded>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = () => (timer = setTimeout(() => setAttempt((n) => n + 1), limits.retryMinutes * 60000));
    fetch(apiUrl('/api/prediction-markets/signs'), {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
      .then(async (response) => {
        const data: SignsAnswer = response.ok ? await response.json() : null;
        if (!isSigns(data)) throw Error('Invalid signs');
        if (controller.signal.aborted) return;
        setLoaded(data);
        const { btcAverages, ethAverages } = data.facts;
        if (Object.values(judge(data.facts)).includes(null) || !btcAverages || !ethAverages) again();
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLoaded((before) => (typeof before === 'object' ? before : 'failed'));
        again();
      });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [attempt]);
  return loaded;
}

function Group({
  ids,
  title,
  meaning,
  facts,
  loading,
}: {
  ids: readonly SignId[];
  title: string;
  meaning: ReactNode;
  facts: Facts | null;
  loading: boolean;
}) {
  const stop = ids === stopSigns;
  const on = facts && judge(facts);
  const lit = on ? ids.filter((id) => on[id]).length : 0;
  const unknown = on ? ids.filter((id) => on[id] === null).length : ids.length;
  return (
    <section className={'pm-signs-group ' + (stop ? 'stop' : 'good')} aria-label={title}>
      <div className="pm-row">
        <h3>{title}</h3>
        <span className={'pm-sign-count' + (lit ? ' on' : '')}>
          {loading
            ? 'Checking…'
            : unknown === ids.length
              ? 'Not known'
              : `${lit} of ${ids.length} on${unknown ? `, ${unknown} not known` : ''}`}
        </span>
      </div>
      <p>{meaning}</p>
      <ul>
        {ids.map((id) => {
          const state = on?.[id] ?? null;
          const { title, now, source, url } = rows[id];
          const value = facts && now(facts);
          return (
            <li key={id} className={state ? 'on' : ''}>
              <span className={'pm-sign ' + (state === null ? 'unknown' : state ? 'on' : 'off')}>
                {state === null ? (loading ? '…' : 'Not known') : state ? 'On' : stop ? 'Off' : 'Not yet'}
              </span>
              <div>
                <b>{title}</b>
                <p>
                  {value ??
                    (loading ? 'Checking…' : facts ? 'Its source could not be read, so the sign may be on or off.' : '')}{' '}
                  <a href={url} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer">
                    {source} <span aria-hidden="true">↗</span>
                  </a>
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function Signs({ loaded }: { loaded: Loaded }) {
  const loading = loaded === undefined;
  const facts = loaded && loaded !== 'failed' ? loaded.facts : null;
  return (
    <section className="pm-card pm-signs" aria-label="Signs for the months ahead">
      <div className="pm-row">
        <h2>Signs for the months ahead</h2>
        {loaded && loaded !== 'failed' && (
          <span className="pm-meta">
            Checked {dateLabel(loaded.asOfUtc.slice(0, 10))}, {loaded.asOfUtc.slice(11, 16)} UTC
          </span>
        )}
      </div>
      {loaded === 'failed' && (
        <p role="status">
          The signs could not be read right now, so they may be on or off. The page tries again by itself.
        </p>
      )}
      <div className="pm-signs-groups">
        <Group
          ids={stopSigns}
          title="Stop signs"
          meaning="When one is on, stop buying and look again."
          facts={facts}
          loading={loading}
        />
        <Group
          ids={goodSigns}
          title="Good signs"
          meaning="Each one that is on makes the outlook better."
          facts={facts}
          loading={loading}
        />
      </div>
      <p>
        These signs are about the next months and years, not about the seven-day prices. News can be faster than this
        page. Not financial advice.
      </p>
    </section>
  );
}
