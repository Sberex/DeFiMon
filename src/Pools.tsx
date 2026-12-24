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
/** The result of the last days against keeping the same coins, then what it is made of (Manifest rules 42-47). */
function Holding({ position }: { position: PoolPosition }) {
  const p = position.profit;
  if (!p) return <div className="pool-holding"><span>Not known</span><small>{position.profitNote ?? 'The profit of this pool could not be worked out.'}</small></div>;
  const total = againstHolding(p), rate = yearlyRate(total, p), days = p.days < 1.5 ? '1 day' : `${Math.round(p.days)} days`;
  const line = (label: string, usd: number, more?: ReactNode) => <small>{label}: <b>{signed(usd)}</b>{more}</small>;
  return <div className="pool-holding">
    <strong className={Math.abs(rate) < 0.00005 ? undefined : rate > 0 ? 'pool-up' : 'pool-down'}>{percent(rate)} a year</strong>
    <span>{signed(total)} in {days}</span>
    {p.feesUsd !== null ? line('Trading fees', p.feesUsd) : <small>Trading fees and impermanent loss: not known separately</small>}
    {p.impermanentLossUsd !== null && line(p.impermanentLossUsd > 0.005 ? 'Gain from price moves' : 'Impermanent loss', p.impermanentLossUsd)}
    {p.rewardsUsd !== undefined && (p.rewardsUsd === null ? <small>Rewards: not known, left out</small> : line('Rewards', p.rewardsUsd))}
    {p.coinYieldUsd !== undefined && Math.abs(p.coinYieldUsd) >= 0.005 && line('The coins’ own growth', p.coinYieldUsd, ', which a holder gets too')}
  </div>;
}
function Row({ position: p, result: r }: { position: PoolPosition; result: PoolResult }) {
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
function Card({ result: r }: { result: PoolResult }) {
  return <PoolCard result={r} about="Coins in the pools, unclaimed fees and rewards.">
    {r.positions.length > 0 ? <div className="table-wrap"><table className="pool-table"><caption className="sr-only">{r.name} liquidity positions on {r.chain}</caption>
      <thead><tr><th>Position</th><th>Pool</th><th>Balance</th><th>Unclaimed fees and rewards</th><th>Net value (USD)</th><th title="Your last 30 days in the pool against keeping the same coins, both at today’s prices">Against holding</th></tr></thead>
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
    <p className="pendle-intro">A pool position is worth the coins you would take out today, plus the fees and rewards that wait for you. It counts once in Net value. “Against holding” compares your last 30 days in the pool with keeping the same coins, both at today’s prices. It is the past, not a forecast, and it is not part of the wallet’s APR. <a href="https://github.com/Sberex/DeFiMon/blob/main/docs/liquidity-pools.md" target="_blank" rel="noreferrer">How it is worked out</a></p>
    {failed.map(r => <FailedPool key={key(r)} result={r} />)}
    {active.map(r => <Card key={key(r)} result={r} />)}
    {other.length > 0 && <details className="pool-inactive"><summary>Other pool checks ({other.length})</summary><p>{other.map(r => `${r.name} · ${r.chain}`).join(', ')}. No positions found.</p></details>}
  </section>;
}
