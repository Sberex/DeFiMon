import type { ReactNode } from 'react';
import { AssetName } from './SafetyScore';
import { Arrow } from './Arrow';
import { againstHolding, poolTotals, yearlyRate, type PoolPosition, type PoolResult } from './pools';
import { exitGap, exitGapShare, shareName, wayOut } from './yieldbasis';
import './styles/yieldbasis.css';
const dollars = (digits: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: digits, minimumFractionDigits: digits }), whole = dollars(0), exact = dollars(2);
const usd = (v: number | null | undefined) => v == null ? 'Not known' : (Math.abs(v) >= 1000 ? whole : exact).format(v);
const signed = (v: number) => `${Math.abs(v) < 0.005 ? '' : v > 0 ? '+' : '−'}${usd(Math.abs(v))}`;
const percent = (v: number, digits = 1) => `${(Math.abs(v) * 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
const signedPercent = (v: number, digits = 1) => `${Math.abs(v) * 100 < 0.5 / 10 ** digits ? '' : v > 0 ? '+' : '−'}${percent(v, digits)}`;
const amount = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 1 ? 4 : 6 });
/** What a withdrawal leaves behind in a market. It counts, and it is shown apart. */
const SMALL_USD = 5;
const DOCS = 'https://github.com/Sberex/DeFiMon/blob/main/docs/yieldbasis-specification.md';
const Row = ({ name, children, sub = false, strong = false }: { name: ReactNode; children: ReactNode; sub?: boolean; strong?: boolean }) => <div className={`yb-row${sub ? ' yb-sub' : ''}${strong ? ' yb-strong' : ''}`}><dt>{name}</dt><dd>{children}</dd></div>;
const STATES = { healthy: null, weakened: 'Weakened', impaired: 'Impaired', unknown: 'Not known' } as const;

/** The last days against keeping the coin. Only what grows steadily gets a yearly rate: a gap can close again (Manifest rule 57). */
function Result({ position: p }: { position: PoolPosition }) {
  const x = p.profit, l = p.loan!; if (!x) return <Row name={`Result against keeping ${l.coin}`}>Not known<small>{p.profitNote}</small></Row>;
  const days = x.days < 1.5 ? '1 day' : `${Math.round(x.days)} days`, total = againstHolding(x), before = x.averageUsd - x.resultUsd / 2, book = l.bookUsd === null || x.feesUsd === null ? null : l.bookUsd - x.feesUsd / 2;
  const rate = (v: number, average: number) => ` (${signedPercent(yearlyRate(v, { days: x.days, averageUsd: average })).replace('+', '')} a year)`;
  return <>
    <Row name={`Result against keeping ${l.coin}, ${days}`} strong><span className={Math.abs(total) < 0.005 ? undefined : total > 0 ? 'yb-up' : 'yb-down'}>{signed(total)}{before > 0 && ` (${signedPercent(total / before)})`}</span></Row>
    {x.feesUsd !== null && <Row name="Trading fees after costs" sub>{signed(x.feesUsd)}{book !== null && book > 0 && rate(x.feesUsd, book)}</Row>}
    {x.impermanentLossUsd !== null && <Row name="Change of the exit gap" sub>{signed(x.impermanentLossUsd)}</Row>}
    {x.rewardsUsd !== undefined && <Row name="YB rewards" sub>{x.rewardsUsd === null ? 'Not known, left out' : <>{signed(x.rewardsUsd)}{rate(x.rewardsUsd, x.averageUsd)}</>}</Row>}
  </>;
}
const Address = ({ name, address }: { name: string; address: string }) => <Row name={name}><a href={`https://etherscan.io/address/${address}`} target="_blank" rel="noreferrer"><code>{address.slice(0, 8)}…{address.slice(-6)}</code> <Arrow /></a></Row>;
function Details({ position: p }: { position: PoolPosition }) {
  const l = p.loan!, gap = exitGap(p), gapShare = exitGapShare(p), [coin, stable] = p.tokens, fallen = (i: number) => signedPercent(l.falls![i]! - 1, 0);
  return <details><summary>Position details</summary><dl>
    {coin && <Row name="Coins inside">{amount(coin.balance)} <AssetName symbol={coin.symbol} address={coin.address} chain="Ethereum" /><small>{usd(coin.valueUsd)}</small></Row>}
    {stable && stable.balance !== 0 && <Row name={stable.balance < 0 ? 'Your part of the pool’s loan' : 'Dollars left after the loan'}>{amount(Math.abs(stable.balance))} {stable.symbol}<small>{usd(stable.valueUsd === null ? null : Math.abs(stable.valueUsd))}</small></Row>}
    {gap !== null && <Row name="Exit gap">{usd(gap)}{gapShare !== null && ` (${signedPercent(gapShare).replace('+', '')} of the book value)`}<small>What Yieldbasis shows, less what your share pays out</small></Row>}
    {l.strength !== null && <Row name={`How it moves with ${l.coin}`}>{l.strength.toFixed(1)} times<small>If {l.coin} falls 1%, the share loses about {l.strength.toFixed(1)}%</small></Row>}
    {l.falls && <Row name={`If ${l.coin} fell at once by 10%, 20% or 30%`}>{fallen(2)}, {fallen(4)}, {fallen(6)}<small>{l.gone != null ? `Nothing is left after a fall of ${percent(l.gone, 0)}. ` : ''}A possible loss, not a forecast</small></Row>}
    {l.middle !== null && <Row name="The pool’s middle price">{Math.abs(l.middle) < 0.0005 ? 'At the market price' : `${percent(l.middle)} ${l.middle > 0 ? 'above' : 'below'} the market`}<small>Around this price the pool trades. Far away, it follows the market badly</small></Row>}
    {l.reserve !== null && <Row name="The pool’s reserve">{percent(l.reserve, 2)}<small>What it has saved to move its middle price. Near zero, it can’t follow a fast fall</small></Row>}
    <Address name="Pool" address={p.pool} />
  </dl>{p.notes.map(n => <p key={n}>{n}</p>)}</details>;
}
/** One share, or one other holding such as locked YB. */
export function YieldbasisPosition({ position: p }: { position: PoolPosition }) {
  const l = p.loan, way = wayOut(p), state = way && STATES[way.state], waits = p.rewards?.filter(r => r.amount !== 0) ?? [], waiting = waits.reduce((s, r) => s + (r.valueUsd ?? 0), 0);
  return <section className="yb-position" aria-label={shareName(p)}>
    <div className="yb-head"><h3><a href={p.url} target="_blank" rel="noreferrer">{p.name} <Arrow /></a></h3><p>
      {l && <span className="yb-chip">{p.stakedIn ? 'Staked' : 'Not staked'}</span>}{l?.through && <span className="yb-chip">{l.through}</span>}
      {p.locked && <span className="yb-chip yb-warn">Locked</span>}{state && <span className={`yb-chip ${way.state === 'impaired' ? 'yb-bad' : 'yb-warn'}`}>{state}</span>}
    </p></div>
    {l?.closed && <p className="yb-note">Closed for new deposits: move or withdraw.</p>}
    {way && way.reasons.length > 0 && <p className="yb-note">{way.reasons.join('. ')}.</p>}
    <dl>
      <Row name="Net value" strong>{usd(p.netValueUsd)}{l?.amount != null && <small>{waiting >= 0.01 ? 'The share: ' : ''}{amount(l.amount)} {l.coin}</small>}</Row>
      {!l && p.tokens.map(t => <Row key={t.address} name="Amount">{amount(t.balance)} <AssetName symbol={t.symbol} address={t.address} chain="Ethereum" /></Row>)}
      {waits.length > 0 && <Row name={l ? 'Waiting rewards' : 'Waiting fees'}>{waits.length === 1 && waits[0]!.amount !== null ? <>{amount(waits[0]!.amount)} {waits[0]!.symbol}<small>{usd(waits[0]!.valueUsd)}</small></> : waits.every(r => r.valueUsd === null) ? 'Not known' : usd(waiting)}</Row>}
      {l && p.liquidityUsd !== 0 && <>
        <Result position={p} />
        <Row name="A normal withdrawal pays now">{p.netValueUsd === null ? 'Not known' : l.paysUsd === null ? 'Refused' : usd(l.paysUsd)}</Row>
        <Row name="Yieldbasis shows (book value)">{usd(l.bookUsd)}</Row>
      </>}
    </dl>
    {l && p.liquidityUsd !== 0 ? <Details position={p} /> : p.notes.map(n => <p className="yb-text" key={n}>{n}</p>)}
    {!l && waits.length > 1 && <details><summary>Waiting fees, one by one</summary><dl>{waits.map(r => <Row key={r.address} name={r.symbol}>{usd(r.valueUsd)}</Row>)}</dl></details>}
  </section>;
}
export function YieldbasisView({ results }: { results: PoolResult[] }) {
  return <>{results.filter(r => r.positions.length || r.status !== 'ok').map(r => { const totals = poolTotals([r]), rests = r.positions.filter(p => p.netValueUsd !== null && p.netValueUsd < SMALL_USD && !p.locked), main = r.positions.filter(p => !rests.includes(p)); return <article key={r.network} className="protocol yieldbasis" data-chain={r.chain} aria-label={`${r.name} · ${r.chain}`}>
    <div className="protocol-heading"><div className="protocol-name">
      <span className="protocol-logo pool-logo" aria-hidden="true"><img src={`${import.meta.env.BASE_URL}protocol-logos/yieldbasis.webp`} alt="" width={34} height={34} loading="lazy" decoding="async" /></span>
      <div><h2>{r.name} · {r.chain}</h2><p>Pools that borrow to trade with your coin · {r.blockNumber ? `Block ${r.blockNumber}` : 'Block unavailable'}</p></div>
    </div><span className={`status ${r.status}`}>{r.status === 'ok' ? 'Checked' : r.status === 'partial' ? 'Partially checked' : 'Unavailable'}</span></div>
    <section className="protocol-interest" aria-label={`${r.name} summary`}><div className="protocol-interest-totals"><p className="protocol-net-value">Net value: {r.positions.length > 0 && totals.hasKnown ? exact.format(totals.valueUsd) : 'Unavailable'}</p></div>
      <small>The coins your shares pay out, less your part of the pool’s loan, plus waiting rewards. All owners have the loan together: it is not your debt, and nobody can ask you for more than your share.</small></section>
    {r.message && <p className="notice protocol-warning">{r.message}</p>}
    {main.length > 0 && <div className="yb-grid">{main.map(p => <YieldbasisPosition key={p.id} position={p} />)}</div>}
    {rests.length > 0 && <details className="yb-rests" open={!main.length}><summary>{rests.length === 1 ? 'One rest' : `${rests.length} rests`} under ${SMALL_USD}</summary><div className="yb-grid">{rests.map(p => <YieldbasisPosition key={p.id} position={p} />)}</div></details>}
    <details className="wallet-coverage"><summary>How these figures work</summary>
      <p>The result compares your share with keeping the coin you put in, both at today’s prices. Trading fees grow the value that Yieldbasis shows. The exit gap is the difference between that value and what your share pays out. It can close again, so its change is shown in dollars and never as a yearly rate.</p>
      <p>These results are the past. They are not part of the wallet’s APR. {r.coverage} <a href={DOCS} target="_blank" rel="noreferrer">How it is worked out</a></p>
    </details>
  </article>; })}</>;
}
