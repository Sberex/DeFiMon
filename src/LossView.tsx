import { useMemo, type ReactNode } from 'react';
import { dayText } from './fixed-term';
import { money } from './history-format';
import { LOSSES, RISK_RATES, cashBacked, betsUsd, daysText, forcedSaleAt, isCrypto, lossSummary, totalFall, untested, type TradingAccount, type Backing, type Concentration, type Fall, type LoanRoom, type Piece, type PieceRisk, type PoolLoans } from './losses';
import { riskLevelBands } from './app-config';
import { riskNames } from './components/institutional/position-rows';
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
const loans = (n: number, trades = false) => n ? `${n} ${trades ? 'position' : 'loan'}${n === 1 ? '' : 's'}` : 'None';

type Held = Piece['coins'][number];
/** What the wallet has in coins that move, and what each move of their prices costs. Rising prices hurt who is short or owes coins. */
function PriceMoves({ all, netValue, up = false }: { all: Piece[]; netValue: number; up?: boolean }) {
  // Shares of companies and metals are here when they are traded. Gold that is only held is not.
  const traded = new Set(all.flatMap(p => p.bets ?? []).filter(b => b.coin.moves === 'commodity').map(b => b.coin.coin)), moves = (c: Held) => isCrypto(c) || c.moves === 'commodity' && traded.has(c.coin), way = up ? -1 : 1, sign = up ? '+' : '−';
  /** Held less owed: a debt in the same coin moves with it. */
  const value = (of: (c: Held) => boolean) => way * all.reduce((s, p) => s + p.coins.reduce((t, c) => t + (of(c) ? c.usd : 0), 0) - p.owed.reduce((t, c) => t + (of(c) ? c.usd : 0), 0) + betsUsd(p, of), 0), total = value(moves);
  const others = [...new Set(all.flatMap(p => [...p.coins, ...p.owed, ...(p.bets ?? []).map(b => b.coin)]).filter(c => moves(c) && c.moves !== 'BTC' && c.moves !== 'ETH').map(c => c.coin))].map(coin => ({ name: coin, is: (c: Held) => moves(c) && c.moves !== 'BTC' && c.moves !== 'ETH' && c.coin === coin }));
  const lines = [{ name: 'BTC', is: (c: Held) => c.moves === 'BTC' }, { name: 'ETH', is: (c: Held) => c.moves === 'ETH' }, ...others].map(l => ({ ...l, usd: value(l.is) })).filter(l => l.usd >= Math.max(LOSSES.minimumUsd, Math.abs(total) / 100, netValue / 100)).sort((a, b) => b.usd - a.usd);
  if (!lines.length) return null;
  const shown = lines.slice(0, LOSSES.mostPriceLines), rest = lines.length - shown.length, together = total >= Math.max(LOSSES.minimumUsd, netValue / 100), steps = [0.1, 0.2, 0.3, 0.5], move = (is: (c: Held) => boolean, x: number): Fall => c => is(c) ? way * x : 0;
  const sale = (is: (c: Held) => boolean) => { const at = forcedSaleAt(all, is, up), unread = all.some(p => untested(p) && (up ? p.owed : p.coins).some(is)); return at ? <Named name={`${up ? 'Rises' : 'Falls'} ${percent(at.fall, 0)}`} note={at.piece.label} /> : unread ? 'Not known' : 'None'; };
  const row = (name: string, is: (c: Held) => boolean, usd: number) => ({ key: name, cells: [name, whole(usd), ...steps.map(x => lost(totalFall(all, move(is, x)).loss)), sale(is)] });
  const rows = shown.map(l => row(l.name, l.is, l.usd)); if (lines.length > 1 && together) rows.push(row('All of them together', moves, total));
  if (together) rows.push({ key: 'share', cells: ['Share of your net value', '', ...steps.map(x => percent(netValue > 0 ? totalFall(all, move(moves, x)).loss / netValue : 0)), ''] });
  const what = traded.size ? 'prices' : 'crypto prices', title = `If ${what} ${up ? 'rise' : 'fall'}`;
  return <><h4>{title}</h4><p>{up ? 'A short trade loses when prices rise, and so does a loan in a coin that rises. This is what you would lose if you did nothing.' : 'What you would lose if you did nothing. What you owe in a coin is taken off, because it falls too. In a real crash they fall together.'}{rest > 0 && ` ${rest} smaller ${rest === 1 ? 'one is' : 'ones are'} only in the last lines.`}</p>
    <Table name={`Losses i${title.slice(1)}`} columns={[{ label: up ? 'What rises' : 'What falls' }, { label: up ? 'You are short' : 'Worth now', numeric: true }, ...steps.map(x => ({ label: `${sign}${x * 100}%`, numeric: true })), { label: 'First forced sale' }]} rows={rows} /></>;
}
/** Every account that trades with margin: how far all prices can move before the exchange closes trades by force. */
function TradingAccounts({ accounts }: { accounts: TradingAccount[] }) {
  if (!accounts.length) return null;
  const far = (a: TradingAccount) => {
    const moves = [a.falls !== null && `fall ${percent(a.falls)}`, a.rises !== null && `rise ${percent(a.rises)}`].filter(Boolean);
    return a.label === 'unknown' ? 'Not known' : a.label === 'liquidatable' ? 'Now' : a.swaps && !moves.length ? 'By rates, not by prices' : moves.length ? `Prices ${moves.join(' or ')}` : 'Not by a common move';
  };
  return <><h4>Your trading accounts</h4><p>An exchange closes trades by force when the money behind them gets too small. For that all prices have to move together this far. The limits are those of a health factor: under {percent(1 - 1 / riskLevelBands.standard.highBelow)} is high risk, under {percent(1 - 1 / riskLevelBands.standard.watchBelow)} is watch.</p>
    <Table name="Trading accounts" columns={[{ label: 'Account' }, { label: 'Your money', numeric: true }, { label: 'On rising prices', numeric: true }, { label: 'On falling prices', numeric: true }, { label: 'Forced close' }, { label: 'If every trade goes wrong at once', numeric: true }, { label: 'Risk' }]}
      rows={accounts.map(a => ({ key: a.id, cells: [<Named name={a.name} note={a.note} />, whole(a.own), whole(a.longs), <Named name={whole(a.shorts)} note={a.swaps && !(a.longs + a.shorts) ? `Rate swaps on ${whole(a.swaps.usd)}` : a.own > 0 ? `Together ${((a.longs + a.shorts) / a.own).toFixed(1)} times your money` : ''} />, far(a), a.swaps && a.swaps.used !== null ? `They need ${percent(a.swaps.used)} of the money` : a.allWrong === null ? 'Not known' : `After ${percent(a.allWrong)}`, <span className={a.label === 'high' || a.label === 'liquidatable' ? 'loss-over' : undefined}>{riskNames[a.label]}</span>] }))} />
    {accounts.some(a => a.longs > 0 && a.shorts > 0) && <p className="loss-note">Longs and shorts protect each other only while their prices move together. The column before the last shows how thin the account is when they do not.</p>}</>;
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
  const points = (r: LoanRoom) => r.piece.term ? 'It can’t' : r.room === null ? unknown : r.room < 0 ? <span className={`loss-words${r.piece.coins.every(c => c.moves === 'stable') ? ' loss-over' : ''}`}>Already costs more than it earns</span> : `${(r.room * 100).toFixed(1)} points`;
  const days = (r: LoanRoom) => !r.known || r.piece.healthFactor === null || r.piece.earns === null ? unknown : r.days === null ? 'Never' : r.days < limit.daysToReact ? <span className="loss-over">After {daysText(r.days).toLowerCase()}</span> : r.days > 730 ? daysText(r.days) : `After ${daysText(r.days)}`;
  const share = (r: LoanRoom) => { const of = pools.filter(p => p.pieces.includes(r.piece)).sort((a, b) => b.share - a.share)[0]; return r.piece.term || r.piece.debtLimit ? 'No shared pool' : !of ? unknown : <Named name={of.overLimit ? <span className="loss-over">{percent(of.share, 0)}</span> : percent(of.share)} note={`Pool ${percent(of.use, 0)} lent out`} />; };
  const now = ({ piece }: LoanRoom) => <Named name={piece.costs === null || !piece.debt ? unknown : ratePercent(piece.costs / piece.debt)} note={piece.term ? `Fixed until ${dayText(piece.term.endsAt)}` : `${piece.monthRate == null ? unknown : ratePercent(piece.monthRate)} over 30 days`} />;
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
  return <details><summary>If you want your lent money back today</summary><p>A lending pool pays out only what is not lent out at that moment. The rest waits until others repay, which nearly always takes hours or a few days.{rows.some(r => r.piece.term) && ' Money lent until a fixed day comes back on that day, unless somebody buys the claim before.'}{rows.some(r => r.piece.debt > 0) && ' Coins that back a loan have to stay until enough of the loan is repaid.'}</p>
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
  const unread = all.filter(untested).length, nonCash = s.issuers.some(i => i.ifBreaks && !cashBacked({ coin: '', issuer: i.name, backing: i.backing, moves: 'stable' }));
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
    <Table name="Scenarios" columns={[{ label: 'What happens' }, { label: 'You would lose', numeric: true }, { label: 'Share of your net value', numeric: true }, { label: 'Forced sales', numeric: true }]} rows={s.scenarios.map(x => ({ key: x.name, cells: [<Named name={x.name} note={x.detail} />, lost(x.loss), percent(x.share), loans(x.forcedSales, all.some(p => p.bets?.length))] }))} />
    <Behind rows={behind} netValue={s.netValue} /><Dependence rows={behind} netValue={s.netValue} />
    <TradingAccounts accounts={s.accounts} /><PriceMoves all={all} netValue={s.netValue} /><PriceMoves all={all} netValue={s.netValue} up /><SmallFalls all={all} /><LoanRates rooms={s.rooms.filter(r => r.piece.debt >= LOSSES.minimumUsd)} pools={s.pools} /><Lent all={all} />
    <Positions risks={s.pieces} /><Chances />
    <p className="loss-note">Falls assume that the lender’s price falls with the coin and that you do nothing. A forced sale closes as much of the loan, and costs as much, as that lender’s own rules say. Where they could not be read, it closes the whole loan and costs {LOSSES.forcedSalePercent}% of it.{unread > 0 && ` For ${unread === 1 ? 'one loan' : `${unread} loans`} the distance to a forced sale could not be read, so none is counted.`} Many lenders use the issuer’s own value, so for them a write-down is more dangerous than a market dip.</p>
  </section>;
}
