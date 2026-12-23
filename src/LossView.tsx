import { useMemo, type ReactNode } from 'react';
import { money } from './history-format';
import { LOSSES, RISK_RATES, cashBacked, betsUsd, daysText, forcedSaleAt, isCrypto, lossSummary, totalFall, type Backing, type Concentration, type Fall, type LoanRoom, type Piece, type PieceRisk, type PoolLoans } from './losses';
import { ratePercent } from './planned-step';
import { protocolRisk } from './protocol-risks';
import type { Portfolio } from './types';
import { usePendleBases } from './use-pendle-bases';
import './styles/losses.css';

const whole = (n: number) => money(Math.round(n)).replace(/\.00$/, ''), lost = (n: number) => Math.round(n) ? `−${whole(n)}` : '$0';
const percent = (part: number, digits = 1) => { const p = part * 100; return p > 0 && p < 0.1 ? 'under 0.1%' : `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(digits)}%`; };
/** Ranges are rounded, because the chances behind them are rough. */
const about = (n: number) => whole(n < 1000 ? Math.round(n / 10) * 10 : Number(n.toPrecision(2)));
const BACKED: Record<Backing, string> = { cash: 'Cash and bank deposits', treasuries: 'Government paper', fund: 'A regulated fund', credit: 'Loans to companies', 'crypto-loans': 'Loans against crypto', 'hedged-trades': 'Hedged crypto trades', defi: 'Other DeFi positions', reserve: 'A shared reserve', commodity: 'Gold or another commodity', algorithmic: 'Nothing but a formula' };
const crypto: (x: number) => Fall = x => c => isCrypto(c) ? x : 0;
export interface Column { label: string; numeric?: boolean }
/** One table that turns into cards on a phone. The first cell of a row is its name. */
export function Table({ name, columns, rows }: { name: string; columns: Column[]; rows: { key: string; cells: ReactNode[] }[] }) {
  return <div className="table-scroll" role="region" aria-label={name} tabIndex={0}><table>
    <thead><tr>{columns.map(c => <th scope="col" key={c.label} className={c.numeric ? 'numeric' : undefined}>{c.label}</th>)}</tr></thead>
    <tbody>{rows.map(r => <tr key={r.key}>{r.cells.map((cell, i) => i ? <td key={columns[i].label} data-label={columns[i].label} className={columns[i].numeric ? 'numeric' : undefined}>{cell}</td> : <th scope="row" key="name">{cell}</th>)}</tr>)}</tbody>
  </table></div>;
}
const place = (p: Piece) => `${p.protocol ?? 'Your wallet'}, ${p.chain}`;
const Named = ({ name, note }: { name: ReactNode; note: ReactNode }) => <>{name}<small>{note}</small></>;
const loans = (n: number) => n ? `${n} loan${n === 1 ? '' : 's'}` : 'None';

function PriceFalls({ all, netValue }: { all: Piece[]; netValue: number }) {
  /** Held less owed: a debt in the same coin falls with it. */
  const value = (of: (c: Piece['coins'][number]) => boolean) => all.reduce((s, p) => s + p.coins.reduce((t, c) => t + (of(c) ? c.usd : 0), 0) - p.owed.reduce((t, c) => t + (of(c) ? c.usd : 0), 0) + betsUsd(p, of), 0), total = value(isCrypto);
  if (total < LOSSES.minimumUsd || total < netValue / 100) return null;
  const others = [...new Set(all.flatMap(p => [...p.coins, ...(p.bets ?? []).map(b => b.coin)]).filter(c => c.moves === 'other').map(c => c.coin))].map(coin => ({ name: coin, is: (c: Piece['coins'][number]) => c.moves === 'other' && c.coin === coin }));
  const lines = [{ name: 'BTC', is: (c: Piece['coins'][number]) => c.moves === 'BTC' }, { name: 'ETH', is: (c: Piece['coins'][number]) => c.moves === 'ETH' }, ...others].map(l => ({ ...l, usd: value(l.is) })).filter(l => l.usd >= Math.max(LOSSES.minimumUsd, total / 100)).sort((a, b) => b.usd - a.usd);
  const steps = [0.1, 0.2, 0.3, 0.5], sale = (is: (c: Piece['coins'][number]) => boolean) => { const at = forcedSaleAt(all, is); return at ? <Named name={`Falls ${percent(at.fall, 0)}`} note={at.piece.label} /> : 'None'; };
  const row = (name: string, is: (c: Piece['coins'][number]) => boolean, usd: number) => ({ key: name, cells: [name, whole(usd), ...steps.map(x => lost(totalFall(all, c => is(c) ? x : 0).loss)), sale(is)] });
  const rows = lines.map(l => row(l.name, l.is, l.usd)); if (lines.length > 1) rows.push(row('All of them together', isCrypto, total));
  rows.push({ key: 'share', cells: ['Share of your net value', '', ...steps.map(x => percent(netValue > 0 ? totalFall(all, crypto(x)).loss / netValue : 0)), ''] });
  return <><h4>If crypto prices fall</h4><p>What you would lose if you did nothing. What you owe in a coin is taken off, because it falls too. In a real crash they fall together.</p>
    <Table name="Losses if crypto prices fall" columns={[{ label: 'What falls' }, { label: 'Worth now', numeric: true }, ...steps.map(x => ({ label: `−${x * 100}%`, numeric: true })), { label: 'First forced sale' }]} rows={rows} /></>;
}
/** Loans against coins that should hold a steady price: a small fall takes a large part of your own money. */
function SmallFalls({ all }: { all: Piece[] }) {
  const list = all.filter(p => p.debt > 0 && p.coins.some(c => c.moves === 'stable')), own = list.reduce((s, p) => s + Math.max(0, p.own), 0), owned = list.reduce((s, p) => s + p.owned, 0), debt = list.reduce((s, p) => s + p.debt, 0);
  if (own < LOSSES.minimumUsd) return null;
  const rows = [0.005, 0.01, 0.02, 0.03, 0.05].map(x => { const t = totalFall(list, (c, owed) => !owed && c.moves === 'stable' ? x : 0); return { key: String(x), cells: [`−${x * 100}%`, loans(t.forcedSales), lost(t.prices), lost(t.sales), lost(t.loss), percent(t.loss / own)] }; });
  return <><h4>If the coins behind your dollar loans fall a little</h4><p>Of every $100 behind these loans, ${Math.round(debt / owned * 100)} is borrowed. A $2 fall comes out of your ${100 - Math.round(debt / owned * 100)}.</p>
    <Table name="Losses if the coins behind dollar loans fall" columns={[{ label: 'All coins fall by' }, { label: 'Forced sales', numeric: true }, { label: 'Lost to prices', numeric: true }, { label: 'Lost to forced sales', numeric: true }, { label: 'Together', numeric: true }, { label: 'Share of your money in them', numeric: true }]} rows={rows} /></>;
}
/** Each loan against its own pool (Manifest rule 37), and how much of the pool's loans is yours (rule 38). */
function LoanRates({ rooms, pools }: { rooms: LoanRoom[]; pools: PoolLoans[] }) {
  if (!rooms.length) return null;
  const unknown = 'Not known', limit = LOSSES.limits, untested = rooms.filter(r => !r.known).length;
  const points = (r: LoanRoom) => r.room === null ? unknown : r.room < 0 ? <span className={`loss-words${r.piece.coins.every(c => c.moves === 'stable') ? ' loss-over' : ''}`}>Already costs more than it earns</span> : `${(r.room * 100).toFixed(1)} points`;
  const days = (r: LoanRoom) => !r.known || r.piece.healthFactor === null || r.piece.earns === null ? unknown : r.days === null ? 'Never' : r.days < limit.daysToReact ? <span className="loss-over">After {daysText(r.days).toLowerCase()}</span> : r.days > 730 ? daysText(r.days) : `After ${daysText(r.days)}`;
  const share = (r: LoanRoom) => { const of = pools.filter(p => p.pieces.includes(r.piece)).sort((a, b) => b.share - a.share)[0]; return !of ? unknown : of.overLimit ? <span className="loss-over">{percent(of.share, 0)}</span> : percent(of.share); };
  const now = (r: LoanRoom) => { const { piece } = r, of = pools.filter(p => p.pieces.includes(piece)).sort((a, b) => b.use - a.use)[0], rate = piece.costs === null || !piece.debt ? unknown : ratePercent(piece.costs / piece.debt); return of ? <Named name={rate} note={`${percent(of.use, 0)} lent out`} /> : rate; };
  return <details className="loss-rates"><summary>If loan rates rise</summary><p>A loan gets dearer as its pool runs empty. This tests each loan with the rate rule of its own pool: the pool fills up today, stays full, and you do nothing. Rates are a year, before rewards.{untested > 0 && ` For ${untested === 1 ? 'one loan' : `${untested} loans`} the rule could not be read.`}</p>
    <Table name="Room for loan rates to rise" columns={[{ label: 'Loan' }, { label: 'You owe', numeric: true }, { label: 'Rate now', numeric: true }, { label: 'Earns or costs a year', numeric: true }, { label: 'The rate can still rise', numeric: true }, { label: 'Rate if its pool fills up', numeric: true }, { label: 'Forced sale then', numeric: true }, { label: 'Your part of the pool’s loans', numeric: true }]}
      rows={rooms.map(r => ({ key: r.piece.id, cells: [<Named name={r.piece.label} note={place(r.piece)} />, whole(r.piece.debt), now(r), r.net === null ? unknown : r.net < 0 ? `−${whole(-r.net)}` : `+${whole(r.net)}`, points(r), r.full ? ratePercent(r.full.now) === ratePercent(r.full.later) ? ratePercent(r.full.now) : <Named name={ratePercent(r.full.now)} note={`${ratePercent(r.full.later)} after ${LOSSES.fullPoolDays} days`} /> : unknown, days(r), share(r)] }))} />
    <p className="loss-note">Your limits: at least {limit.daysToReact} days to a forced sale, and at most {limit.onePoolLoansPercent}% of one pool’s loans. With a large part of a pool, your own steps set its rate.</p></details>;
}
/** Deposits that are lent to others: a pool pays out only what is not lent out at that moment. */
function Lent({ all }: { all: Piece[] }) {
  const rows = all.flatMap(piece => { const lent = piece.coins.filter(c => c.free !== undefined), usd = lent.reduce((s, c) => s + c.usd, 0); return usd < LOSSES.minimumUsd ? [] : [{ piece, usd, free: lent.some(c => c.free === null) ? null : lent.reduce((s, c) => s + c.free!, 0) }]; })
    .sort((a, b) => (a.free === null ? 1 : a.free / a.usd) - (b.free === null ? 1 : b.free / b.usd) || b.usd - a.usd);
  if (!rows.length) return null;
  return <details><summary>If you want your lent money back today</summary><p>A lending pool pays out only what is not lent out at that moment. The rest waits until others repay, which nearly always takes hours or a few days.{rows.some(r => r.piece.debt > 0) && ' Coins that back a loan have to stay until enough of the loan is repaid.'}</p>
    <Table name="Deposits that are lent out" columns={[{ label: 'Deposit' }, { label: 'You put in', numeric: true }, { label: 'Could be out today', numeric: true }]}
      rows={rows.map(({ piece, usd, free }) => ({ key: piece.id, cells: [<Named name={piece.label} note={place(piece)} />, whole(usd), free === null ? 'Not known' : free >= usd * 0.999 ? 'All of it' : <span className={free < usd / 2 ? 'loss-over' : undefined}>{whole(free)}</span>] }))} /></details>;
}
function Behind({ rows, netValue }: { rows: Concentration[]; netValue: number }) {
  const large = rows.filter(r => r.own >= Math.max(LOSSES.minimumUsd, netValue * LOSSES.smallSharePercent / 100)), limit = LOSSES.limits.oneIssuerPercent;
  if (!large.length) return null;
  return <><h4>Who stands behind your money</h4><p>Your own money, with loans taken off, by the company or protocol it depends on. Banks keep one name under {limit}%. Names under {LOSSES.smallSharePercent}% are left out.</p>
    <Table name="Your money by issuer and protocol" columns={[{ label: 'Issuer or protocol' }, { label: 'What stands behind it' }, { label: 'Your money', numeric: true }, { label: 'Share', numeric: true }, { label: 'Lost if it fails', numeric: true }]}
      rows={large.map(r => ({ key: `${r.kind}:${r.name}`, cells: [<Named name={r.name} note={r.kind === 'issuer' ? `Issues ${r.coins.join(', ')}` : 'Protocol'} />, r.kind === 'protocol' ? 'Its contracts hold your money' : r.backing ? BACKED[r.backing] : r.moves === 'BTC' ? 'BTC it holds for you' : r.moves === 'ETH' ? 'ETH it holds or stakes' : 'Not known', whole(r.own), <>{percent(r.share)}{r.overLimit && <small className="loss-over">Over {limit}%</small>}</>, r.kind === 'issuer' && !r.ifBreaks ? 'Not measured' : lost(r.ifBreaks)] }))} /></>;
}
/** The three risk facts of the protocol descriptions, for the names this wallet depends on. */
function Dependence({ rows, netValue }: { rows: Concentration[]; netValue: number }) {
  const named = [...new Set(rows.filter(r => r.own >= Math.max(LOSSES.minimumUsd, netValue * LOSSES.smallSharePercent / 100)).map(r => r.name))].flatMap(name => { const risk = protocolRisk(name); return risk ? [{ name, risk }] : []; });
  if (!named.length) return null;
  const checked = named.map(n => n.risk.checked).sort()[0]!;
  return <details className="loss-facts"><summary>How each of them works, and how you get out</summary>
    <Table name="How each protocol works" columns={[{ label: 'Name' }, { label: 'Who can lose or block your money' }, { label: 'Whose price decides about a loan' }, { label: 'How you get out' }]}
      rows={named.map(({ name, risk }) => ({ key: name, cells: [<Named name={name} note={<a href={risk.evidence[0]} target="_blank" rel="noreferrer" aria-label={`Source for ${name}`}>Source</a>} />, risk.behind, risk.loanPrice ?? 'No loans here', risk.wayOut] }))} />
    <p className="loss-note">From the protocols’ own documents and contracts, checked on {new Date(checked).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}. Rules can change. “Can you get out today?” tests it for your coins now.</p></details>;
}
function Positions({ risks }: { risks: PieceRisk[] }) {
  const large = risks.filter(r => r.piece.own >= LOSSES.minimumUsd), rest = risks.filter(r => r.piece.own < LOSSES.minimumUsd), sum = (f: (r: PieceRisk) => number) => rest.reduce((s, r) => s + f(r), 0);
  const rows = large.map(r => ({ key: r.piece.id, cells: [<Named name={r.piece.label} note={place(r.piece)} />, whole(r.piece.own), lost(r.usual.value), <Named name={lost(r.badCase.loss)} note={r.badCase.loss ? r.badCase.event : 'No bad case known'} />, lost(r.most)] }));
  if (rest.length) rows.push({ key: 'rest', cells: [`${rest.length} smaller ones`, whole(sum(r => r.piece.own)), lost(sum(r => r.usual.value)), <Named name={lost(sum(r => r.badCase.loss))} note="If every bad case happened" />, lost(sum(r => r.most))] });
  return <details><summary>Every position: three numbers</summary><p>A lender can take the collateral of one loan, but not the rest of your wallet. So the most you can lose is your own money in that position.</p>
    <Table name="Possible losses by position" columns={[{ label: 'Position' }, { label: 'Your money', numeric: true }, { label: 'An average year', numeric: true }, { label: 'A bad case', numeric: true }, { label: 'The most', numeric: true }]} rows={rows} /></details>;
}
function Chances() {
  const { coinBreak: b, hack, badMonth, worstMonth, measured, links } = RISK_RATES, range = (r: { low: number; high: number }) => `${r.low}% to ${r.high}%`, falls = (m: typeof badMonth) => `BTC −${m.fallPercent.BTC}%, ETH −${m.fallPercent.ETH}%, others −${m.fallPercent.other}%`;
  // One event proves little: with so few, only the range is shown.
  const chance = (r: typeof b.cash) => r.events < 10 ? range(r) : `${r.percentAYear}%, likely ${range(r)}`, sample = (r: typeof b.cash) => `${r.events} break${r.events === 1 ? '' : 's'} among ${r.coins} coins, ${r.coinYears} coin-years`;
  return <details><summary>Where these chances come from</summary><p>They are averages for a type of coin or protocol, measured on {new Date(measured).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}. They are not a forecast for yours. “Breaks” means: {b.meaning.charAt(0).toLowerCase() + b.meaning.slice(1)}. Holders then lost about {b.lostPercent}%.</p>
    <Table name="Measured chances" columns={[{ label: 'What happens' }, { label: 'Chance in a year' }, { label: 'Sample' }]} rows={[
      { key: 'other', cells: ['A dollar coin not backed by cash breaks', chance(b.other), sample(b.other)] }, { key: 'cash', cells: ['A cash-backed dollar coin breaks', chance(b.cash), sample(b.cash)] },
      { key: 'hack', cells: ['Money in DeFi lost to hacks', `${hack.percentAYear}%, by year ${range(hack)}`, `All hacks from ${hack.years}, after returned money`] },
      { key: 'bad', cells: ['A bad month for crypto', falls(badMonth), badMonth.meaning] }, { key: 'worst', cells: ['Crypto’s worst month', falls(worstMonth), worstMonth.meaning] }]} />
    <p className="loss-note">Calculated from DefiLlama’s data on <a href={links.coins} target="_blank" rel="noreferrer">stablecoins</a>, <a href={links.hacks} target="_blank" rel="noreferrer">hacks</a> and <a href={links.prices} target="_blank" rel="noreferrer">prices</a>. A coin whose backing is not known counts as not backed by cash.</p></details>;
}

/** "What could you lose?" (Manifest, section Risk): possible losses in dollars. None of them enters the statement. */
export function LossView({ portfolio, netValue }: { portfolio: Portfolio; netValue: number | null }) {
  const pendleBases = usePendleBases(portfolio);
  const s = useMemo(() => netValue !== null && netValue > 0 ? lossSummary(portfolio, netValue, pendleBases) : null, [portfolio, netValue, pendleBases]);
  if (!s || !s.pieces.length) return null;
  const all = s.pieces.map(r => r.piece), behind = [...s.issuers, ...s.protocols].sort((a, b) => b.own - a.own), issuer = s.scenarios.find(x => x.name.endsWith(' breaks')), over = [...s.issuers, ...s.protocols].filter(c => c.overLimit), limit = LOSSES.limits;
  const tile = (label: string, value: string, note: string, bad = false) => <div><span>{label}</span><strong className={bad ? 'loss-over' : undefined}>{value}</strong><small>{note}</small></div>;
  const nonCash = s.issuers.some(i => i.ifBreaks && !cashBacked({ coin: '', issuer: i.name, backing: i.backing, moves: 'stable' }));
  return <section className="loss-view" aria-label="What could you lose?">
    <div className="section-label"><h3>What could you lose?</h3></div>
    <p>Possible losses in dollars, beside the risk labels. They are not in your net value or your results, because they have not happened.</p>
    <div className="loss-summary">
      {tile('In an average year', about(s.usual.value), `Likely ${about(s.usual.low)} to ${about(s.usual.high)}, from ${nonCash ? 'broken coins and hacks' : 'hacks'}`)}
      {tile('In a bad month for crypto', whole(s.badMonth.loss), `${percent(s.badMonth.share)} of your net value`, s.badMonth.share * 100 > limit.badMonthPercent)}
      {issuer && tile(`If ${issuer.name}`, whole(issuer.loss), `${percent(issuer.share)} of your net value`)}
      {tile(`Over ${limit.oneIssuerPercent}% in one place`, over.length ? String(over.length) : 'None', over.length ? over.map(c => `${c.name} ${percent(c.share, 0)}`).join(', ') : 'No issuer or protocol holds more')}
    </div>
    {s.unknown > 0 && <p className="notice">{s.unknown === 1 ? 'One position or coin has' : `${s.unknown} positions or coins have`} no readable price or debt, so nothing here covers {s.unknown === 1 ? 'it' : 'them'}.</p>}
    <h4>What if…</h4>
    <Table name="Scenarios" columns={[{ label: 'What happens' }, { label: 'You would lose', numeric: true }, { label: 'Share of your net value', numeric: true }, { label: 'Forced sales', numeric: true }]} rows={s.scenarios.map(x => ({ key: x.name, cells: [<Named name={x.name} note={x.detail} />, lost(x.loss), percent(x.share), loans(x.forcedSales)] }))} />
    <Behind rows={behind} netValue={s.netValue} /><Dependence rows={behind} netValue={s.netValue} />
    <PriceFalls all={all} netValue={s.netValue} /><SmallFalls all={all} /><LoanRates rooms={s.rooms.filter(r => r.piece.debt >= LOSSES.minimumUsd)} pools={s.pools} /><Lent all={all} />
    <Positions risks={s.pieces} /><Chances />
    <p className="loss-note">Falls assume the lender’s price falls with the coin, that each loan is closed in full, and that you do nothing. Many lenders use the issuer’s own value, so for them a write-down is more dangerous than a market dip.</p>
  </section>;
}
