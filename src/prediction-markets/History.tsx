import { useEffect, useRef, useState } from 'react';
import config from '../../config/config.json';
import { apiUrl } from '../api';
import {
  assets,
  bestMethod,
  historyMethods,
  ordered,
  type Accuracy,
  type Asset,
  type ForecastHistory,
  type HistoryMethod,
  type HistoryRow,
  type Prices,
} from './shared';
import { dateLabel, price, range } from './Chart';

const { minimumResults } = config.predictionHistory;
const methodName: Record<HistoryMethod, string> = {
  model: 'Model',
  market: 'Market consensus',
  spot: 'No change (price at the forecast)',
  bins: 'Price-range markets',
  adaptive: 'Adaptive mix (test)',
  widened: 'Model with wider ranges (test)',
};
const ahead = (days: number) => (days === 0 ? 'Same day' : days === 1 ? '1 day ahead' : days + ' days ahead');
const percent = (v: number | null) => (v === null ? '—' : v.toFixed(2) + '%');
const share = (hits: number, of: number) => (of ? `${hits} of ${of} (${Math.round((100 * hits) / of)}%)` : '—');
const exact = (v: number | null) =>
  v === null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function isHistory(h: ForecastHistory, asset: Asset) {
  const number = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0);
  return (
    !!h &&
    h.schemaVersion === '1' &&
    h.asset === asset &&
    ['ok', 'empty'].includes(h.status) &&
    Array.isArray(h.accuracy) &&
    Array.isArray(h.rows) &&
    h.rows.every(
      (r) =>
        Number.isFinite(Date.parse(r.date)) &&
        Number.isFinite(Date.parse(r.madeUtc)) &&
        number(r.close) &&
        number(r.spot) &&
        !!r.prices &&
        Object.values(r.prices).every(ordered),
    )
  );
}
export type LoadedHistory = ForecastHistory | 'failed' | undefined;
/** Both coins. It changes twice a day, so it is read once and again only when the page is opened again. */
export function useHistory(): Partial<Record<Asset, LoadedHistory>> {
  const [loaded, setLoaded] = useState<Partial<Record<Asset, LoadedHistory>>>({});
  useEffect(() => {
    const controller = new AbortController();
    const keep = (asset: Asset, value: LoadedHistory) => setLoaded((old) => ({ ...old, [asset]: value }));
    for (const asset of assets)
      fetch(apiUrl('/api/prediction-markets/history?asset=' + asset), {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })
        .then(async (response) => {
          const data: ForecastHistory = response.ok ? await response.json() : null;
          if (!isHistory(data, asset)) throw Error('Invalid history');
          keep(asset, data);
        })
        .catch(() => {
          if (!controller.signal.aborted) keep(asset, 'failed');
        });
    return () => controller.abort();
  }, []);
  return loaded;
}
/** Model or market for the seven-day tables, once both coins have enough results for every date. */
export function bestForTables(loaded: Partial<Record<Asset, LoadedHistory>>) {
  const groups = assets.flatMap((asset) => {
    const h = loaded[asset];
    return [0, 1, 2, 3, 4, 5, 6].map((days) =>
      h && h !== 'failed' ? h.accuracy.filter((a) => a.days === days) : [],
    );
  });
  return bestMethod(groups, ['model', 'market'], minimumResults);
}

type Point = { x: number; p: Prices };
/** Neighbouring days only: a day without a forecast stays a gap. */
function runs(points: (Point | null)[]) {
  const out: Point[][] = [];
  points.forEach((p, i) => {
    if (!p) return;
    if (i && points[i - 1]) out.at(-1)!.push(p);
    else out.push([p]);
  });
  return out;
}
function HistoryChart({ rows, method, asset }: { rows: HistoryRow[]; method: HistoryMethod; asset: Asset }) {
  const [width, setWidth] = useState(900);
  const [active, setActive] = useState<number>();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => {
      if (e.contentRect.width > 0) setWidth(Math.round(e.contentRect.width));
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  const values = rows
    .flatMap((r) => {
      const p = r.prices[method];
      return [r.close, p?.median, ...(p?.range90 ?? []), ...(p?.range95 ?? [])];
    })
    .filter((v): v is number => typeof v === 'number');
  const h = width < 540 ? 226 : 264,
    pad = asset === 'BTC' ? 54 : 44;
  const min = Math.min(...values),
    max = Math.max(...values);
  const base = Math.max((max - min) / 4, max * 0.001),
    magnitude = Math.pow(10, Math.floor(Math.log10(base)));
  const tick = (Math.ceil((base / magnitude) * 2) * magnitude) / 2;
  const bottom = Math.floor(min / tick) * tick,
    n = Math.max(1, Math.ceil((max - bottom) / tick));
  // Dates keep their real distance, also when the server did not run for some days.
  const time = (r: HistoryRow) => Date.parse(r.date) / 86400000;
  const first = time(rows[0]),
    span = Math.max(1, time(rows.at(-1)!) - first);
  const x = (r: HistoryRow) =>
    rows.length === 1 ? (width + pad) / 2 : pad + 8 + ((time(r) - first) / span) * (width - pad - 32);
  const y = (v: number) => h - 37 - ((v - bottom) / (tick * n)) * (h - 57);
  const points = rows.flatMap((r, i): (Point | null)[] => {
    const p = r.prices[method],
      gap = i > 0 && time(r) - time(rows[i - 1]) > 1;
    return [...(gap ? [null] : []), p ? { x: x(r), p } : null];
  });
  const shown = rows[Math.min(active ?? rows.length - 1, rows.length - 1)];
  const forecast = shown.prices[method];
  const every = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor((width - pad) / 70))));
  const dots = rows.length * 14 < width;
  const nearest = (clientX: number) => {
    const at = clientX - root.current!.getBoundingClientRect().left;
    setActive(rows.reduce((best, r, i) => (Math.abs(x(r) - at) < Math.abs(x(rows[best]) - at) ? i : best), 0));
  };
  return (
    <>
      <div className="pm-row pm-key">
        <div className="pm-toggles">
          <span>
            <i className="pm-key-real" /> Real price at noon New York
          </span>
          <span>
            <i /> Forecast median
          </span>
          <span>
            <i className="pm-key-band" /> 90% range, 95% dashed
          </span>
        </div>
      </div>
      <div ref={root} className="pm-plot">
        <svg
          role="img"
          tabIndex={0}
          aria-label={`${asset} forecasts against the real price in USDT. Use the arrow keys to read each date. The same numbers are in the table below.`}
          viewBox={`0 0 ${width} ${h}`}
          onPointerMove={(e) => nearest(e.clientX)}
          onPointerDown={(e) => nearest(e.clientX)}
          onPointerLeave={() => setActive(undefined)}
          onBlur={() => setActive(undefined)}
          onKeyDown={(e) => {
            const move = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
            if (!move) return;
            e.preventDefault();
            setActive(Math.max(0, Math.min(rows.length - 1, (active ?? rows.length - 1) + move)));
          }}
        >
          {Array.from({ length: n + 1 }, (_, i) => bottom + i * tick).map((v) => (
            <g key={v}>
              <path d={`M${pad} ${y(v)}H${width - 24}`} stroke="var(--dm-border)" strokeDasharray="3 4" />
              <text x={pad - 10} y={y(v) + 4} textAnchor="end">
                {price(v)}
              </text>
            </g>
          ))}
          {(['range95', 'range90'] as const).map((k) =>
            runs(points.map((p) => (p?.p[k] ? p : null))).map((g) => {
              const side = (i: 0 | 1) => g.map((p) => `${p.x},${y(p.p[k]![i])}`);
              return (
                <polygon
                  key={k + g[0].x}
                  points={[...side(0), ...side(1).reverse()].join(' ')}
                  fill="var(--dm-primary)"
                  fillOpacity={k === 'range90' ? 0.15 : 0.06}
                  stroke="var(--dm-primary)"
                  strokeOpacity=".55"
                  strokeWidth={g.length === 1 ? (k === 'range90' ? 6 : 2) : 1}
                  strokeDasharray={k === 'range95' ? '5 4' : undefined}
                />
              );
            }),
          )}
          {runs(points).map((g) => (
            <polyline
              key={g[0].x}
              fill="none"
              stroke="var(--dm-primary)"
              strokeWidth="2"
              points={g.map((p) => `${p.x},${y(p.p.median!)}`).join(' ')}
            />
          ))}
          {dots &&
            points.map(
              (p) => p && <circle key={p.x} cx={p.x} cy={y(p.p.median!)} r="3" fill="var(--dm-primary)" />,
            )}
          <polyline
            fill="none"
            stroke="var(--dm-text)"
            strokeWidth="2"
            points={rows
              .filter((r) => r.close)
              .map((r) => `${x(r)},${y(r.close!)}`)
              .join(' ')}
          />
          {rows.map(
            (r) =>
              r.close && (
                <circle
                  key={r.date}
                  cx={x(r)}
                  cy={y(r.close)}
                  r={dots ? 4.5 : 3}
                  fill="var(--dm-text)"
                  stroke="var(--dm-surface)"
                  strokeWidth="1.5"
                />
              ),
          )}
          <line x1={x(shown)} x2={x(shown)} y1="10" y2={h - 30} stroke="var(--dm-muted)" strokeDasharray="4 3" />
          {rows.map(
            (r, i) =>
              (rows.length - 1 - i) % every === 0 && (
                <text key={r.date} x={x(r)} y={h - 10} textAnchor="middle">
                  {dateLabel(r.date)}
                </text>
              ),
          )}
        </svg>
      </div>
      <div className="pm-readout">
        <strong>{dateLabel(shown.date, true)}</strong>
        <span>
          Real price <b>{shown.close === null ? 'Waiting' : exact(shown.close)}</b>
        </span>
        <span>
          Median <b>{price(forecast?.median ?? null)}</b>
        </span>
        <span>
          90% <b>{range(forecast?.range90 ?? null)}</b>
        </span>
        <span>
          95% <b>{range(forecast?.range95 ?? null)}</b>
        </span>
      </div>
    </>
  );
}
function outcome(r: HistoryRow, p: Prices | undefined) {
  if (!p) return r.missed ? 'Not saved' : 'No forecast';
  if (r.close === null) return 'Waiting';
  const inside = (pair: Prices['range90']) => pair && r.close! >= pair[0] && r.close! <= pair[1];
  if (inside(p.range90)) return 'Inside 90%';
  if (inside(p.range95)) return 'Inside 95%';
  if (p.range95) return r.close < p.range95[0] ? 'Below the range' : 'Above the range';
  if (p.range90) return r.close < p.range90[0] ? 'Below 90%' : 'Above 90%';
  return 'No range';
}
function Compare({ rows }: { rows: Accuracy[] }) {
  return (
    <div className="pm-scroll" tabIndex={0} role="region" aria-label="Accuracy of every method">
      <table>
        <caption className="sr-only">Accuracy of every method</caption>
        <thead>
          <tr>
            {[
              'Method',
              'Results',
              'Average miss',
              '“No change” miss',
              'Inside 90%',
              'Inside 95%',
              '90% range width',
            ].map((k) => (
              <th key={k} scope="col">
                {k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.method}>
              <th scope="row">{methodName[a.method]}</th>
              <td>{a.settled}</td>
              <td>{percent(a.miss)}</td>
              <td>{percent(a.spotMiss)}</td>
              <td>{share(a.in90, a.of90)}</td>
              <td>{share(a.in95, a.of95)}</td>
              <td>{percent(a.width90)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Results({ h }: { h: ForecastHistory }) {
  const [days, setDays] = useState(1);
  const [chosen, setMethod] = useState<HistoryMethod>();
  const rows = h.rows.filter((r) => r.days === days);
  const accuracy = h.accuracy.filter((a) => a.days === days);
  // "No change" is the yardstick, so it is never picked.
  const best = bestMethod(
    [accuracy],
    historyMethods.filter((m) => m !== 'spot'),
    minimumResults,
  );
  const method = chosen ?? best?.method ?? 'model';
  const own = accuracy.find((a) => a.method === method);
  const drawn = rows.some((r) => r.close !== null || r.prices[method]);
  return (
    <>
      <div className="pm-left pm-filters">
        <label>
          Forecast made{' '}
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[0, 1, 2, 3, 4, 5, 6].map((d) => (
              <option key={d} value={d}>
                {ahead(d)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Method{' '}
          <select value={method} onChange={(e) => setMethod(e.target.value as HistoryMethod)}>
            {historyMethods.map((m) => (
              <option key={m} value={m}>
                {methodName[m]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <dl className="pm-facts pm-accuracy">
        <div>
          <dt>Average miss</dt>
          <dd>{percent(own?.miss ?? null)}</dd>
          <small>
            {typeof own?.spotMiss === 'number'
              ? `${percent(own.spotMiss)} if you assume no change`
              : 'Median against the real price'}
          </small>
        </div>
        <div>
          <dt>Inside the 90% range</dt>
          <dd>{own ? share(own.in90, own.of90) : '—'}</dd>
          <small>Good forecasts: about 90%</small>
        </div>
        <div>
          <dt>Inside the 95% range</dt>
          <dd>{own ? share(own.in95, own.of95) : '—'}</dd>
          <small>Good forecasts: about 95%</small>
        </div>
      </dl>
      {(own?.settled ?? 0) < minimumResults && (
        <p className="pm-note">
          {own ? `Only ${own.settled} ${own.settled === 1 ? 'result' : 'results'} so far.` : 'No results yet.'} It
          is too early to judge this method. {minimumResults} results are a fair start.
        </p>
      )}
      {best && (
        <p className={best.beatsNoChange ? undefined : 'pm-note'}>
          {best.beatsNoChange
            ? `${methodName[best.method]} misses least ${ahead(days).toLowerCase()} so far.`
            : 'No method beats “the price stays the same” for this choice so far. Treat the median as the current price.'}
        </p>
      )}
      {drawn ? (
        <HistoryChart rows={rows} method={method} asset={h.asset} />
      ) : (
        <p>No saved forecast for this choice yet.</p>
      )}
      {rows.length > 0 && (
        <div className="pm-scroll" tabIndex={0} role="region" aria-label="Saved forecasts">
          <table>
            <caption className="sr-only">
              {h.asset} · {methodName[method]} · {ahead(days)} · USDT
            </caption>
            <thead>
              <tr>
                {[
                  'Date',
                  'Price at forecast',
                  'Median',
                  '90% range',
                  '95% range',
                  'Real price',
                  'Miss',
                  'Result',
                ].map((k) => (
                  <th key={k} scope="col">
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => {
                const p = r.prices[method];
                return (
                  <tr key={r.date}>
                    <th scope="row">{dateLabel(r.date, true)}</th>
                    <td>{exact(r.spot)}</td>
                    <td>{price(p?.median ?? null)}</td>
                    <td>{range(p?.range90 ?? null)}</td>
                    <td>{range(p?.range95 ?? null)}</td>
                    <td>{exact(r.close)}</td>
                    <td>{p && r.close ? percent((100 * Math.abs(p.median! - r.close)) / r.close) : '—'}</td>
                    <td>{outcome(r, p)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {accuracy.length > 0 && (
        <details>
          <summary>Compare all methods</summary>
          <Compare rows={accuracy} />
          <p>
            “No change” assumes that the price stays where it was at the forecast. A method is useful only when its
            miss is smaller. A narrow range that still holds the price is better than a wide one.
          </p>
        </details>
      )}
    </>
  );
}
export function History({ asset, loaded: h }: { asset: Asset; loaded: LoadedHistory }) {
  return (
    <section className="pm-card" aria-label="Past forecasts and accuracy">
      <div className="pm-row">
        <h2>Past forecasts and accuracy · {asset}</h2>
        {h && h !== 'failed' && h.firstDay && (
          <span className="pm-meta">Saved since {dateLabel(h.firstDay, true)}</span>
        )}
      </div>
      <p>
        Every forecast is saved once a day at 03:00 UTC and is never changed. After noon in New York it is compared
        with the real Binance price.
      </p>
      {!h ? (
        <p role="status">Loading saved forecasts…</p>
      ) : h === 'failed' ? (
        <p className="pm-note" role="status">
          Saved forecasts are unavailable right now. The forecasts above are not affected.
        </p>
      ) : h.status === 'empty' ? (
        <p className="pm-note" role="status">
          No forecasts are saved yet. The first ones appear after 03:00 UTC, and the first real price after noon in
          New York on the same day.
        </p>
      ) : (
        <Results key={asset} h={h} />
      )}
      <details>
        <summary>How to read this</summary>
        <p>
          The median splits the estimated odds in half. A 90% range should hold the real price on about 9 of 10
          days. Prices may move outside a range before noon and return: only the price at noon in New York counts.
        </p>
        <p>
          Before saving began, a historical replay of Bitcoin and Ethereum found 722 of 827 closes (87.3%) inside
          the model’s 90% range when both market ranges were available, and 36 of 49 when the market had no median.
        </p>
      </details>
    </section>
  );
}
