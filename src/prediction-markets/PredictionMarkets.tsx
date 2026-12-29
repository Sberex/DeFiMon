import { useState, type ReactNode } from 'react';
import {
  assets,
  fields,
  day,
  method,
  nearestTouches,
  safeMarketUrl,
  zone,
  type Asset,
  type Field,
  type ForecastDate,
  type Quote,
  type Snapshot,
} from './shared';
import { Chart, dateLabel, price, range, utc } from './Chart';
import config from '../../config/config.json';
import { bestForTables, History, useHistory } from './History';
import { Signs } from './Signs';
import { useMarkets } from './useMarkets';
import './markets.css';

const names = { BTC: 'Bitcoin', ETH: 'Ethereum' };
const labels = { median: 'Median', range90: '90%', range95: '95%' };
const reasons: Record<string, string> = {
  NOT_LISTED: 'No matching listing',
  NO_SIGNAL: 'No valid market signal',
  INSUFFICIENT_STRIKES: 'Fewer than three usable strikes',
  QUOTE_GAP: 'Gap between eligible strikes',
  TAIL_UNBRACKETED: 'Quotes do not bracket this price',
  PLATEAU: 'Several strikes imply the same probability',
  THIN_BOOK: 'Insufficient depth',
  WIDE_SPREAD: 'Spread above 4¢',
  LOW_LIQUIDITY: 'Event liquidity below the minimum',
  WIDE_TAIL: 'Wide spread near an interval endpoint',
  LOW_VOLUME: 'Low or unreported volume',
  FEW_STRIKES: 'Few usable strikes',
  INFEASIBLE_BOOK: 'Quotes cannot form a consistent curve',
  INVALID_BOOK: 'Missing or crossed quote',
  NO_BOOK: 'No order book',
  STALE_BOOK: 'Quote too old or future-dated',
  NOT_TRADING: 'Orders closed',
  ALREADY_TOUCHED: 'Level already reached',
  INCOMPLETE_PATH: 'Incomplete price history',
  EXTREME_PROBABILITY: 'Outside model probability limits',
  BIN_CONFLICT: 'Price bins disagree with the threshold curve',
  INCOMPLETE_HISTORY: 'Incomplete volatility history',
  NO_SPOT: 'Spot price unavailable',
  STALE_SPOT: 'Spot price too old',
  UNTESTED_LEAD: 'Untested time to settlement',
  RULE_MISMATCH: 'Unverified settlement rule',
  SOURCE_DOWN: 'Source unavailable',
  REFRESH_FAILED: 'Refresh failed',
  BOOKS_INCOMPLETE: 'Some order books are unavailable',
  STALE_SNAPSHOT: 'Snapshot expired',
  LOADING: 'Loading',
};
const explain = (code: string) =>
  code
    .split('.')
    .map((k) => reasons[k] ?? k.toLowerCase().replaceAll('_', ' '))
    .join(' · ');
const notes = (codes: string[]) => [...new Set(codes.map(explain))].join(' · ');
const money = (v: number | null) =>
  v === null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const pct = (v: number | null) => (v === null ? '—' : (v * 100).toFixed(2) + '%');
const time = (d: string) => new Date(d).toISOString().slice(11, 19) + ' UTC';
const age = (d: string | null, now: number) =>
  d ? Math.max(0, Math.floor((now - Date.parse(d)) / 1000)) + 's' : '—';
function Source({ url, children }: { url: string | null; children: ReactNode }) {
  return safeMarketUrl(url) ? (
    <a href={url} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer">
      {children} <span aria-hidden="true">↗</span>
    </a>
  ) : null;
}
function Coin({ asset }: { asset: Asset }) {
  return (
    <svg className="pm-coin" aria-hidden="true" viewBox="0 0 32 32" width="25" height="25">
      <circle cx="16" cy="16" r="16" fill={asset === 'BTC' ? '#f7931a' : '#526bc9'} />
      {asset === 'BTC' ? (
        <g transform="rotate(14 16 16)" fill="none" stroke="white">
          <path d="M10 9h8c6 0 6 6.7 0 6.7h-5 6c6.5 0 6.5 7.3 0 7.3h-9M13 9v14" strokeWidth="2.9" />
          <path d="M14 6v3m4-3v3m-4 14v3m4-3v3" strokeWidth="1.7" />
        </g>
      ) : (
        <>
          <path d="M16 4 9 16l7 4 7-4zM9 17.5 16 28l7-10.5-7 4z" fill="#fff" />
          <path d="M16 4v16l7-4zM16 21.5V28l7-10.5z" fill="#bfceff" />
        </>
      )}
    </svg>
  );
}
function Status({ s }: { s: Snapshot }) {
  const loading = s.warnings.includes('LOADING');
  return (
    <span className={'pm-status ' + s.status}>
      {loading
        ? 'Loading'
        : s.status === 'ok'
          ? 'Updated'
          : s.status === 'partial'
            ? 'Partial data'
            : s.status === 'delayed'
              ? 'Delayed'
              : 'Unavailable'}
    </span>
  );
}
function Value({ r, k, model }: { r: ForecastDate; k: Field; model: boolean }) {
  const p = model ? r.forecast : r;
  const v = p[k];
  const missing = model
    ? r.forecast.reasons
    : r.reasons.filter(
        (x) => x.startsWith(k === 'median' ? 'median' : 'lo' + k.slice(-2)) || x.startsWith('hi' + k.slice(-2)),
      );
  return (
    <>
      <span>{typeof v === 'number' ? price(v) : range(v)}</span>
      {model && r.forecast.fallbackFields.includes(k) && <small>Model fallback</small>}
      {v === null && <small>{explain(missing[0] ?? r.reasons[0] ?? 'NOT_LISTED')}</small>}
    </>
  );
}
type PickDate = (a: Asset, date: string) => void;
function Weekly({ s, date, model, select }: { s: Snapshot; date: string; model: boolean; select: PickDate }) {
  const term = model ? 'prediction interval' : 'market-implied range';
  const label = (k: Field) => (k === 'median' ? 'Median' : labels[k] + ' ' + term);
  const asset = s.asset;
  return (
    <section className="pm-week" aria-label={names[asset] + ' seven-day prices'}>
      <div className="pm-row">
        <div className="pm-left">
          <Coin asset={asset} />
          <h3>{names[asset]}</h3>
          <span>{asset}/USDT</span>
        </div>
        <span className="pm-meta">
          Spot {money(s.spot)} · {s.status === 'unavailable' ? <Status s={s} /> : time(s.asOfUtc)}
        </span>
      </div>
      <table className="pm-prices">
        <caption className="sr-only">
          {names[asset]} · {model ? 'Model predictions' : 'Market consensus'} · {dateLabel(s.dates[0].date, true)}{' '}
          to {dateLabel(s.dates[6].date, true)} · USDT
        </caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            {fields.map((k) => (
              <th key={k} scope="col">
                {label(k)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {s.dates.map((r) => (
            <tr
              key={r.date}
              className={r.date === date ? 'pm-selected' : ''}
              onClick={() => select(asset, r.date)}
            >
              <th scope="row">
                <button
                  type="button"
                  aria-pressed={r.date === date}
                  aria-label={`Inspect ${asset} ${dateLabel(r.date, true)}, ${utc(r.settleUtc)}`}
                >
                  {dateLabel(r.date)}
                </button>
              </th>
              {fields.map((k) => (
                <td key={k} data-label={label(k)}>
                  <Value r={r} k={k} model={model} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {s.warnings.length > 0 && <p className="pm-note">{notes(s.warnings)}</p>}
    </section>
  );
}

function Books({ rows, now }: { rows: Quote[]; now: number }) {
  if (!rows.length) return <p>No matching order books.</p>;
  const depth = (n: number, p: number | null) => price(n) + (p === null ? '' : ' · $' + price(n * p));
  return (
    <div className="pm-scroll" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {[
              'Price level',
              'Bid / ask',
              'Midpoint',
              'Fitted',
              'Bid depth · shares / USDT',
              'Ask depth · shares / USDT',
              'Age at capture',
              'Screen',
            ].map((t) => (
              <th key={t}>{t}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((q, i) => (
            <tr key={q.conditionId + i}>
              <td>
                <Source url={q.url}>
                  {price(q.strike)}
                  {q.high !== undefined ? (q.high === null ? '+' : '–' + price(q.high)) : ''}
                </Source>
              </td>
              <td>
                {pct(q.bid)} / {pct(q.ask)}
              </td>
              <td>{pct(q.rawProbability)}</td>
              <td>{pct(q.fittedProbability)}</td>
              <td>{depth(q.depthBid, q.bid)}</td>
              <td>{depth(q.depthAsk, q.ask)}</td>
              <td>{age(q.bookUtc, now)}</td>
              <td>{notes(q.reasons) || 'Passed'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
const when = (r: ForecastDate, now: number) => {
  const days = Math.round((Date.parse(r.date) - Math.floor(now / day) * day) / day);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : 'on ' + dateLabel(r.date);
};
/** The forecast in one sentence. The chosen method first, the model where the market has no range. */
function Headline({ s, r, model, now }: { s: Snapshot; r: ForecastDate; model: boolean; now: number }) {
  const p = !model && r.range90 && r.median !== null ? r : r.forecast;
  if (!p.range90 || p.median === null) return null;
  return (
    <p className="pm-headline">
      {names[s.asset]} {when(r, now)}: most likely{' '}
      <b>
        {price(p.range90[0])} to {price(p.range90[1])}
      </b>
      , middle {price(p.median)}
    </p>
  );
}
function Evidence({ s, r }: { s: Snapshot; r: ForecastDate }) {
  const f = r.forecast;
  const used = [...new Set(f.inputs.filter((x) => x.used).map((x) => x.family))];
  const gaps = ['Above', 'Price range', 'Up/Down', 'Hit price'].filter((k) => !used.includes(k));
  return (
    <section className="pm-detail">
      <div className="pm-row">
        <h2>
          {s.asset} · {dateLabel(r.date, true)} · {utc(r.settleUtc)}
        </h2>
        <div className="pm-left">
          <Source url={r.aboveUrl}>Polymarket Above</Source>
          <Source url={r.binUrl}>Price range</Source>
        </div>
      </div>
      <div className="pm-compare">
        {[false, true].map((model) => (
          <div key={String(model)}>
            <h3>{model ? 'Experimental model' : 'Market consensus'}</h3>
            {fields.map((k) => (
              <div key={k}>
                <span>
                  {labels[k]}
                  {k !== 'median' ? ' range' : ''}
                </span>
                <strong>
                  <Value r={r} k={k} model={model} />
                </strong>
              </div>
            ))}
          </div>
        ))}
      </div>
      {r.median === null && f.median !== null && (
        <p className="pm-note">No direct median. Historical misses were more frequent in similar gaps.</p>
      )}
      {!!r.reasons.length && <p className="pm-note">{notes(r.reasons)}</p>}
      <dl className="pm-facts">
        <div>
          <dt>Median bracket</dt>
          <dd>{range(r.brackets.median?.strikes ?? null)}</dd>
        </div>
        <div>
          <dt>Bid / ask sensitivity</dt>
          <dd>{range(r.sensitivity)}</dd>
        </div>
        <div>
          <dt>Passing strikes</dt>
          <dd>
            {r.quotes.filter((q) => !q.reasons.length).length} of {r.quotes.length}
          </dd>
        </div>
        <div>
          <dt>24h volume</dt>
          <dd>{r.volume24h === null ? 'Unreported' : '$' + price(r.volume24h)}</dd>
        </div>
        <div>
          <dt>Event liquidity</dt>
          <dd>{r.liquidity === null ? 'Unreported' : '$' + price(r.liquidity)}</dd>
        </div>
        <div>
          <dt>Price-bin check</dt>
          <dd className="pm-capital">{r.binCheck.status}</dd>
        </div>
      </dl>
      <p>
        <b>Observation</b> · {s.asset}/USDT · {s.asOfUtc.slice(0, 10)} at {time(s.asOfUtc)}
        {s.spotAsOfUtc && ' · Binance spot at ' + time(s.spotAsOfUtc)}
      </p>
      <p>
        <b>Model inputs</b> · {used.join(', ') || 'None'}
        {gaps.length ? ' · Omitted ' + gaps.join(', ') : ''}
      </p>
      <p>
        <b>{f.methodVersion}</b> · {f.leadHours.toFixed(1)} hours remaining at capture ·{' '}
        {f.calibrationStatus === 'matched'
          ? 'Calibrated'
          : f.calibrationStatus === 'untested'
            ? 'Untested lead · Uncalibrated'
            : 'Uncalibrated'}{' '}
        · {f.calibrationCount} matching results
        {f.calibrationThroughUtc ? ' through ' + dateLabel(f.calibrationThroughUtc.slice(0, 10), true) : ''}
      </p>
      <details>
        <summary>Inspect quotes and settlement rules</summary>
        <p>
          Binance {s.asset}/USDT · one-minute candle closing at noon New York · strictly above each strike. Price
          ties go to the higher bin. Quotes are from Polymarket’s order book. Depth includes shares within one cent
          of the best price on each side.
        </p>
        {(['lo90', 'hi90', 'lo95', 'hi95'] as const).map(
          (k) =>
            r.brackets[k] && (
              <p key={k}>
                {k.slice(2)}% {k.startsWith('lo') ? 'lower' : 'upper'} endpoint bracket ·{' '}
                {range(r.brackets[k]!.strikes)}
              </p>
            ),
        )}
        <h3>Above thresholds</h3>
        <Books rows={r.quotes} now={Date.parse(s.asOfUtc)} />
        <h3>Price bins</h3>
        <Books rows={r.bins} now={Date.parse(s.asOfUtc)} />
        {r.binCheck.cuts.length > 0 && (
          <p>
            Probability below each cut ·{' '}
            {r.binCheck.cuts.map((c) => price(c.strike) + ' (' + c.bounds.map(pct).join('–') + ')').join(', ')}
          </p>
        )}
        {f.inputs
          .filter((i) => i.family === 'Up/Down')
          .map((i) => (
            <p key={i.tokenId}>
              <Source url={i.url}>Daily direction</Source> · {i.source} ·{' '}
              {i.used ? 'Used' : notes(i.reasons) || 'Omitted'}
            </p>
          ))}
      </details>
    </section>
  );
}

function Reliability({ s, r }: { s: Snapshot; r: ForecastDate }) {
  const [view, setView] = useState(method);
  const [benchmark, setBenchmark] = useState('spot');
  const matched = r.reliability.length > 0;
  const study = matched ? r.reliability : (r.scheduledReliability ?? []);
  const stats = study.filter((x) => x.methodVersion === view && x.benchmark === benchmark);
  // Shown only with the optional weekly study. Everyday accuracy is in "Past forecasts and accuracy".
  if (!stats.length) return null;
  return (
    <section className="pm-detail">
      <div className="pm-row">
        <h2>Forecast reliability</h2>
        <span className="pm-meta">
          {s.asset} · {dateLabel(r.date, true)} · {r.forecast.leadHours.toFixed(1)}h lead
        </span>
      </div>
      {!matched && (
        <p className="pm-note">
          Separate 03:00 UTC study · {stats[0].leadHours}h to settlement. The current forecast has a different lead
          time.
        </p>
      )}
      <div className="pm-left">
        <label>
          Method{' '}
          <select value={view} onChange={(e) => setView(e.target.value)}>
            <option value={method}>Model</option>
            <option value="direct">Market</option>
          </select>
        </label>
        <label>
          Compare with{' '}
          <select value={benchmark} onChange={(e) => setBenchmark(e.target.value)}>
            <option value="spot">Spot</option>
            <option value="refreshed">Refreshed market</option>
          </select>
        </label>
      </div>
      <p>
        Prospective checks · {stats[0].firstDate} to {stats[0].lastDate} · Median loss uses mean absolute error.
        Range loss penalises both width and misses. Loss and width use percentages of spot. Gains use matched
        observations.
      </p>
      <div className="pm-scroll">
        <table>
          <thead>
            <tr>
              {[
                'Measure',
                'Issued / eligible',
                'Missing',
                'Unresolved',
                'Settled',
                'Within',
                'Below / above',
                'Width',
                'Loss',
                'Matched',
                'Gain',
                '95% loss difference',
              ].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stats.map((x) => (
              <tr key={x.metric + String(x.fallback)}>
                <td>
                  {x.metric === 'joint' ? 'Joint' : labels[x.metric]}
                  {x.fallback ? ' · fallback' : ''}
                </td>
                <td>
                  {x.issued}/{x.eligible}
                </td>
                <td>{x.eligible - x.issued}</td>
                <td>{x.unresolved}</td>
                <td>{x.settled}</td>
                <td>{!x.settled || !x.metric.startsWith('range') ? '—' : x.hits + '/' + x.settled}</td>
                <td>
                  {!x.settled || !x.metric.startsWith('range') ? '—' : x.missesBelow + ' / ' + x.missesAbove}
                </td>
                <td>{x.meanWidth?.toFixed(2) ?? '—'}</td>
                <td>{x.meanLoss?.toFixed(3) ?? '—'}</td>
                <td>{x.matched}</td>
                <td>{x.gain === null ? '—' : x.gain.toFixed(2) + '%'}</td>
                <td>{x.deltaCI95?.map((n) => n.toFixed(3)).join(' to ') ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
function Touches({ s }: { s: Snapshot }) {
  const ordered = [...s.touches].sort(
    (a, b) => a.endUtc.localeCompare(b.endUtc) || a.startUtc.localeCompare(b.startUtc) || a.level - b.level,
  );
  const accepted = ordered.filter((t) => t.status === 'eligible');
  const excluded = ordered.filter((t) => t.status !== 'eligible');
  const render = (items: Snapshot['touches']) => (
    <div className="pm-scroll" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {[
              'Barrier',
              'Observation window · UTC',
              'YES bid / ask',
              'Implied odds',
              'Depth · shares',
              'Checks',
            ].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((t, i) => (
            <tr key={t.quote.conditionId + i}>
              <td>
                <Source url={t.url}>
                  {t.direction === 'up' ? 'High ≥ ' : 'Low ≤ '}
                  {price(t.level)}
                </Source>
              </td>
              <td>
                {t.startUtc.slice(0, 16).replace('T', ' ')} – {t.endUtc.slice(0, 16).replace('T', ' ')}
              </td>
              <td>
                {pct(t.quote.bid)} / {pct(t.quote.ask)}
              </td>
              <td>{t.status === 'eligible' ? pct(t.quote.rawProbability) : '—'}</td>
              <td>{price(Math.min(t.quote.depthAsk, t.quote.depthBid))}</td>
              <td>{notes(t.quote.reasons) || 'Passed'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const near = nearestTouches(s.touches, s.spot, config.priceTouches.levelsEachSide);
  // The last moment of the window, as a New York date: a window that ends at midnight belongs to the day before.
  const until = (t: Snapshot['touches'][number]) =>
    new Date(Date.parse(t.endUtc) - 1).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: zone,
    });
  const above = near.filter((t) => t.direction === 'up').length;
  const nowRow = (
    <tr key="now" className="pm-selected">
      <th scope="row">Price now</th>
      <td>{money(s.spot)}</td>
      <td />
      <td />
    </tr>
  );
  return (
    <section className="pm-card" aria-label="Levels the price may reach">
      <h2>Levels {s.asset} may reach</h2>
      <p>
        The chance that the price touches a level at any moment before the date, even for one minute. It says
        nothing about where the price ends. From Polymarket odds.
      </p>
      {near.length ? (
        <table className="pm-near">
          <thead>
            <tr>
              {['Level', 'From now', 'Through', 'Chance'].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {near.slice(0, above).map(row)}
            {nowRow}
            {near.slice(above).map(row)}
          </tbody>
        </table>
      ) : (
        <p>No reliable odds near the current price right now.</p>
      )}
      <details>
        <summary>All levels ({accepted.length})</summary>
        <p>
          A contract resolves when a Binance one-minute high or low reaches its level in the window. Several levels
          can win. Only untouched weekly levels can affect the model.
        </p>
        {accepted.length ? render(accepted) : <p>No qualifying levels.</p>}
        {excluded.length > 0 && (
          <details>
            <summary>Excluded contracts ({excluded.length})</summary>
            {render(excluded)}
          </details>
        )}
      </details>
    </section>
  );
  function row(t: Snapshot['touches'][number]) {
    const change = (100 * (t.level - s.spot!)) / s.spot!;
    return (
      <tr key={t.quote.conditionId}>
        <th scope="row">
          <Source url={t.url}>{price(t.level)}</Source>
        </th>
        <td>{(change > 0 ? '+' : '−') + Math.abs(change).toFixed(1) + '%'}</td>
        <td>{until(t)}</td>
        <td>{Math.round(t.quote.rawProbability! * 100)}%</td>
      </tr>
    );
  }
}
export default function PredictionMarkets() {
  const { snapshots, asset, select, date, notice, now, pending, refresh } = useMarkets();
  const history = useHistory();
  const best = bestForTables(history);
  const [chosen, setModel] = useState<boolean>();
  const model = chosen ?? best?.method !== 'market';
  const s = snapshots[asset],
    selected = s.dates.find((d) => d.date === date) ?? s.dates[0];
  const loading = s.warnings.includes('LOADING');
  return (
    <div className="pm">
      <div className="pm-row pm-top">
        <div className="pm-segment" role="group" aria-label="Chart asset">
          {assets.map((a) => (
            <button key={a} aria-pressed={asset === a} onClick={() => select(a, date)}>
              <Coin asset={a} />
              {names[a]} <span>{a}</span>
            </button>
          ))}
        </div>
        <button type="button" className="pm-refresh" disabled={pending} onClick={refresh}>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="17"
            height="17"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <path d="M20 11a8 8 0 1 0-2 6M20 5v6h-6" />
          </svg>
          {pending ? 'Updating…' : 'Refresh'}
        </button>
      </div>
      <section className="pm-card pm-chart" aria-label="Price at noon">
        <div className="pm-row">
          <div>
            <span className="pm-meta">
              Binance · {asset}/USDT spot {s.spot !== null && '· ' + age(s.spotAsOfUtc, now) + ' ago'}
            </span>
            <div className="pm-left">
              <strong className="pm-spot">{money(s.spot)}</strong>
              <Status s={s} />
            </div>
          </div>
          <div className="pm-info">
            <b>
              {dateLabel(s.dates[0].date, true)} – {dateLabel(s.dates[6].date, true)}
            </b>
            <p>Noon New York · {s.dates.filter((r) => r.median !== null).length}/7 market medians</p>
            {!loading && s.status !== 'unavailable' && <p>Updated {time(s.asOfUtc)}</p>}
          </div>
        </div>
        {s.status === 'unavailable' && !loading && (
          <p className="pm-note" role="status">
            Market quotes are unavailable. The page will try again automatically.
          </p>
        )}
        {s.warnings.includes('REFRESH_FAILED') && s.status !== 'unavailable' && (
          <p className="pm-note">The latest check failed. Showing the last available snapshot.</p>
        )}
        <Headline s={s} r={selected} model={model} now={now} />
        {selected === s.dates[0] && <Headline s={s} r={s.dates[1]} model={model} now={now} />}
        {selected.forecast.median !== null && (
          <p>The price at noon in New York is meant to fall inside such a range about 9 times out of 10.</p>
        )}
        {best && !best.beatsNoChange && (
          <p className="pm-note">
            So far these forecasts miss as much as assuming that the price stays the same. Use the ranges, not the
            middle price.
          </p>
        )}
        <Chart snapshot={s} date={selected.date} choose={(d) => select(asset, d)} />
        <span className="sr-only" role="status">
          {notice} {asset} selected for {dateLabel(selected.date, true)} at {utc(selected.settleUtc)}
        </span>
      </section>
      <Signs />
      <section className="pm-card">
        <div className="pm-row">
          <h2>Seven-day price predictions</h2>
          <div className="pm-segment" role="group" aria-label="Table estimate">
            <button aria-pressed={model} onClick={() => setModel(true)}>
              Model predictions
            </button>
            <button aria-pressed={!model} onClick={() => setModel(false)}>
              Market consensus
            </button>
          </div>
        </div>
        <p>
          {model
            ? 'Experimental estimates use spot, historical volatility and market odds. Model fallback means the market lacks a direct estimate.'
            : 'Market ranges use qualified threshold quotes. A gap means the market could not support that estimate.'}
        </p>
        {best && chosen === undefined && (
          <p>{model ? 'The model is' : 'Market consensus is'} shown first because it missed less so far.</p>
        )}
        <p>USDT per coin at noon New York. Select a date to see it at the top and in the details.</p>
        {assets.map((a) => (
          <Weekly key={a} s={snapshots[a]} date={date} model={model} select={select} />
        ))}
      </section>
      <History asset={asset} loaded={history[asset]} />
      <Touches s={s} />
      <details className="pm-card pm-technical">
        <summary>Details: order books, model inputs and rules</summary>
        <Evidence s={s} r={selected} />
        <Reliability s={s} r={selected} />
      </details>
    </div>
  );
}
