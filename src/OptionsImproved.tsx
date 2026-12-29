import { useState } from 'react';
import config from '../docs/options/strategy-v2.json';
import { money, pct, ProfitChart, utc, type Asset, type Point } from './options-parts';

type Contract = { label: string; p: number | null; mid: number | null; average?: number | null };
type Settlement = {
  asset: Asset;
  kind?: 'above' | 'range';
  slug: string;
  end: number;
  spot?: number;
  asOf: number;
  error?: string;
  bins: Contract[];
  candidate?: { side: string; label: string; price: number; p: number; shares: number; expected: number };
};
type Range = number[] | null;
type Group = { bets: number; profit: number; perShare: number | null };
export type ImprovedResult = {
  days: number;
  settled: number;
  settledProfit: number;
  settledCost: number;
  tradingRoi: number | null;
  portfolioApr: number;
  apr95: Range;
  perShare: number | null;
  perShare95: Range;
  maxDrawdown: number | null;
  groups: Record<string, Group>;
  reviewDay: string;
  curve: Point[];
};
export type ImprovedForecast = {
  accuracy: { events: number; loss: Record<string, number>; better: Record<string, Range> };
  advantage: { contracts: number; weeks: number; needed: number; share: number | null; range: Range };
};
const { order, evaluation } = config;
const chance = (v?: number | null) => (v == null ? '—' : (v * 100).toFixed(1) + '%');
const cents = (v?: number | null) => (v == null ? '—' : (v < 0 ? '−' : '+') + (Math.abs(v) * 100).toFixed(1) + '¢');
const views = { above: 'Above a price', below: 'Below a price', range: 'Price ranges' };
type View = keyof typeof views;
/** The other side of an "above" contract. It is taken from the rounded chance, so both tables add up to 100%. */
const opposite = (v?: number | null) => (v == null ? null : 1 - Number((v * 100).toFixed(1)) / 100);
const below = (c: Contract): Contract => ({
  label: c.label.replace('Above', 'Below'),
  p: opposite(c.p),
  mid: opposite(c.mid),
  average: opposite(c.average),
});

export function Forecasts({ events, late }: { events: Settlement[]; late: boolean }) {
  const [asset, setAsset] = useState<Asset>('BTC'),
    [view, setView] = useState<View>('above'),
    [end, setEnd] = useState(0);
  // Polymarket has one contract for each price: YES pays above it, NO pays at or below it.
  const kind = view === 'range' ? 'range' : 'above';
  const dates = events.filter((e) => e.asset === asset && e.kind === kind),
    e = dates.find((d) => d.end === end) ?? dates[0];
  const [from, to] = order.hoursAhead[kind];
  const best = e?.candidate,
    contracts = view === 'below' ? e?.bins.map(below) : e?.bins,
    bet = best && `${best.side} on ${best.label}`;
  return (
    <>
      <div className="op-flex">
        <div className="op-switch">
          {(['BTC', 'ETH'] as const).map((a) => (
            <button key={a} aria-pressed={a === asset} onClick={() => setAsset(a)}>
              {a}
            </button>
          ))}
          {(Object.keys(views) as View[]).map((k) => (
            <button key={k} aria-pressed={k === view} onClick={() => setView(k)}>
              {views[k]}
            </button>
          ))}
        </div>
        {e && (
          <select aria-label="Settlement date" value={e.end} onChange={(ev) => setEnd(+ev.target.value)}>
            {dates.map((d) => (
              <option key={d.slug} value={d.end}>
                {utc(d.end)}
              </option>
            ))}
          </select>
        )}
      </div>
      {!e ? (
        <p>No {asset} contracts of this kind in the last check.</p>
      ) : (
        <>
          <div className="op-flex">
            <h2>
              {asset} now {money(e.spot)}
            </h2>
            <a href={'https://polymarket.com/event/' + e.slug} rel="noreferrer" target="_blank">
              Polymarket ↗
            </a>
          </div>
          <p>
            Chance at the close of {utc(e.end)} · Prices of {utc(e.asOf)}
          </p>
          {e.error && <p role="status">{e.error}</p>}
          <table>
            <thead>
              <tr>
                <th>Contract</th>
                <th>Our forecast</th>
                <th>Options</th>
                <th>Polymarket</th>
              </tr>
            </thead>
            <tbody>
              {contracts!.map((b) => (
                <tr key={b.label}>
                  <th>{b.label}</th>
                  <td>
                    {chance(b.average)}
                    <i style={{ width: (b.average ?? 0) * 100 + '%', background: '#2556cb' }} />
                  </td>
                  <td>{chance(b.p)}</td>
                  <td>{chance(b.mid)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <small>
            Our forecast is the average of the chance from options and the Polymarket price. A dash means that a price
            is missing.
            {view === 'below' &&
              ' “Below” is the NO side of the same Polymarket contract, so the chances above and below a price add up to 100%.'}
          </small>
          <p>
            {late || e.end <= Date.now()
              ? 'This check is out of date. No bet is shown.'
              : best
                ? `Bet to check · ${view === 'below' && best.side === 'NO' ? `${best.label.replace('Above', 'Below')} (${bet})` : bet} · chance from options ${chance(best.p)} · ${best.shares} shares for ${money(best.price)} · expected gain ${money(best.expected)}. The price is checked again after ten seconds.`
                : `No bet: a share must cost at least ${Number(order.minEdge) * 100}¢ less than its chance is worth after fees, ${from} to ${to} hours before the close.`}
          </p>
        </>
      )}
    </>
  );
}

const names: Record<string, string> = {
  options: 'Options',
  average: 'Our forecast (average)',
  first: 'First method',
};
function verdict(range?: Range) {
  if (!range) return 'Too early to say';
  return range[0] > 0 ? 'Better' : range[1] < 0 ? 'Worse' : 'No certain difference';
}
export function ImprovedResults({
  result: r,
  forecast,
}: {
  result?: ImprovedResult | null;
  forecast?: ImprovedForecast;
}) {
  const a = forecast?.advantage,
    q = forecast?.accuracy;
  return (
    <>
      <h2>Is the advantage real?</h2>
      <p>
        {a?.share == null
          ? `Too early to say: results of ${a?.weeks ?? 0} of ${a?.needed ?? evaluation.minWeeks} weeks so far.`
          : `${a.share.toFixed(2)} of 1. The true value is most likely between ${a.range?.map((v) => v.toFixed(2)).join(' and ')}.`}{' '}
        1 means that every cent of difference between our chance and the Polymarket price shows up in results. 0 means
        that our chance is wrong and the market is right.
      </p>
      <h2>Simulated money</h2>
      {!r ? (
        <p>The first full day is not over yet.</p>
      ) : (
        <>
          <div className="op-stats">
            {[
              ['Settled profit', money(r.settledProfit)],
              ['Return on money spent', pct(r.tradingRoi)],
              ['Profit per share', cents(r.perShare)],
              ['Settled bets', r.settled],
              ['Yearly return on $1,000', pct(r.portfolioApr)],
              ['Largest fall', pct(r.maxDrawdown)],
            ].map(([k, n]) => (
              <div key={k}>
                {k}
                <b>{n}</b>
              </div>
            ))}
          </div>
          <p>
            {r.days} full days.{' '}
            {r.apr95
              ? `The true yearly return is most likely between ${pct(r.apr95[0])} and ${pct(r.apr95[1])}.`
              : `A likely range for the yearly return is shown after ${evaluation.minWeeks} weeks.`}{' '}
            Review of the test: {r.reviewDay}. Without a real advantage by then the bets should stop.
          </p>
          <ProfitChart curve={r.curve} />
          <table>
            <thead>
              <tr>
                <th>Bets on</th>
                <th>Settled</th>
                <th>Profit</th>
                <th>Per share</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(r.groups).map(([k, g]) => (
                <tr key={k}>
                  <th>{k === 'above' ? 'Above or below a price' : (views[k as View] ?? k)}</th>
                  <td>{g.bets}</td>
                  <td>{money(g.profit)}</td>
                  <td>{cents(g.perShare)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h2>Accuracy of the chances</h2>
      {!q?.events ? (
        <p>No settled forecasts yet. They are saved 96, 48, 24 and 12 hours before each close.</p>
      ) : (
        <>
          <p>{q.events} settled forecasts. A smaller error is better.</p>
          <table>
            <thead>
              <tr>
                <th>Forecast</th>
                <th>Error</th>
                <th>Compared with Polymarket</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Polymarket price</th>
                <td>{q.loss.market.toFixed(4)}</td>
                <td>—</td>
              </tr>
              {Object.entries(names).map(([k, name]) => (
                <tr key={k}>
                  <th>{name}</th>
                  <td>{q.loss[k]?.toFixed(4) ?? '—'}</td>
                  <td>{verdict(q.better[k])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

/** Repeat of the live rules on past trades, 21 April to 28 December 2026. See docs/options/improved-method.md. */
export function HistoryTest() {
  return (
    <section className="op-panel">
      <small>Test on past trades · 21 April to 28 December 2026</small>
      <h2>What the method would have earned</h2>
      <div className="op-stats">
        {[
          ['Profit', money(91.42)],
          ['Money spent', money(6608.58)],
          ['Return on money spent', '1.4%'],
          ['Bets', '1,258'],
        ].map(([k, n]) => (
          <div key={k}>
            {k}
            <b>{n}</b>
          </div>
        ))}
      </div>
      <p>
        This profit can be luck: the likely range for a year on $1,000 runs from −43% to +65%. The test knows past
        trades, not the prices on offer, so live results can be worse. The first method lost $4.52 on 46 bets in the
        same months.
      </p>
      <details>
        <summary>How the method works</summary>
        <p>
          Deribit option prices show how far BTC and ETH are expected to move. The method turns them into the chance of
          each Polymarket contract. Hours of US trading count more than nights and weekends, because prices move more in
          them.
        </p>
        <p>
          Every 15 minutes it compares its chances with Polymarket. It buys {order.shares} simulated shares when they
          cost at least {Number(order.minEdge) * 100}¢ less than the chance is worth, after the fee and a{' '}
          {Number(order.extraCostPerShare) * 100}¢ safety allowance. There are at most {order.maxBetsPerCoinAndDate}{' '}
          bets for each coin and date.
        </p>
        <p>
          New bets stop after a loss of {money(config.account.pauseAtCumulativeLoss)}. This is a paper test and not
          financial advice.
        </p>
      </details>
    </section>
  );
}
