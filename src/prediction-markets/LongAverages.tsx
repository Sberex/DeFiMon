/** Where the price stands against the average of its last 200 days and of its last 200 weeks. */
import { useEffect, useRef, useState } from 'react';
import config from '../../config/config.json';
import { dateLabel } from './Chart';
import { Coin, names } from './Coin';
import { whole, type Loaded } from './Signs';
import { assets, day, iso, type Asset } from './shared';
import { limits, place, type Averages } from './signs';

const spans = {
  day: { name: `${limits.trendAverageDays}-day average`, color: 'var(--dm-primary)' },
  week: { name: `${config.longAverages.weeks}-week average`, color: '#b45c13' },
};
type Span = keyof typeof spans;
const both: Span[] = ['day', 'week'];
const years = Math.round((config.longAverages.weeks * 7) / 365.25);
const dollars = (v: number) => '$' + whole(v);
const percent = (v: number) => (v < 1 ? 'less than 1%' : Math.round(v) + '%');

function Standing({ a, span, since }: { a: Averages; span: Span; since: string }) {
  const { gap, share, further } = place(a.price, a[span], a.weeks.price, a.weeks[span]);
  const side = gap < 0 ? 'below' : 'above';
  const distance = Math.round(100 * Math.abs(gap));
  return (
    <div className="pm-standing" style={{ borderTopColor: spans[span].color }}>
      <strong>{distance ? `${distance}% ${side}` : 'At the average'}</strong>
      <b>
        {spans[span].name}: {dollars(a[span])}
      </b>
      {distance > 0 && (
        <p>
          {share
            ? `The price was ${side} it in ${percent(share)} of the weeks since ${since}, and ${further ? `further ${side} in ${percent(further)}` : `never further ${side}`}.`
            : `The price was never ${side} it at the end of a week since ${since}.`}
        </p>
      )}
    </div>
  );
}

function AveragesChart({ a, asset }: { a: Averages; asset: Asset }) {
  const [width, setWidth] = useState(520);
  const [active, setActive] = useState<number>();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => {
      if (e.contentRect.width > 0) setWidth(Math.round(e.contentRect.width));
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  const { price, week } = a.weeks,
    last = price.length - 1,
    h = 210,
    pad = asset === 'BTC' ? 56 : 44;
  const dateOf = (i: number) => iso(Date.parse(a.weeks.through) - (last - i) * 7 * day).slice(0, 10);
  const max = Math.max(...price, ...a.weeks.day, ...week);
  const magnitude = 10 ** Math.floor(Math.log10(max / 4));
  const tick = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((t) => t * 5 >= max)!;
  const ticks = Array.from({ length: Math.ceil(max / tick) + 1 }, (_, i) => i * tick);
  const x = (i: number) => pad + (i / last) * (width - pad - 10);
  const y = (v: number) => h - 26 - (v / ticks.at(-1)!) * (h - 38);
  const line = (values: number[]) => values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  // Neighbouring weeks with a price below the 200-week average become one shaded stretch.
  const below: [number, number][] = [];
  price.forEach((p, i) => {
    if (p >= week[i]) return;
    if (below.at(-1)?.[1] === i - 1) below.at(-1)![1] = i;
    else below.push([i, i]);
  });
  const newYears = price.flatMap((_, i) => (i && dateOf(i).slice(0, 4) !== dateOf(i - 1).slice(0, 4) ? [i] : []));
  const shown = Math.min(active ?? last, last);
  const nearest = (clientX: number) => {
    const at = clientX - root.current!.getBoundingClientRect().left;
    setActive(Math.max(0, Math.min(last, Math.round(((at - pad) / (width - pad - 10)) * last))));
  };
  return (
    <>
      <div ref={root} className="pm-plot">
        <svg
          role="img"
          tabIndex={0}
          aria-label={`${names[asset]} at the end of each week since ${dateLabel(dateOf(0), true)}, with its ${spans.day.name} and ${spans.week.name}. Use the arrow keys to read each week.`}
          viewBox={`0 0 ${width} ${h}`}
          onPointerMove={(e) => nearest(e.clientX)}
          onPointerDown={(e) => nearest(e.clientX)}
          onPointerLeave={() => setActive(undefined)}
          onBlur={() => setActive(undefined)}
          onKeyDown={(e) => {
            const move = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
            if (!move) return;
            e.preventDefault();
            setActive(Math.max(0, Math.min(last, shown + move)));
          }}
        >
          {below.map(([from, to]) => (
            <rect
              key={from}
              x={x(Math.max(0, from - 0.5))}
              width={x(Math.min(last, to + 0.5)) - x(Math.max(0, from - 0.5))}
              y={y(ticks.at(-1)!)}
              height={y(0) - y(ticks.at(-1)!)}
              fill={spans.week.color}
              opacity=".11"
            />
          ))}
          {ticks.map((v) => (
            <g key={v}>
              <path d={`M${pad} ${y(v)}H${width - 10}`} stroke="var(--dm-border)" strokeDasharray="3 4" />
              <text x={pad - 8} y={y(v) + 4} textAnchor="end">
                {whole(v)}
              </text>
            </g>
          ))}
          {newYears.map((i) => (
            <text key={i} x={x(i)} y={h - 6} textAnchor="middle">
              {dateOf(i).slice(0, 4)}
            </text>
          ))}
          <polyline fill="none" stroke="var(--dm-text)" strokeWidth="1.5" points={line(price)} />
          {both.map((k) => (
            <polyline key={k} fill="none" stroke={spans[k].color} strokeWidth="2.2" points={line(a.weeks[k])} />
          ))}
          {active !== undefined && (
            <line x1={x(shown)} x2={x(shown)} y1="10" y2={h - 26} stroke="var(--dm-muted)" strokeDasharray="4 3" />
          )}
          {[price, a.weeks.day, week].map((values, i) => (
            <circle
              key={i}
              cx={x(shown)}
              cy={y(values[shown])}
              r="3.5"
              fill={i ? spans[both[i - 1]].color : 'var(--dm-text)'}
              stroke="var(--dm-surface)"
              strokeWidth="1.5"
            />
          ))}
        </svg>
      </div>
      <div className="pm-readout pm-averages-key">
        <strong>{dateLabel(dateOf(shown), true)}</strong>
        <span>
          <i style={{ background: 'var(--dm-text)' }} /> Price <b>{whole(price[shown])}</b>
        </span>
        {both.map((k) => (
          <span key={k}>
            <i style={{ background: spans[k].color }} /> {spans[k].name} <b>{whole(a.weeks[k][shown])}</b>
          </span>
        ))}
      </div>
    </>
  );
}

export function LongAverages({ loaded }: { loaded: Loaded }) {
  const facts = loaded && loaded !== 'failed' ? loaded.facts : null;
  const of = { BTC: facts?.btcAverages, ETH: facts?.ethAverages };
  return (
    <section className="pm-card" aria-label="Price against its long averages">
      <h2>Price against its long averages</h2>
      <div className="pm-averages">
        {assets.map((asset) => {
          const a = of[asset];
          const since =
            a &&
            new Date(Date.parse(a.weeks.through) - (a.weeks.price.length - 1) * 7 * day).toLocaleDateString('en-US', {
              month: 'long',
              year: 'numeric',
              timeZone: 'UTC',
            });
          return (
            <section key={asset} aria-label={names[asset] + ' against its long averages'}>
              <div className="pm-row">
                <div className="pm-left">
                  <Coin asset={asset} />
                  <h3>{names[asset]}</h3>
                </div>
                {a && <strong className="pm-averages-price">{dollars(a.price)}</strong>}
              </div>
              {a && since ? (
                <>
                  <div className="pm-standings">
                    {both.map((span) => (
                      <Standing key={span} a={a} span={span} since={since} />
                    ))}
                  </div>
                  <AveragesChart a={a} asset={asset} />
                </>
              ) : (
                <p>
                  {loaded === undefined
                    ? 'Checking…'
                    : 'Not known. The prices could not be read right now. The page tries again by itself.'}
                </p>
              )}
            </section>
          );
        })}
      </div>
      <p>
        <b>How to read it.</b> Below the {spans.day.name} the trend of the last months is down, above it the trend is
        up. The {spans.week.name} covers about {years} years, and the shaded parts are weeks below it: the price is low
        for the long run, but it can stay low for many months and fall further. Not financial advice.
      </p>
    </section>
  );
}
