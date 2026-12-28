import { useState, type ReactNode } from 'react';
import { Arrow } from './Arrow';
import { Coins, FailedPool, MerklNow, PoolCard, amount, money, percent, signed } from './Pools';
import type { PoolPosition, PoolResult } from './pools';
import type { ChainName } from './types';
import { networkExplorers } from './networks';
import { afterCoinFall, roomOfPuts, usdOf, type ShareMoney, type SoldOption, type TradingShare } from './shares';
import './styles/yieldbasis.css';
const DOCS = 'https://github.com/Sberex/DeFiMon/blob/main/docs/derivatives/derivatives-specification.md#vaults-pools-and-staking';
const whole = (v: number, digits = 2) => v.toLocaleString('en-US', { maximumFractionDigits: digits }), part = (v: number) => `${(v * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
const day = (time: number) => new Date(time * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }), hour = (time: number) => new Date(time * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const PLACES: Record<TradingShare['places'][number]['where'], string> = { wallet: 'In the wallet', collect: 'Not collected yet', leaving: 'On their way out' };
const MoneyList = ({ list, chain }: { list: ShareMoney[]; chain: ChainName }) => <Coins chain={chain} rows={list.map(m => ({ address: m.address, symbol: m.symbol, amount: m.amount, usd: m.usd }))} />;
/** What the vault has promised, in one sentence: only the part of this wallet. */
export const promise = (o: SoldOption) => `${o.put ? 'Buy' : 'Sell'} ${whole(o.quantity)} ${o.symbol} at ${whole(o.strike)} ${o.strikeSymbol} each`;
const ends = (o: SoldOption) => `until ${day(o.expiry)}, ${hour(o.expiry)} UTC`;
/** Since the shares were made, or the last days of one share at today's size. */
const span = (p: PoolPosition) => !p.profit ? null : p.share?.paid && !p.profit.startBlock ? `since ${day(p.share.paid.at)}` : p.profit.days < 1.5 ? 'in 1 day' : `in ${Math.round(p.profit.days)} days`;
const gain = (p: PoolPosition) => { const x = p.profit; if (!x) return null; const before = x.averageUsd - x.resultUsd / 2; return { usd: x.resultUsd, share: before > 0 ? x.resultUsd / before : null, tone: Math.abs(x.resultUsd) < 0.005 ? undefined : x.resultUsd > 0 ? 'pool-up' : 'pool-down' }; };

const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div><dt>{name}</dt><dd>{children}</dd></div>;
function Facts({ position: p, chain }: { position: PoolPosition; chain: ChainName }) {
  const s = p.share!, room = roomOfPuts(s.options), now = usdOf(s.held), falls = room && now ? [0.3, 0.5].map(f => afterCoinFall(s, f)) : [];
  return <><dl className="yb-facts">
    {s.perShareUsd !== null && <Fact name="One share">{money(s.perShareUsd)}<small>{s.official?.usd != null && `The product’s own price: ${money(s.official.usd)}, set on ${day(s.official.at)}`}</small></Fact>}
    {s.places.map(x => <Fact key={x.where} name={PLACES[x.where]}>{whole(x.shares, 4)} shares<small>{x.where === 'collect' ? 'They are yours. Collecting them changes nothing about their value' : x.where === 'leaving' ? 'They count until the vault has paid for them' : ''}</small></Fact>)}
    {s.paid && <Fact name="Paid in">{s.paid.coins.map(c => `${whole(c.amount)} ${c.symbol}`).join(' and ')}<small>Became shares on {day(s.paid.at)}</small></Fact>}
    {s.options.map((o, i) => <Fact key={i} name={o.put ? 'Your part of the promise to buy' : 'Your part of the promise to sell'}>{promise(o)}<small>{o.used ? `${o.symbol} costs ${money(o.priceUsd)}, so this counts as used today. ` : ''}The vault stands by it {ends(o)}</small></Fact>)}
    {room && <Fact name="Room before it costs you">{part(room.fall)}<small>{room.symbol} may fall this much, to {money(room.strikeUsd)}</small></Fact>}
    {falls.length > 0 && falls.every(x => x !== null) && <Fact name={`If ${room!.symbol} fell by 30% or 50%`}>{falls.map(x => percent(x! / now! - 1)).join(', ')}<small>What the shares would lose. A possible loss, not a forecast</small></Fact>}
    <Fact name="Contract"><a href={`${networkExplorers[chain]}/address/${p.pool}`} target="_blank" rel="noreferrer">{p.pool.slice(0, 8)}…{p.pool.slice(-6)} <Arrow /></a></Fact>
  </dl><p><b>How the money comes out.</b> {s.exit}</p>{p.notes.map(n => <p key={n}>{n}</p>)}</>;
}
const Waiting = ({ share: s, chain }: { share: TradingShare; chain: ChainName }) => !s.queued.length && !s.ready.length ? <>—</> : <>{s.queued.length > 0 && <><MoneyList list={s.queued} chain={chain} /><small>Deposit that waits for the next round</small></>}{s.ready.length > 0 && <><MoneyList list={s.ready} chain={chain} /><small>Ready to collect</small></>}</>;
function Row({ position: p, chain }: { position: PoolPosition; chain: ChainName }) {
  const [open, setOpen] = useState(false), s = p.share!, result = gain(p);
  return <><tr>
    <td><a href={p.url} target="_blank" rel="noreferrer">{p.name} <Arrow /></a>{s.places.map(x => <small key={x.where}>{PLACES[x.where]}: {amount(Number(x.shares.toPrecision(6)))} shares</small>)}<details open={open} onToggle={e => setOpen(e.currentTarget.open)}><summary>Position details</summary></details></td>
    <td>{s.held.length ? <MoneyList list={s.held} chain={chain} /> : s.shares ? 'Not known' : '—'}</td>
    <td>{s.options.length ? s.options.map((o, i) => <div key={i}>{promise(o)}<small>{ends(o).replace(/^u/, 'U')}</small>{o.used ? <small>Counts as used today</small> : null}</div>) : s.shares ? 'None now' : '—'}</td>
    <td><Waiting share={s} chain={chain} /></td>
    <td><strong>{money(p.netValueUsd)}</strong></td>
    <td><div className="pool-holding">{result ? <><strong className={result.tone}>{result.share === null ? '' : percent(result.share)}</strong><span>{signed(result.usd)} {span(p)}</span><small>Against {s.against}</small></> : <><span>{s.shares ? 'Not known' : '—'}</span><small>{p.profitNote}</small></>}<MerklNow position={p} /></div></td>
  </tr>{open && <tr className="yb-details"><td colSpan={6}><div><Facts position={p} chain={chain} /></div></td></tr>}</>;
}
/** One holding, opened in the table of positions. */
export function SharePosition({ position: p, chain }: { position: PoolPosition; chain: ChainName }) {
  const s = p.share!, result = gain(p), Stat = ({ name, children, note }: { name: string; children: ReactNode; note?: ReactNode }) => <div><span>{name}</span><strong>{children}</strong>{note && <small>{note}</small>}</div>;
  return <article className="protocol yieldbasis"><section className="position" aria-label={p.name}>
    <div className="position-title"><h3><a href={p.url} target="_blank" rel="noreferrer">{p.name} <Arrow /></a></h3></div>
    <div className="position-stats">
      <Stat name="Net value">{money(p.netValueUsd)}</Stat>
      {s.queued.length > 0 && <Stat name="Waits for the next round" note={s.queued.map(c => `${whole(c.amount)} ${c.symbol}`).join(' and ')}>{money(usdOf(s.queued))}</Stat>}
      {s.ready.length > 0 && <Stat name="Ready to collect" note={s.ready.map(c => `${whole(c.amount)} ${c.symbol}`).join(' and ')}>{money(usdOf(s.ready))}</Stat>}
      {s.shares > 0 && <Stat name={`Against ${s.against}`} note={result ? `${result.share === null ? '' : `${percent(result.share)} `}${span(p)}` : p.profitNote}>{result ? <span className={result.tone}>{signed(result.usd)}</span> : 'Not known'}</Stat>}
    </div>
    <Facts position={p} chain={chain} />
  </section></article>;
}
export function SharesView({ results }: { results: PoolResult[] }) {
  const active = results.filter(r => r.positions.length), failed = results.filter(r => !r.positions.length && r.status !== 'ok');
  if (!active.length && !failed.length) return null;
  return <section className="pools-section" aria-label="Vaults that sell options">
    <div className="section-label"><h2>Vaults that sell options</h2><span>{[...new Set(active.map(r => r.name))].join(' · ')}</span></div>
    <p className="pendle-intro">Such a vault earns a premium, and in return it must buy or sell a coin at a fixed price if somebody asks for it. A share is worth its part of the vault’s coins as they would be if that day were today, without the worth of the time that is left. Shares that you have not collected, deposits that wait and money ready to collect are counted too, each once. The result is the past, not a forecast, and it is not part of the wallet’s APR. <a href={DOCS} target="_blank" rel="noreferrer">How it is worked out</a></p>
    {failed.map(r => <FailedPool key={`${r.name}:${r.network}`} result={r} />)}
    {active.map(r => <PoolCard key={`${r.name}:${r.network}`} result={r} kind="Option vaults" about="Your part of the vaults’ coins, deposits that wait and money ready to collect.">
      <div className="table-wrap yb-wrap"><table className="pool-table"><caption className="sr-only">{r.name} on {r.chain}</caption>
        <thead><tr><th>Position</th><th>Your shares hold</th><th>The vault’s promise, your part</th><th>Waiting</th><th>Net value (USD)</th><th title="What the shares made, at today’s prices">Result</th></tr></thead>
        <tbody>{r.positions.map(p => <Row key={p.id} position={p} chain={r.chain} />)}</tbody></table></div>
    </PoolCard>)}
  </section>;
}
