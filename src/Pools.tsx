import type { ReactNode } from 'react';
import { AssetName } from './SafetyScore';
import { Arrow } from './Arrow';
import type { ChainName } from './types';
import { networkOrder } from './networks';
import { againstHolding, hookClass, hookWords, poolTotals, yearlyRate, type PoolPosition, type PoolProfit, type PoolResult } from './pools';
import './styles/pools.css';
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }), units = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 9 });
export const money = (v: number | null | undefined) => v == null ? 'Unavailable' : dollars.format(v), amount = (v: number | null) => v === null ? 'Unavailable' : units.format(v);
const sign = (v: number, digits = 2) => Math.abs(v) < 0.5 / 10 ** digits ? '' : v > 0 ? '+' : '−';
export const signed = (v: number) => `${sign(v)}${dollars.format(Math.abs(v))}`, percent = (v: number) => `${sign(v * 100)}${Math.abs(v * 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const short = (id: string) => `${id.slice(0, 8)}…${id.slice(-6)}`;
export function Coins({ rows, chain }: { rows: { address: string; symbol: string; amount: number | null; usd: number | null }[]; chain: ChainName }) {
  return <div className="pool-coins">{rows.map((t, i) => <div key={`${t.address}:${i}`}><span>{amount(t.amount)} <AssetName symbol={t.symbol} address={t.address} chain={chain} /></span><small>{money(t.usd)}</small></div>)}</div>;
}
const day = (at: string, year = true) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }), plain = (v: number) => `${(v * 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
/** What Merkl paid in the days of the result, where it is not part of it: the position had another size then, or there is no result. */
export function MerklPaid({ position: { merklPaid: m, profit } }: { position: PoolPosition }) {
  if (!m || m.usd !== null && m.usd < 0.005 || m.usd !== null && profit && m.sameSize) return null;
  return <small>{m.usd === null ? 'Merkl rewards: not known, left out' : `Merkl paid ${dollars.format(m.usd)} in ${m.days < 1.5 ? '1 day' : `${Math.round(m.days)} days`}${!profit ? '' : m.sameSize === false ? '. The position had another size then, so this is not in the result' : '. Its size at the start is not known, so this is not in the result'}.`}</small>;
}
/** What Merkl pays this position now. A pool's average is shown beside it, because one position can earn several times more or less. */
export function MerklNow({ position: { merkl: m, merklNote } }: { position: Pick<PoolPosition, 'merkl' | 'merklNote'> }) {
  if (!m) return merklNote ? <small>Merkl pays for this pool. {merklNote}</small> : null;
  return <div className="pool-merkl"><strong>Merkl pays {plain(m.apr)} a year now</strong>
    {m.monthlyUsd !== null && <span>About {dollars.format(m.monthlyUsd)} a month</span>}
    {m.parts.map(x => <small key={x.id}><a href={x.url} target="_blank" rel="noreferrer">{x.name}</a>{m.parts.length > 1 && `, ${plain(x.apr)}`}, until {day(x.endsAt)}.{x.basis !== 'share' && ` The average of this pool is ${plain(x.averageApr)}.`}{x.basis === 'paid' && ' Your rate follows what Merkl paid the day before.'}</small>)}
    {m.paid && <small>Paid for your positions in this pool on {day(m.paid.day, false)}: {dollars.format(m.paid.usd)}</small>}
  </div>;
}
/** The result of the last days against keeping the same coins, then what it is made of (Manifest rules 42-47). */
function Holding({ position }: { position: PoolPosition }) {
  const p = position.profit;
  if (!p) return <div className="pool-holding"><span>Not known</span><small>{position.profitNote ?? 'The profit of this pool could not be worked out.'}</small><MerklPaid position={position} /><MerklNow position={position} /></div>;
  const total = againstHolding(p, position.merklPaid), rate = yearlyRate(total, p), days = p.days < 1.5 ? '1 day' : `${Math.round(p.days)} days`;
  const line = (label: string, usd: number, more?: ReactNode) => <small>{label}: <b>{signed(usd)}</b>{more}</small>;
  return <div className="pool-holding">
    <strong className={Math.abs(rate) < 0.00005 ? undefined : rate > 0 ? 'pool-up' : 'pool-down'}>{percent(rate)} a year</strong>
    <span>{signed(total)} in {days}</span>
    {p.feesUsd !== null ? line('Trading fees', p.feesUsd) : <small>Trading fees and impermanent loss: not known separately</small>}
    {p.impermanentLossUsd !== null && line(p.impermanentLossUsd > 0.005 ? 'Gain from price moves' : 'Impermanent loss', p.impermanentLossUsd)}
    {p.rewardsUsd !== undefined && (p.rewardsUsd === null ? <small>Rewards: not known, left out</small> : line('Rewards', p.rewardsUsd))}
    {position.merklPaid?.sameSize && !!position.merklPaid.usd && line('Merkl rewards', position.merklPaid.usd)}
    {p.coinYieldUsd !== undefined && Math.abs(p.coinYieldUsd) >= 0.005 && line('The coins’ own growth', p.coinYieldUsd, ', which a holder gets too')}
    <MerklPaid position={position} /><MerklNow position={position} />
  </div>;
}
function Row({ position: p, result: r }: { position: PoolPosition; result: Pick<PoolResult, 'chain'> }) {
  const waiting = [...p.feesInside ? [] : p.tokens.filter(t => t.fees !== 0 || !p.rewards?.length).map(t => ({ address: t.address, symbol: t.symbol, amount: t.fees, usd: t.feesUsd })), ...(p.rewards ?? []).map(t => ({ address: t.address, symbol: t.symbol, amount: t.amount, usd: t.valueUsd }))];
  const hook = p.hookClass ?? hookClass(p.hooks);
  return <tr>
    <td>
      <a href={p.url} target="_blank" rel="noreferrer">{p.tokenId ? `#${p.tokenId}` : short(p.pool)} <Arrow /></a>
      <small>{p.stakedIn ? `Staked in ${p.stakedIn}` : p.inRange === null ? 'LP tokens' : p.inRange ? 'In range' : 'Out of range'}</small>
      {p.stakedIn && p.inRange !== null && <small>{p.inRange ? 'In range' : 'Out of range'}</small>}
      {p.locked && <span className="pool-locked">Locked</span>}
      {p.closing && <span className="pool-locked">Withdraw now</span>}
      <details><summary>Position details</summary>
        <p>Pool: <code>{p.pool}</code></p>
        {p.feeTier !== null && <p>Swap fee: {(p.feeTier / 10_000).toLocaleString('en-US', { maximumFractionDigits: 4 })}%</p>}
        {p.tickLower !== undefined && (p.bins ? <p>Bins: {p.bins}, from number {p.tickLower} to {p.tickUpper! - 1}</p> : <p>Tick range: {p.tickLower} – {p.tickUpper}</p>)}
        {hook !== 'none' && <p>Hook: <code>{p.hooks}</code>. {hookWords[hook]}{p.exit?.outcome === 'pays' && ' A simulated withdrawal paid the full amount.'}</p>}
        {p.notes.map(note => <p key={note}>{note}</p>)}
      </details>
    </td>
    <td><strong>{p.name ?? p.tokens.map((t, i) => <span key={t.address}>{i > 0 && ' / '}<AssetName symbol={t.symbol} address={t.address} chain={r.chain} /></span>)}</strong></td>
    <td><Coins chain={r.chain} rows={p.tokens.map(t => ({ address: t.address, symbol: t.symbol, amount: t.balance, usd: t.valueUsd }))} /></td>
    <td>{waiting.length > 0 && <Coins chain={r.chain} rows={waiting} />}{p.feesInside && <small>Fees stay in the pool balance</small>}</td>
    <td><strong>{money(p.netValueUsd)}</strong><small>Liquidity: {money(p.liquidityUsd)}</small>{!p.feesInside && <small>Unclaimed fees: {money(p.feesUsd)}</small>}{!!p.rewards?.length && <small>Unclaimed rewards: {p.rewards.some(x => x.valueUsd === null) && !p.rewardsUsd ? 'Unavailable' : money(p.rewardsUsd)}</small>}</td>
    <td><Holding position={p} /></td>
  </tr>;
}
const key = (r: PoolResult) => `${r.name}:${r.network}`;
/** The frame that every exchange on Wallet overview shares: logo, name, what was checked, and the net value. */
export function PoolCard({ result: r, kind = 'Liquidity pools', about, children }: { result: PoolResult; kind?: string; about: string; children: ReactNode }) {
  const totals = poolTotals([r]);
  return <article className={`protocol pool pool-${r.exchange}`} data-chain={r.chain} data-exchange={r.name} aria-label={`${r.name} · ${r.chain}`}>
    <div className="protocol-heading"><div className="protocol-name">
      <span className="protocol-logo pool-logo" aria-hidden="true"><img src={`${import.meta.env.BASE_URL}protocol-logos/${r.exchange}.webp`} alt="" width={34} height={34} loading="lazy" decoding="async" /></span>
      <div><h2>{r.name} · {r.chain}</h2><p>{kind} · {r.blockNumber ? `Block ${r.blockNumber}` : 'Block unavailable'}</p></div>
    </div><span className={`status ${r.status}`}>{r.status === 'ok' ? 'Checked' : r.status === 'partial' ? 'Partially checked' : 'Unavailable'}</span></div>
    <section className="protocol-interest" aria-label={`${r.name} ${r.chain} summary`}><div className="protocol-interest-totals"><p className="protocol-net-value">Net value: {r.status === 'error' && !r.positions.length || r.positions.length > 0 && !totals.hasKnown ? 'Unavailable' : money(totals.valueUsd)}</p></div>
      <small>{about}{totals.partial && ' Coverage is partial; unchecked values are excluded.'}</small></section>
    {r.message && <p className="notice protocol-warning">{r.message}</p>}
    {children}
    <p className="wallet-coverage">{r.coverage}</p>
  </article>;
}
const columns = <thead><tr><th>Position</th><th>Pool</th><th>Balance</th><th>Unclaimed fees and rewards</th><th>Net value (USD)</th><th title="Your last 30 days in the pool against keeping the same coins, both at today’s prices">Against holding</th></tr></thead>;
/** One position, as the card of its exchange shows it, for the table of positions. */
export const PoolDetail = ({ position, result }: { position: PoolPosition; result: Pick<PoolResult, 'chain' | 'name'> }) => <div className="pool pool-detail"><div className="table-wrap"><table className="pool-table"><caption className="sr-only">{result.name} position on {result.chain}</caption>{columns}<tbody><Row position={position} result={result} /></tbody></table></div></div>;
function Card({ result: r }: { result: PoolResult }) {
  return <PoolCard result={r} about="Coins in the pools, unclaimed fees and rewards.">
    {r.positions.length > 0 ? <div className="table-wrap"><table className="pool-table"><caption className="sr-only">{r.name} liquidity positions on {r.chain}</caption>
      {columns}
      <tbody>{r.positions.map(p => <Row key={`${p.stakedIn ?? ''}:${p.id}`} position={p} result={r} />)}</tbody></table></div>
      : <p className="protocol-empty">{r.status === 'ok' ? 'No positions found.' : 'Position discovery could not be completed.'}</p>}
  </PoolCard>;
}
export const FailedPool = ({ result: r }: { result: PoolResult }) => <div className="notice pool-failed-check" role="status"><strong>{r.name} · {r.chain}: positions could not be checked</strong><p>{r.message ?? 'This check is incomplete; positions and their value are unknown.'}</p><p>These holdings are excluded from Net value. Refresh to retry.</p></div>;
export function PoolsView({ results }: { results: PoolResult[] }) {
  if (!results.length) return null;
  const order = [...results].sort((a, b) => a.name.localeCompare(b.name) || networkOrder.indexOf(a.network) - networkOrder.indexOf(b.network));
  const active = order.filter(r => r.positions.length), failed = order.filter(r => !r.positions.length && r.status !== 'ok'), other = order.filter(r => !r.positions.length && r.status === 'ok');
  return <section className="pools-section" aria-label="Liquidity pools">
    <div className="section-label"><h2>Liquidity pools</h2><span>{active.length ? [...new Set(active.map(r => r.name))].join(' · ') : 'All exchanges'}</span></div>
    <p className="pendle-intro">A pool position is worth the coins you would take out today, plus the fees and rewards that wait for you. It counts once in Net value. “Against holding” compares your last 30 days in the pool with keeping the same coins, both at today’s prices. It is the past, not a forecast, and it is not part of the wallet’s APR. Only what Merkl pays a position now is counted there and in Monthly NPL. <a href="https://github.com/Sberex/DeFiMon/blob/main/docs/amms/liquidity-pools.md" target="_blank" rel="noreferrer">How it is worked out</a></p>
    {failed.map(r => <FailedPool key={key(r)} result={r} />)}
    {active.map(r => <Card key={key(r)} result={r} />)}
    {other.length > 0 && <details className="pool-inactive"><summary>Other pool checks ({other.length})</summary><p>{other.map(r => `${r.name} · ${r.chain}`).join(', ')}. No positions found.</p></details>}
  </section>;
}
