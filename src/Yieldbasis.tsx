import parameters from '../config/config.json' with { type: 'json' };
import { useState, type ReactNode } from 'react';
import { Arrow } from './Arrow';
import { Coins, FailedPool, MerklNow, MerklPaid, PoolCard, money, percent, signed } from './Pools';
import { againstHolding, yearlyRate, type PoolPosition, type PoolResult } from './pools';
import { exitGap, exitGapShare, shareName, wayOut } from './yieldbasis';
import './styles/yieldbasis.css';
const part = (v: number, digits = 1) => `${(Math.abs(v) * 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
const signedPart = (v: number, digits = 1) => `${Math.abs(v) * 100 < 0.5 / 10 ** digits ? '' : v > 0 ? '+' : '−'}${part(v, digits)}`;
const amount = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 1 ? 4 : 6 });
/** What a withdrawal leaves behind in a market. It counts, and it is shown apart. */
const SMALL_USD = parameters.liquidityPools.leftBehindUsd;
const DOCS = 'https://github.com/Sberex/DeFiMon/blob/main/docs/amms/yieldbasis-specification.md';
const STATES = { healthy: null, weakened: 'Weakened', impaired: 'Impaired', unknown: 'Not known' } as const;
/** The share is still in its market. Without this only rewards wait there, and there is nothing to compare or to withdraw. */
const isOpen = (p: PoolPosition) => !!p.loan && p.liquidityUsd !== 0;

/** The last days against keeping the coin. Only what grows steadily gets a yearly rate: a gap can close again (Manifest rule 57). */
function result(p: PoolPosition) {
  const x = p.profit; if (!x) return null;
  const total = againstHolding(x, p.merklPaid), before = x.averageUsd - x.resultUsd / 2, book = p.loan?.bookUsd == null || x.feesUsd === null ? null : p.loan.bookUsd - x.feesUsd / 2;
  const rate = (usd: number, average: number) => `, ${percent(yearlyRate(usd, { days: x.days, averageUsd: average })).replace('+', '')} a year`;
  return {
    total, share: before > 0 ? total / before : null, days: x.days < 1.5 ? '1 day' : `${Math.round(x.days)} days`, tone: Math.abs(total) < 0.005 ? undefined : total > 0 ? 'pool-up' : 'pool-down',
    lines: [
      ...x.feesUsd === null ? [] : [{ name: 'Trading fees after costs', usd: signed(x.feesUsd), rate: book !== null && book > 0 ? rate(x.feesUsd, book) : '' }],
      ...x.impermanentLossUsd === null ? [] : [{ name: 'Change of the exit gap', usd: signed(x.impermanentLossUsd), rate: '' }],
      ...x.rewardsUsd === undefined ? [] : [{ name: 'YB rewards', ...x.rewardsUsd === null ? { usd: 'Not known', rate: ', left out' } : { usd: signed(x.rewardsUsd), rate: rate(x.rewardsUsd, x.averageUsd) } }],
      ...p.merklPaid?.sameSize && p.merklPaid.usd ? [{ name: 'Merkl rewards', usd: signed(p.merklPaid.usd), rate: rate(p.merklPaid.usd, x.averageUsd) }] : [],
    ],
  };
}
const waiting = (p: PoolPosition) => p.rewards?.filter(r => r.amount !== 0) ?? [];
const waitingCoins = (p: PoolPosition) => <Coins chain="Ethereum" rows={waiting(p).map(r => ({ address: r.address, symbol: r.symbol, amount: r.amount, usd: r.valueUsd }))} />;
/** What the share pays out, in the coin that was put in. Its part of the loan is already taken off. */
const balance = (p: PoolPosition) => <Coins chain="Ethereum" rows={p.loan ? [{ address: p.tokens[0]?.address ?? '', symbol: p.loan.coin, amount: p.loan.amount, usd: p.liquidityUsd }] : p.tokens.map(t => ({ address: t.address, symbol: t.symbol, amount: t.balance, usd: t.valueUsd }))} />;
const pays = (p: PoolPosition) => p.netValueUsd === null ? 'Not known' : p.loan!.paysUsd === null ? 'Refused' : money(p.loan!.paysUsd);
function Labels({ position: p }: { position: PoolPosition }) {
  const state = wayOut(p)?.state, text = state && STATES[state];
  return <>{p.locked && <span className="pool-locked">Locked</span>}{text && <span className={`pool-locked${state === 'impaired' ? ' yb-bad' : ''}`}>{text}</span>}</>;
}
const place = (p: PoolPosition) => [p.stakedIn ? 'Staked' : 'Not staked', p.loan?.through].filter(Boolean).join(' · ');
/** What the owner should know first: a market that closed, a withdrawal that costs a lot, the end of a lock. */
const remarks = (p: PoolPosition) => [...p.loan?.closed ? ['Closed for new deposits: move or withdraw.'] : [], ...(wayOut(p)?.reasons ?? []).map(r => `${r}.`), ...isOpen(p) ? [] : p.notes];

const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div><dt>{name}</dt><dd>{children}</dd></div>;
/** What the share is made of and how it can move. */
function Facts({ position: p, before }: { position: PoolPosition; before?: ReactNode }) {
  const l = p.loan!, gap = exitGap(p), gapShare = exitGapShare(p), [coin, stable] = p.tokens, fallen = (i: number) => signedPart(l.falls![i]! - 1, 0);
  return <><dl className="yb-facts">
    {before}
    {coin && <Fact name="Coins inside">{amount(coin.balance)} {coin.symbol}<small>{money(coin.valueUsd)}</small></Fact>}
    {stable && stable.balance !== 0 && <Fact name={stable.balance < 0 ? 'Your part of the pool’s loan' : 'Dollars left after the loan'}>{amount(Math.abs(stable.balance))} {stable.symbol}<small>{money(stable.valueUsd === null ? null : Math.abs(stable.valueUsd))}</small></Fact>}
    {gap !== null && <Fact name="Exit gap">{gap < 0 && '−'}{money(Math.abs(gap))}<small>{gapShare !== null && `${signedPart(gapShare).replace('+', '')} of the book value. `}What Yieldbasis shows, less what your share pays out</small></Fact>}
    {l.strength !== null && <Fact name={`How it moves with ${l.coin}`}>{l.strength.toFixed(1)} times<small>If {l.coin} falls 1%, the share loses about {l.strength.toFixed(1)}%</small></Fact>}
    {l.falls && <Fact name={`If ${l.coin} fell at once by 10%, 20% or 30%`}>{fallen(2)}, {fallen(4)}, {fallen(6)}<small>{l.gone != null ? `Nothing is left after a fall of ${part(l.gone, 0)}. ` : ''}A possible loss, not a forecast</small></Fact>}
    {l.middle !== null && <Fact name="The pool’s middle price">{Math.abs(l.middle) < 0.0005 ? 'At the market price' : `${part(l.middle)} ${l.middle > 0 ? 'above' : 'below'} the market`}<small>Around this price the pool trades. Far away, it follows the market badly</small></Fact>}
    {l.reserve !== null && <Fact name="The pool’s reserve">{part(l.reserve, 2)}<small>What it has saved to move its middle price. Near zero, it can’t follow a fast fall</small></Fact>}
    <Fact name="Pool"><a href={`https://etherscan.io/address/${p.pool}`} target="_blank" rel="noreferrer">{p.pool.slice(0, 8)}…{p.pool.slice(-6)} <Arrow /></a></Fact>
  </dl>{p.notes.map(n => <p key={n}>{n}</p>)}</>;
}
function Holding({ position: p }: { position: PoolPosition }) {
  const r = result(p); if (!r) return <div className="pool-holding"><span>Not known</span><small>{p.profitNote ?? 'The result of this share could not be worked out.'}</small><MerklNow position={p} /></div>;
  return <div className="pool-holding">
    {r.share !== null && <strong className={r.tone}>{percent(r.share)}</strong>}
    <span>{signed(r.total)} in {r.days}</span>
    {r.lines.map(l => <small key={l.name}>{l.name}: <b>{l.usd}</b>{l.rate}</small>)}
    <MerklPaid position={p} /><MerklNow position={p} />
  </div>;
}
function Row({ position: p }: { position: PoolPosition }) {
  const [open, setOpen] = useState(false), here = isOpen(p), waits = waiting(p);
  return <><tr>
    <td>
      <a href={p.url} target="_blank" rel="noreferrer">{p.name} <Arrow /></a>
      {p.loan && <small>{place(p)}</small>}
      <Labels position={p} />
      {remarks(p).map(text => <small key={text}>{text}</small>)}
      {here && <details open={open} onToggle={e => setOpen(e.currentTarget.open)}><summary>Position details</summary></details>}
    </td>
    <td>{balance(p)}</td>
    <td>{waits.length > 0 ? waitingCoins(p) : '—'}</td>
    <td><strong>{money(p.netValueUsd)}</strong>{waits.length > 0 && <><small>{p.loan ? 'Share' : 'Coins'}: {money(p.liquidityUsd)}</small><small>Unclaimed: {waits.every(r => r.valueUsd === null) ? 'Unavailable' : money(waits.reduce((s, r) => s + (r.valueUsd ?? 0), 0))}</small></>}</td>
    <td>{here ? <>{pays(p)}<small title="The book value: what Yieldbasis shows before the exit gap">Yieldbasis shows: {money(p.loan!.bookUsd)}</small></> : '—'}</td>
    <td>{here ? <Holding position={p} /> : '—'}</td>
  </tr>{here && open && <tr className="yb-details"><td colSpan={6}><div><Facts position={p} /></div></td></tr>}</>;
}
const Table = ({ positions, caption }: { positions: PoolPosition[]; caption: string }) => <div className="table-wrap yb-wrap"><table className="pool-table"><caption className="sr-only">{caption}</caption>
  <thead><tr><th>Position</th><th>Balance</th><th>Unclaimed fees and rewards</th><th>Net value (USD)</th><th title="What you get today if you take out the whole share in one coin">A normal withdrawal pays</th><th title="Your last 30 days in the pool against keeping the same coin, both at today’s prices">Against holding</th></tr></thead>
  <tbody>{positions.map(p => <Row key={p.id} position={p} />)}</tbody></table></div>;

/** One holding, opened in the table of positions: the same parts as an opened loan. */
export function YieldbasisPosition({ position: p }: { position: PoolPosition }) {
  const here = isOpen(p), r = here ? result(p) : null, waits = waiting(p), waitingUsd = waits.every(w => w.valueUsd === null) ? null : waits.reduce((s, w) => s + (w.valueUsd ?? 0), 0);
  const Stat = ({ name, children, note }: { name: string; children: ReactNode; note?: ReactNode }) => <div><span>{name}</span><strong>{children}</strong>{note && <small>{note}</small>}</div>;
  const held = p.loan ? { amount: p.loan.amount, symbol: p.loan.coin } : p.tokens[0] && { amount: p.tokens[0].balance, symbol: p.tokens[0].symbol };
  return <article className="protocol yieldbasis"><section className="position" aria-label={shareName(p)}>
    <div className="position-title"><h3><a href={p.url} target="_blank" rel="noreferrer">{p.name} <Arrow /></a></h3><p className="yb-labels">{p.loan && <small>{place(p)}</small>}<Labels position={p} /></p></div>
    {remarks(p).map(text => <p className="yb-remark" key={text}>{text}</p>)}
    <div className="position-stats">
      <Stat name="Net value" note={held?.amount != null && `${waits.length > 0 && p.loan ? 'Share: ' : ''}${amount(held.amount)} ${held.symbol}`}>{money(p.netValueUsd)}</Stat>
      {waits.length > 0 && <Stat name={p.loan ? 'Unclaimed rewards' : 'Unclaimed fees'} note={waits.length === 1 && waits[0]!.amount !== null ? `${amount(waits[0]!.amount)} ${waits[0]!.symbol}` : undefined}>{money(waitingUsd)}</Stat>}
      {here && <>
        <Stat name={`Against keeping ${p.loan!.coin}`} note={r ? `${r.share === null ? '' : `${percent(r.share)} `}in ${r.days}` : p.profitNote}>{r ? <span className={r.tone}>{signed(r.total)}</span> : 'Not known'}</Stat>
        <Stat name="A normal withdrawal pays">{pays(p)}</Stat>
        <Stat name="Yieldbasis shows" note="Book value">{money(p.loan!.bookUsd)}</Stat>
      </>}
    </div>
    {here && <Facts position={p} before={r?.lines.map(l => <Fact key={l.name} name={l.name}>{l.usd}{l.rate}<small>In {r.days}</small></Fact>)} />}
    {!p.loan && waits.length > 1 && waitingCoins(p)}
  </section></article>;
}
export function YieldbasisView({ results }: { results: PoolResult[] }) {
  const active = results.filter(r => r.positions.length), failed = results.filter(r => !r.positions.length && r.status !== 'ok');
  if (!active.length && !failed.length) return null;
  return <section className="pools-section" aria-label="Yieldbasis">
    <div className="section-label"><h2>Yieldbasis</h2><span>Bitcoin and Ether shares · Locked YB</span></div>
    <p className="pendle-intro">A Yieldbasis pool borrows to trade with the coin you put in. Your share is worth the coins that it pays out today, after its part of the pool’s loan, plus the rewards that wait for you. It counts once in Net value. “Against holding” compares your last 30 days with keeping the same coin, both at today’s prices. The exit gap is what Yieldbasis shows less what your share pays out. It can close again, so its change never gets a yearly rate. This is the past, not a forecast, and it is not part of the wallet’s APR. <a href={DOCS} target="_blank" rel="noreferrer">How it is worked out</a></p>
    {failed.map(r => <FailedPool key={r.network} result={r} />)}
    {active.map(r => {
      const rests = r.positions.filter(p => p.netValueUsd !== null && p.netValueUsd < SMALL_USD && !p.locked), main = r.positions.filter(p => !rests.includes(p));
      return <PoolCard key={r.network} result={r} kind="Pools that borrow to trade with your coin" about="Coins your shares pay out after the pool’s loan, unclaimed fees and rewards. It is the pool’s loan: nobody can ask you for more than your share.">
        {main.length > 0 && <Table positions={main} caption={`${r.name} positions on ${r.chain}`} />}
        {rests.length > 0 && <details className="yb-rests" open={!main.length}><summary>{rests.length === 1 ? 'One rest' : `${rests.length} rests`} under ${SMALL_USD}</summary><Table positions={rests} caption={`${r.name} rests on ${r.chain}`} /></details>}
      </PoolCard>;
    })}
  </section>;
}
