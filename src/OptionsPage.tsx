import { useEffect, useState, useRef } from 'react';
import { apiUrl } from './api';
import './options.css';
import config from '../docs/options/strategy-v1.json';
import improved from '../docs/options/strategy-v2.json';
import { Forecasts, HistoryTest, ImprovedResults, type ImprovedForecast, type ImprovedResult } from './OptionsImproved';
import { money, pct, ProfitChart, utc, type Asset, type Point } from './options-parts';

type Bin = { label: string; p: number | null; mid: number | null; average?: number | null; covered: boolean };
type Event = {
  asset: Asset;
  slug: string;
  kind?: 'above' | 'range';
  end: number;
  spot?: number;
  asOf: number;
  error?: string;
  bins: Bin[];
  candidate?: {
    shares: number;
    expected: number;
    limit?: number;
    reason?: string;
    side: string;
    label: string;
    price: number;
    p: number;
  };
};
type Account = {
  accountId: string;
  initial: string;
  cash: string;
  available: string;
  equity: string | null;
  profit: string;
  risk: string;
  reserved: string;
  paused: boolean;
};
type Result = Partial<ImprovedResult> & {
  tradingRoi: number | null;
  portfolioApr: number;
  annualTurnover: number;
  maxDrawdown: number | null;
  utilization: number;
  settled: number;
  days: number;
  apr95: number[] | null;
  evidenceStatus: string;
};
type Overview = {
  account: Account;
  accounts: Account[];
  performance: Result | null;
  capacity: { largestProfitableTestedUsd: number | null } | null;
  phase: string;
  firstDay: string;
  missed?: number;
  counts: Record<string, number>;
  health: { asset: string; verified: number; events: number; error: string | null }[];
};
type Snap<T> = { runId: string; asOfUtc: string; stale: boolean; revision: string; data: T };
type Row = {
  id: string;
  time: number;
  slug: string;
  asset: Asset;
  label: string;
  side: string;
  shares: number;
  profit?: string;
  cost?: string;
  state: string;
  reason?: string;
  first?: { p: number };
  second?: { fee: string; edge: number };
  fillUtc?: string;
};
type Method = 'improved' | 'first';
type Detail = {
  events: Event[];
  journal: { rows: Row[]; next: string | null };
  performance: {
    result?: { curve: Point[] };
    forecast?: { events: number; loss: Record<string, number> } | ImprovedForecast;
  };
};
const methods = {
  improved: {
    label: 'Improved method',
    path: '/api/options/v2/',
    account: improved.account.accountId,
    titles: { events: 'Forecasts', journal: 'Paper bets', performance: 'Results' },
  },
  first: {
    label: 'First method',
    path: '/api/options/v1/',
    account: config.account.accountId,
    titles: { events: 'Upcoming ranges', journal: 'Paper journal', performance: 'Results' },
  },
};
const schedule = config.schedule;
const slotTime = (t: string) => Number(t.slice(0, 2)) * 3600000 + Number(t.slice(3)) * 60000;
const start = slotTime(schedule.fastWindowStartUtc),
  end = slotTime(schedule.fastWindowEndUtc);
function nextScan(now: number, method: Method) {
  const every = improved.schedule.checkEverySeconds * 1000;
  if (method === 'improved') return (Math.floor(now / every) + 1) * every;
  const midnight = now - (now % 86400000);
  return (
    schedule.entrySlots.map((t) => midnight + slotTime(t)).find((t) => t > now) ??
    midnight + 86400000 + slotTime(schedule.entrySlots[0])
  );
}
const accounts = [config.comparisonAccounts[0], config.account, ...config.comparisonAccounts.slice(1)];
function Research() {
  const [later, setLater] = useState(false),
    [size, setSize] = useState(1000),
    [roi, setRoi] = useState((38.14451173 / 361.85548827) * 100);
  const gain = later ? 7.0845509 : 38.14451173,
    spent = later ? 12.9154491 : 361.85548827;
  const apr = ((gain / 1000) * 365) / 249;
  return (
    <section className="op-panel">
      <div className="op-flex">
        <div>
          <small>Historical replay · $1,000 illustrative balance</small>
          <h2>How far is the research target?</h2>
        </div>
        <div className="op-switch">
          {['Earlier prices', 'Later matches'].map((v, i) => (
            <button key={v} aria-pressed={later === !!i} onClick={() => setLater(!!i)}>
              {v}
            </button>
          ))}
        </div>
      </div>
      <div className="op-stats">
        <div>
          Portfolio APR<b>{pct(apr)}</b>
        </div>
        <div>
          Trading ROI<b>{pct(gain / spent)}</b>
        </div>
        <div>
          Annual turnover<b>{(((spent / 1000) * 365) / 249).toFixed(3)}×</b>
        </div>
        <div>
          Net profit<b>{money(gain)}</b>
        </div>
      </div>
      <div className="op-meter">
        <span style={{ width: apr * 200 + '%' }} />
      </div>
      <div className="op-flex">
        <small>0%</small>
        <small>30–50% research target</small>
      </div>
      <p>
        21 Apr – 25 Dec 2026 · 249 days.{' '}
        {later
          ? 'Only two BTC signals matched later trades. Both won. No ETH matches.'
          : 'All 79 signals assume an earlier price was still available.'}{' '}
        Neither replay establishes executable returns. No replay enters the paper ledger.
      </p>
      <p>
        The replay covered Tuesday to Friday only, and luck alone gives a result this good about one time in five. No
        method tested so far supports the 30–50% target.
      </p>
      <details>
        <summary>Target calculator</summary>
        <div className="op-flex">
          <select aria-label="Illustrative capital" value={size} onChange={(e) => setSize(+e.target.value)}>
            {accounts.map((a) => (
              <option value={+a.initialCash} key={a.accountId}>
                {money(a.initialCash)}
              </option>
            ))}
          </select>
          <label>
            Assumed trading ROI {roi.toFixed(2)}%{' '}
            <input
              type="range"
              min="0"
              max="25"
              step=".01"
              value={roi}
              onChange={(e) => setRoi(+e.target.value)}
            />
          </label>
        </div>
        <p>
          Annual profit needed {money(size * 0.3)} – {money(size * 0.5)}.{' '}
          {roi
            ? 'Required annual spending at this return is ' +
              money((size * 30) / roi) +
              ' – ' +
              money((size * 50) / roi) +
              '.'
            : 'Zero trading ROI cannot produce positive profit.'}{' '}
          Liquidity and the two daily order limits can prevent this much spending.
        </p>
      </details>
    </section>
  );
}
function Ranges({ events, late }: { events: Event[]; late: boolean }) {
  const [asset, setAsset] = useState<Asset>('BTC'),
    [slug, setSlug] = useState('');
  const dates = events.filter((e) => e.asset === asset),
    e = dates.find((v) => v.slug === slug) ?? dates[0];
  return (
    <>
      <div className="op-flex">
        <div className="op-switch">
          {(['BTC', 'ETH'] as const).map((a) => (
            <button key={a} aria-pressed={a === asset} onClick={() => setAsset(a)}>
              {a}
            </button>
          ))}
        </div>
        {e && (
          <select aria-label="Reference close" value={e.slug} onChange={(ev) => setSlug(ev.target.value)}>
            {dates.map((d) => (
              <option key={d.slug} value={d.slug}>
                {utc(d.end)}
              </option>
            ))}
          </select>
        )}
      </div>
      {!e ? (
        <p>No eligible {asset} ranges in this snapshot.</p>
      ) : (
        <>
          <div className="op-flex">
            <h2>
              {asset} · {e.spot?.toLocaleString('en-US')} USDT
            </h2>
            <a href={'https://polymarket.com/event/' + e.slug} rel="noreferrer" target="_blank">
              Polymarket ↗
            </a>
          </div>
          <p>Binance one-minute close · {utc(e.asOf)} · Calibration pending</p>
          {e.error && <p role="status">{e.error}</p>}
          <table>
            <thead>
              <tr>
                <th>Range</th>
                <th>Model</th>
                <th>Market YES</th>
              </tr>
            </thead>
            <tbody>
              {e.bins.map((b) => (
                <tr key={b.label}>
                  <th>
                    {b.label}
                    {!b.covered ? ' *' : ''}
                  </th>
                  {[b.p, b.mid].map((v, i) => (
                    <td key={i}>
                      {pct(v)}
                      <i style={{ width: (v ?? 0) * 100 + '%', background: i ? '#91a7ce' : '#2556cb' }} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <small>
            * Outside verified strike coverage. Market midpoint is indicative. A dash means a quote or estimate is
            missing.
          </small>
          <p>
            {late || e.end <= Date.now()
              ? 'Preview expired.'
              : e.candidate?.reason
                ? (reasons[e.candidate.reason] ?? 'Order unavailable')
                : e.candidate
                  ? `Paper candidate · ${e.candidate.side} ${e.candidate.label} · ${pct(e.candidate.p)} estimated chance · ${e.candidate.shares} shares · maximum loss ${money(e.candidate.price)} · estimated gain ${money(e.candidate.expected)} · uniform ask limit ${((e.candidate.limit ?? 0) * 100).toFixed(2)}¢`
                  : 'Waiting for a verified price and at least 5¢ expected gain per share after costs.'}
          </p>
        </>
      )}
    </>
  );
}
const reasons: Record<string, string> = {
  THIN_BOOK: 'Too few shares available',
  EDGE_GONE: 'Expected gain became too small',
  RISK_LIMIT: 'Account limit reached',
  BOOK: 'Invalid or unavailable quote',
  PRICE_LIMIT: 'Price outside limit',
  CONFIRM_TIMEOUT: 'Confirmation missed',
  MINIMUM: 'Below minimum order',
  RULES_CHANGED: 'Contract terms or prices could not be confirmed',
  INTERRUPTED: 'The check broke off',
};
export default function OptionsPage() {
  const [method, setMethod] = useState<Method>('improved'),
    [account, setAccount] = useState(methods.improved.account),
    [page, setPage] = useState<keyof Detail>('events');
  const [status, setStatus] = useState(''),
    [cursor, setCursor] = useState('0');
  const [snap, setSnap] = useState<Snap<Overview>>(),
    [detail, setDetail] = useState<Partial<Detail>>({}),
    [error, setError] = useState(''),
    [refresh, setRefresh] = useState(0);
  const latest = useRef<Snap<Overview> | undefined>(undefined);
  const { path, titles } = methods[method];
  function choose(next: Method) {
    if (next === method) return;
    latest.current = undefined;
    setSnap(undefined);
    setDetail({});
    setError('');
    setMethod(next);
    setAccount(methods[next].account);
    setStatus('');
    setCursor('0');
  }
  useEffect(() => {
    let retryConflict = false,
      unpublished = false;
    let timer: number,
      controller: AbortController | undefined,
      alive = true,
      lastKey = '';
    async function update() {
      clearTimeout(timer);
      controller?.abort();
      if (!alive || document.hidden || unpublished) return;
      controller = new AbortController();
      const signal = controller.signal;
      const base = '?accountId=' + account;
      async function get(route: string) {
        const res = await fetch(apiUrl(path + route), { signal, cache: 'no-cache' });
        if (!signal.aborted && res.status === 404 && route.startsWith('overview')) unpublished = true;
        if (!res.ok) throw Error(String(res.status));
        return res.json();
      }
      try {
        const s: Snap<Overview> = await get('overview' + base);
        if (signal.aborted) return;
        const prior = latest.current;
        if (prior?.runId === s.runId && +prior.revision > +s.revision) throw Error('stale');
        latest.current = s;
        setSnap(s);
        const key = s.runId + s.revision;
        if (lastKey !== key) {
          setDetail({});
          const d = await get(
            page +
              base +
              '&revision=' +
              s.revision +
              (page === 'journal' ? '&cursor=' + cursor + (status ? '&status=' + status : '') : ''),
          );
          if (signal.aborted) return;
          if (d.runId !== s.runId || d.revision !== s.revision) throw Error('409');
          setDetail({ [page]: d.data });
          lastKey = key;
        }
        setError('');
        retryConflict = false;
      } catch (e) {
        if (!signal.aborted && String(e) === 'Error: 409' && !retryConflict) {
          retryConflict = true;
          void update();
          return;
        }
        if (!signal.aborted)
          setError(
            String(e) === 'Error: 404'
              ? 'This paper test has no published results yet.'
              : 'Could not verify the latest paper report. Displayed results may be delayed.',
          );
      } finally {
        if (alive && !signal.aborted && !unpublished) {
          const now = Date.now(),
            minute = now % 86400000;
          const fast = method === 'first' && minute >= start && minute < end;
          const boundary = (minute < start ? start : minute < end ? end : start + 86400000) - minute;
          timer = window.setTimeout(
            update,
            Math.min(
              boundary + 100,
              1000 *
                (latest.current?.data.phase === 'confirming'
                  ? schedule.confirmationPagePollSeconds
                  : fast
                    ? schedule.activePagePollSeconds
                    : schedule.idlePagePollSeconds),
            ),
          );
        }
      }
    }
    setDetail({});
    void update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    return () => {
      alive = false;
      controller?.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
    };
  }, [page, status, account, cursor, refresh, path, method]);
  const v = snap?.data.account.accountId === account ? snap.data : null,
    a = v?.account,
    r = v?.performance;
  return (
    <main className="op-lab">
      <header className="op-flex">
        <a href={import.meta.env.BASE_URL}>
          <img width="32" height="32" alt="" src={import.meta.env.BASE_URL + 'favicon.svg'} />
          DeFiMon
        </a>
        <span>Paper only · UTC</span>
      </header>
      <div className="op-flex">
        <div>
          <small>Options research / BTC & ETH</small>
          <h1>{method === 'improved' ? 'Price forecasts from options' : 'Price Range'}</h1>
        </div>
        <button onClick={() => setRefresh((n) => n + 1)}>Refresh report</button>
      </div>
      <div className="op-switch" role="group" aria-label="Method">
        {(Object.keys(methods) as Method[]).map((m) => (
          <button key={m} aria-pressed={m === method} onClick={() => choose(m)}>
            {methods[m].label}
          </button>
        ))}
      </div>
      <p>
        {method === 'improved'
          ? 'Option prices show how likely BTC and ETH are to close above or below a price. Where Polymarket sells that chance too cheaply, the test buys it with simulated money. No wallet or real funds are involved.'
          : 'Options prices estimate the chance of each range. Simulated orders use Polymarket quotes. No wallet or real funds are involved.'}
      </p>
      {(error || snap?.stale) && (
        <p className="op-warning" role="status">
          {error ||
            (method === 'improved'
              ? 'The last check is late. No bets are shown until the next one.'
              : 'Worker heartbeat delayed. Previews are suspended.')}
        </p>
      )}
      {!snap && !error && <p role="status">Checking the latest published snapshot…</p>}
      {v && snap && a && (
        <>
          <div className="op-flex">
            <div>
              <b>
                {a.paused || v.phase === 'paused'
                  ? 'Entries paused'
                  : v.phase === 'confirming'
                    ? 'Confirming a price'
                    : method === 'improved'
                      ? 'Watching prices'
                      : 'Watching ranges'}
              </b>
              <p>
                Data as of {utc(snap.asOfUtc)} · Next scheduled check {utc(nextScan(Date.now(), method))}
              </p>
            </div>
            {v.accounts.length > 1 && (
              <select
                aria-label="Paper account"
                value={account}
                onChange={(e) => {
                  setAccount(e.target.value);
                  setCursor('0');
                }}
              >
                {v.accounts.map((b) => (
                  <option key={b.accountId} value={b.accountId}>
                    {money(b.initial)} paper
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="op-stats op-summary">
            {[
              ['Equity', money(a.equity)],
              ['Settled profit', money(a.profit)],
              ['Open cost', money(a.risk)],
              ['Settled trades', v.counts.settled],
            ].map(([k, n]) => (
              <div key={k}>
                {k}
                <b>{n}</b>
              </div>
            ))}
          </div>
          <p>
            Available {money(a.available)} · Reserved {money(a.reserved)} · Missed checks {v.missed ?? 0} ·{' '}
            {v.health
              .map((x) => x.asset + ' ' + (x.error ?? x.verified + '/' + x.events + ' verified'))
              .join(' · ')}
          </p>
          <section className="op-panel">
            <div className="op-switch">
              {(Object.keys(titles) as (keyof Detail)[]).map((k) => (
                <button key={k} aria-pressed={page === k} onClick={() => setPage(k)}>
                  {titles[k]}
                </button>
              ))}
            </div>
            {detail.events &&
              (method === 'improved' ? (
                <Forecasts events={detail.events} late={!!error || snap.stale} />
              ) : (
                <Ranges events={detail.events} late={!!error || snap.stale} />
              ))}
            {detail.journal && (
              <>
                <div className="op-flex">
                  <select
                    value={status}
                    aria-label="Journal filter"
                    onChange={(e) => {
                      setStatus(e.target.value);
                      setCursor('0');
                    }}
                  >
                    {['', 'open', 'reserved', 'settled', 'skipped'].map((s) => (
                      <option key={s} value={s}>
                        {s || 'All attempts'}
                      </option>
                    ))}
                  </select>
                  <a
                    href={apiUrl(
                      path +
                        'journal.csv?revision=' +
                        snap.revision +
                        '&accountId=' +
                        account +
                        (status ? '&status=' + status : ''),
                    )}
                  >
                    Download CSV
                  </a>
                </div>
                {!detail.journal.rows.length && <p>No attempts in this selection.</p>}
                {detail.journal.rows.map((row) => (
                  <details key={row.id}>
                    <summary>
                      {row.asset} {row.label} · {row.side} · {row.state} {money(row.profit)}
                    </summary>
                    <p>
                      {utc(row.time)} · {row.shares} shares · {pct(row.first?.p)} forecast · {money(row.cost)} cost
                      · {money(row.second?.fee)} fee · {row.reason ? (reasons[row.reason] ?? row.reason) : ''}
                    </p>
                    <a href={'https://polymarket.com/event/' + row.slug}>Polymarket ↗</a>
                  </details>
                ))}
                {cursor !== '0' && <button onClick={() => setCursor('0')}>Newest</button>}
                {detail.journal.next && <button onClick={() => setCursor(detail.journal!.next!)}>Older</button>}
              </>
            )}
            {detail.performance && method === 'improved' && (
              <ImprovedResults
                result={detail.performance.result as ImprovedResult | null | undefined}
                forecast={detail.performance.forecast as ImprovedForecast | undefined}
              />
            )}
            {detail.performance && method === 'first' && (
              <>
                <h2>30–50% sustainable portfolio APR</h2>
                <p>
                  Research target, not supported by the history tests · {r?.evidenceStatus ?? 'Collecting evidence'} · {r?.days ?? 0} complete UTC
                  days. Returns include idle days and simulated trading costs.
                </p>
                <div className="op-stats">
                  {[
                    ['Settled APR', pct(r?.portfolioApr)],
                    ['Trading ROI', pct(r?.tradingRoi)],
                    ['Annual turnover', r ? r.annualTurnover.toFixed(2) + '×' : '—'],
                    ['Utilization', pct(r?.utilization)],
                    ['Max drawdown', pct(r?.maxDrawdown)],
                    ['Tested capacity', money(v.capacity?.largestProfitableTestedUsd)],
                  ].map(([k, n]) => (
                    <div key={k}>
                      {k}
                      <b>{n}</b>
                    </div>
                  ))}
                </div>
                <p>
                  95% APR interval {r?.apr95?.map(pct).join(' to ') ?? 'pending'} · Missing marks leave equity and
                  drawdown unknown.
                </p>
                {detail.performance.result && <ProfitChart curve={detail.performance.result.curve} />}
                {detail.performance.forecast && 'loss' in detail.performance.forecast && (
                  <>
                    <h2>Forecast accuracy</h2>
                    <p>{detail.performance.forecast.events} paired events · Lower Brier loss is better</p>
                    {Object.entries(detail.performance.forecast.loss).map(([k, n]) => (
                      <p key={k}>
                        {k} · {n.toFixed(5)}
                      </p>
                    ))}
                  </>
                )}
              </>
            )}
          </section>
        </>
      )}
      {method === 'improved' ? <HistoryTest /> : <Research />}
      <p>Research only · Market depth, fees and execution can change. No guarantee of future returns.</p>
    </main>
  );
}
