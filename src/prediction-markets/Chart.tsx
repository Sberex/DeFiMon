import { useEffect, useRef, useState } from 'react';
import type { ForecastDate, Prices, Snapshot } from './shared';

export const price = (v: number | null) =>
  v === null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 0 });
export const range = (v: number[] | null) => (v ? v.map(price).join('–') : '—');
export const dateLabel = (d: string, year = false) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: year ? 'numeric' : undefined,
    timeZone: 'UTC',
  });
export const utc = (d: string) => new Date(d).toISOString().slice(11, 16) + ' UTC';

type Point = { i: number; value: Prices };
function segments(rows: Point[], key: keyof Prices) {
  const groups: Point[][] = [];
  for (const r of rows)
    if (r.value[key] !== null) {
      const prior = groups.at(-1);
      if (prior && prior.at(-1)!.i === r.i - 1) prior.push(r);
      else groups.push([r]);
    }
  return groups;
}
export function Chart({
  snapshot: s,
  date,
  choose,
}: {
  snapshot: Snapshot;
  date: string;
  choose: (d: string) => void;
}) {
  const [overlay, setOverlay] = useState(false);
  const [inner, setInner] = useState(true);
  const [outer, setOuter] = useState(true);
  const [hover, setHover] = useState<string>();
  const [width, setWidth] = useState(900);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => {
      if (e.contentRect.width > 0) setWidth(Math.round(e.contentRect.width));
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  const rows = s.dates,
    narrow = width < 540,
    h = narrow ? 226 : 264;
  const prices = rows
    .flatMap((r) => [r, r.forecast].flatMap((p) => [p.median, ...(p.range90 ?? []), ...(p.range95 ?? [])]))
    .filter((x): x is number => x !== null);
  const min = prices.length ? Math.min(...prices) : 0,
    max = prices.length ? Math.max(...prices) : 1;
  const tickBase = Math.max((max - min) / 4, Math.max(max, 1) * 0.001);
  const magnitude = Math.pow(10, Math.floor(Math.log10(tickBase)));
  const tick = (Math.ceil((tickBase / magnitude) * 2) * magnitude) / 2;
  const bottom = Math.max(0, Math.floor(min / tick) * tick);
  const n = Math.max(1, Math.ceil((max - bottom) / tick));
  const pad = s.asset === 'BTC' ? 54 : 44,
    step = (width - pad - 24) / 6;
  const x = (i: number) => pad + step * i;
  const y = (p: number) => h - 37 - ((p - bottom) / (tick * n)) * (h - 57);
  const selected = rows.findIndex((r) => r.date === date);
  const active = rows.findIndex((r) => r.date === hover);
  const day = rows[active < 0 ? selected : active] ?? rows[0];
  const draw = (model: boolean) => {
    const points = rows.map((r, i) => ({ i, value: model ? r.forecast : r }));
    const color = model ? '#b45c13' : 'var(--dm-primary)';
    return (
      <g aria-hidden="true">
        {(['range95', 'range90'] as const).map(
          (k) =>
            (k === 'range90' ? inner : outer) &&
            segments(points, k).map((g) => {
              const line = (side: 0 | 1) => g.map(({ i, value }) => [x(i), y(value[k]![side])]);
              const coords = line(0).concat(line(1).reverse());
              return (
                <polygon
                  key={k + g[0].i}
                  points={coords.join(' ')}
                  fill={model ? 'none' : color}
                  fillOpacity={k === 'range90' ? 0.15 : 0.075}
                  stroke={color}
                  strokeOpacity={model ? 0.85 : 0.62}
                  strokeWidth={g.length === 1 ? (k === 'range90' ? 5 : 2) : 1.25}
                  strokeDasharray={k === 'range95' ? '5 4' : undefined}
                />
              );
            }),
        )}
        {segments(points, 'median').map((g) => (
          <polyline
            key={g[0].i}
            fill="none"
            stroke={color}
            strokeWidth="2.4"
            strokeDasharray={model ? '6 4' : undefined}
            points={g.map(({ i, value }) => [x(i), y(value.median!)]).join(' ')}
          />
        ))}
        {points.map(
          ({ i, value }) =>
            value.median !== null && (
              <circle
                key={i}
                cx={x(i)}
                cy={y(value.median)}
                r={i === selected ? 5 : 3.7}
                fill={color}
                stroke="var(--dm-surface)"
                strokeWidth="1.5"
              />
            ),
        )}
      </g>
    );
  };
  const isEmpty = !rows.some((r) => r.median !== null || (overlay && r.forecast.median !== null));
  function info(r: ForecastDate) {
    return (
      dateLabel(r.date, true) +
      ', ' +
      utc(r.settleUtc) +
      ', market median ' +
      (r.median ? price(r.median) : 'unavailable')
    );
  }
  return (
    <>
      <div className="pm-row pm-key">
        <strong>
          <i />
          Market consensus
        </strong>
        <div className="pm-toggles">
          <label>
            <input type="checkbox" checked={inner} onChange={(e) => setInner(e.target.checked)} />
            90% band
          </label>
          <label>
            <input type="checkbox" checked={outer} onChange={(e) => setOuter(e.target.checked)} />
            95% band
          </label>
          <label className="pm-overlay">
            <input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} />
            Model overlay
          </label>
        </div>
      </div>
      <div ref={root} className="pm-plot">
        <svg
          role="group"
          aria-label={s.asset + ' market medians and ranges in USDT'}
          viewBox={`0 0 ${width} ${h}`}
          onMouseLeave={() => setHover(undefined)}
        >
          {!isEmpty &&
            Array.from({ length: n + 1 }, (_, i) => {
              const v = bottom + i * tick;
              return (
                <g key={i}>
                  <path d={`M${pad} ${y(v)}H${width - 24}`} stroke="var(--dm-border)" strokeDasharray="3 4" />
                  <text x={pad - 10} y={y(v) + 4} textAnchor="end">
                    {price(v)}
                  </text>
                </g>
              );
            })}
          {!isEmpty && (
            <line
              x1={x(selected)}
              x2={x(selected)}
              y1={10}
              y2={h - 30}
              stroke="var(--dm-primary)"
              opacity=".6"
              strokeDasharray="4 3"
            />
          )}
          {draw(false)}
          {overlay && draw(true)}
          {rows.map((r, i) => (
            <g
              key={r.date}
              role="button"
              aria-label={info(r)}
              aria-pressed={i === selected}
              tabIndex={0}
              onMouseEnter={() => setHover(r.date)}
              onFocus={() => setHover(r.date)}
              onBlur={() => setHover(undefined)}
              onClick={() => choose(r.date)}
              onKeyDown={(e) => {
                const move = ({ ArrowRight: 1, ArrowLeft: -1, Enter: 0, ' ': 0 } as Record<string, number>)[e.key];
                if (typeof move !== 'number') return;
                e.preventDefault();
                const j = Math.max(0, Math.min(6, i + move));
                choose(rows[j].date);
                root.current?.querySelectorAll<SVGGElement>('g[role=button]')[j]?.focus();
              }}
            >
              <rect
                x={Math.max(1, x(i) - step / 2)}
                y="6"
                width={Math.min(width - 1, x(i) + step / 2) - Math.max(1, x(i) - step / 2)}
                height={h - 8}
                fill="transparent"
              />
              <text className={i === selected ? 'pm-highlight' : ''} x={x(i)} y={h - 10} textAnchor="middle">
                {step < 47 ? Number(r.date.slice(-2)) : dateLabel(r.date)}
              </text>
            </g>
          ))}
        </svg>
        {isEmpty && (
          <p className="pm-plot-empty">
            {s.warnings.includes('LOADING')
              ? 'Reading market quotes…'
              : 'No qualifying market curve for these dates.'}
          </p>
        )}
      </div>
      <div className="pm-readout">
        <strong>{dateLabel(day.date, true)}</strong>
        <span>
          Median <b>{price(day.median)}</b>
        </span>
        {inner && (
          <span>
            90% <b>{range(day.range90)}</b>
          </span>
        )}
        {outer && (
          <span>
            95% <b>{range(day.range95)}</b>
          </span>
        )}
        {overlay && (
          <span className="pm-overlay">
            Model <b>{price(day.forecast.median)}</b>
          </span>
        )}
      </div>
    </>
  );
}
