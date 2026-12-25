import { useState } from 'react';
import { largePart } from './bad-day';
import { usd } from './components/institutional/position-rows';
import { closeAt, exchangeCompanies, exchangeLogo, exchangeNames, exchangeRooms, exchangeTotals, poolsOnly, tradeRoom, type ExchangeAccount, type ExchangeId, type ExchangeResult, type ExchangeShare, type ExchangeTrade } from './exchanges';
import { amount, ApartNote, day, percent, price, Table } from './Hyperliquid';
import { MerklNow } from './Pools';
import { ProtocolLogo } from './ProtocolLogo';
import config from '../config/config.json' with { type: 'json' };
/** Every exchange in the common form (src/exchanges.ts) gets the same card. */
const SMALL_USD = 0.01, ROWS = config.exchanges.mostTradeRows;
const plus = (n: number) => `${n > 0 ? '+' : ''}${usd(n)}`, away = (room: number) => room >= 1 ? `${Math.round(room * 100).toLocaleString('en-US')}% away` : `${percent(room)} away`;

/** A long list starts with its largest rows. */
function useLargest<T>(list: T[], what: string) {
  const [all, setAll] = useState(false), more = list.length > ROWS;
  return { shown: all ? list : list.slice(0, ROWS), button: more && <button type="button" className="text-button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Show the ${ROWS} largest` : `Show all ${list.length} ${what}`}</button> };
}
/** The money behind a trade that is its own, with what the trade made or lost. */
const ownMargin = (t: ExchangeTrade) => t.isolatedUsd === null ? null : t.margin ? `Worth ${usd(t.isolatedUsd)} with its ${usd(t.margin.usd)} in ${t.margin.symbol}` : `Own margin ${usd(t.isolatedUsd)}`;
const funding = (t: ExchangeTrade) => <>{t.fundingUsd === null ? 'Not given' : `${plus(t.fundingUsd)} ${t.fundingWaits ? 'not settled yet' : 'since opened'}`}<small>{t.fundingApr === null ? 'Current rate unavailable' : t.fundingApr === 0 ? 'Nothing now' : `Now ${t.fundingApr < 0 ? 'pays' : 'receives'} ${percent(Math.abs(t.fundingApr))} a year`}</small>{t.fundingWaits && <small>With the fee for borrowing</small>}</>;

function Trades({ trades, account: a, company }: { trades: ExchangeTrade[]; account: ExchangeAccount; company: string }) {
  const { shown, button } = useLargest(trades, 'positions');
  return <><Table name="Open positions" place={company} wide head={['Market', 'Size', 'Entry price', 'Price now', 'Forced closing price', 'Unrealized P&L', 'Funding']}>
    {shown.map(t => { const close = closeAt(a, t), room = tradeRoom({ ...t, closePrice: close?.price ?? null }), far = !!close && !close.own && room !== null && (room > 10 || t.side === 'long' && room > .99); return <tr key={t.id}>
      <td><strong>{t.market}</strong><small>{t.side === 'long' ? 'Long' : 'Short'}{t.leverage !== null && ` · ${Number(t.leverage.toFixed(1))}×`}{t.isolatedUsd !== null && ' · isolated'}</small></td>
      <td>{amount(t.size)}<small>{usd(t.sizeUsd)}</small>{largePart(t.sizeUsd, t.facts) !== null && <small className="market-note">Large for this market</small>}</td><td>{t.entryPrice === null ? 'Unavailable' : price(t.entryPrice)}</td><td>{price(t.markPrice)}<ApartNote facts={t.facts} /></td>
      <td>{far ? <>Far away<small>This price alone can hardly do it</small></> : <>{price(close?.price ?? null)}{room !== null && <small>{away(room)}</small>}{close && !close.own && <small>Worked out by DeFiMon</small>}</>}</td>
      <td>{t.priceUsd === null ? plus(t.valueUsd) : plus(t.priceUsd)}{t.isolatedUsd !== null && <small>{ownMargin(t)}</small>}{!!t.closingCostUsd && t.closingCostUsd >= SMALL_USD && <small>Closing it now costs about {usd(t.closingCostUsd)}</small>}</td>
      <td>{funding(t)}</td>
    </tr>; })}
  </Table>{button}</>;
}

/** One side pays a fixed rate, the other a rate that changes. Prices don't matter, so the rates stand where the prices are elsewhere. */
function Swaps({ trades, company }: { trades: ExchangeTrade[]; company: string }) {
  const { shown, button } = useLargest(trades, 'rate swaps'), rate = (n: number | null) => n === null ? 'Not given' : percent(n, true);
  const far = (closes: number, now: number | null) => Math.abs(closes) > 10 ? 'Far away' : `When the market’s rate ${now !== null && closes < now ? 'falls' : 'rises'} to ${rate(closes)}`;
  return <><Table name="Rate swaps" place={company} wide head={['Market', 'Size', 'Pays a year', 'Receives a year', 'Ends', 'Forced close', 'Value now']}>
    {shown.map(t => { const s = t.swap!, fixed = <>{rate(s.fixed)}<small>Fixed. The market asks {rate(s.now)} now</small></>, floating = <>{rate(s.floating)}<small>Changes. This is the rate now</small></>, long = t.side === 'long'; return <tr key={t.id}>
      <td><strong>{t.market}</strong><small>{long ? 'Long: pays the fixed rate' : 'Short: receives the fixed rate'}</small></td><td>{amount(t.size)} {s.sizeCoin}<small>{usd(t.sizeUsd)}</small></td>
      <td>{long ? fixed : floating}</td><td>{long ? floating : fixed}</td><td>{s.ends === null ? 'Not given' : day(s.ends)}</td><td>{s.closes === null ? 'Not given' : far(s.closes, s.now)}</td>
      <td>{plus(t.valueUsd)}{t.priceUsd !== null && <small>Unrealized P&L {plus(t.priceUsd)}</small>}{t.fundingUsd !== null && <small>Settled so far {plus(t.fundingUsd)}</small>}</td>
    </tr>; })}
  </Table>{button}</>;
}

/** Exchanges that leave the profit of closed trades in a position until it is moved to the coins. */
const closedInside = (id: ExchangeId) => id === 'risex' || id === 'nado';

function Account({ account: a, result: r, risk }: { account: ExchangeAccount; result: ExchangeResult; risk: boolean }) {
  const company = exchangeCompanies[r.exchange], coins = a.coins.filter(c => c.valueUsd === null || Math.abs(c.valueUsd) >= SMALL_USD), hidden = a.coins.length - coins.length, trades = a.trades.filter(t => !t.swap), swaps = a.trades.filter(t => t.swap), used = exchangeRooms(a).used, apart = a.trades.some(t => t.isolatedUsd !== null && !t.margin);
  const where = (backs: number, stable: boolean, held: number, note?: string) => note ? note : !a.trades.length ? null : held < 0 ? 'Loan from the exchange' : backs <= 0 ? 'Does not back the positions' : backs > 0.995 || stable ? 'Backs the positions' : `Backs the positions with ${Math.round(backs * 100)}% of its value`;
  return <div className="position hyperliquid-account">
    <div className="position-title"><div className="position-identity"><h3>{a.name ?? 'Main account'}</h3></div><strong>{usd(Math.max(0, a.equityUsd))}</strong></div>
    {a.equityUsd < 0 && <p className="notice protocol-warning">This account owes {usd(-a.equityUsd)} more than it holds. It counts as zero, because nobody can ask the owner for more than the account holds.</p>}
    {!risk && a.month && <p className="hyperliquid-account-note">Trading, last {a.month.days} days: <strong>{plus(a.month.resultUsd)}</strong> after fees and funding{Math.abs(a.month.movedUsd) >= 1 && `, and ${usd(Math.abs(a.month.movedUsd))} net ${a.month.movedUsd > 0 ? 'moved in' : 'moved out'}`}.</p>}
    {typeof used === 'number' && <p className="hyperliquid-account-note">The rate swaps need <strong>{percent(used)}</strong> of this money. At 100% {company} closes them by force.</p>}
    {!risk && Math.abs(a.waitingUsd) >= SMALL_USD && <p className="hyperliquid-account-note">{r.exchange === 'gmx' ? 'Funding that is ready to collect' : 'Funding that is not booked yet'}: {plus(a.waitingUsd)}. It is part of the value above{a.ownTotalUsd !== null && Math.abs(a.equityUsd - a.ownTotalUsd) > Math.abs(a.waitingUsd) / 2 && `, while ${company}’s own total of ${usd(a.ownTotalUsd)} leaves it out`}.</p>}
    {trades.length > 0 && <Trades trades={trades} account={a} company={company} />}{swaps.length > 0 && <Swaps trades={swaps} company={company} />}
    {!risk && coins.length > 0 && <Table name="Coins" place={company} head={['Coin', 'Amount', 'Value']}>
      {coins.map((c, i) => <tr key={`${c.symbol}:${i}`}><td><strong>{c.symbol}</strong><small>{where(c.backs, c.stable, c.amount, c.note)}</small></td><td>{amount(c.amount)}</td><td>{usd(c.valueUsd)}</td></tr>)}
      {a.trades.length > 0 && <tr><td><strong>{trades.length ? 'Open positions' : 'Rate swaps'}</strong><small>{!trades.length ? 'Their value now' : a.trades.some(t => t.margin) ? 'Unrealized P&L less funding and fees that wait' : closedInside(r.exchange) ? 'Unrealized P&L, with closed profit and funding that wait in them' : `Unrealized P&L${apart ? ' and own margin' : ''}`}</small></td><td>—</td><td>{plus(a.trades.reduce((s, t) => s + t.valueUsd, 0))}</td></tr>}
    </Table>}
    {!risk && hidden > 0 && <p className="hyperliquid-account-note">{hidden} balance{hidden === 1 ? '' : 's'} under $0.01 not listed.</p>}
  </div>;
}

function Shares({ shares, company }: { shares: ExchangeShare[]; company: string }) {
  const { shown, button } = useLargest(shares, 'shares'), held = (s: ExchangeShare) => { const all = (s.holds ?? []).reduce((n, h) => n + h.usd, 0), most = [...s.holds ?? []].sort((x, y) => y.usd - x.usd); return most.length < 2 || !(all > 0) ? null : `Holds ${most.slice(0, 3).map(h => `${h.symbol} ${Math.round(h.usd / all * 100)}%`).join(', ')}${most.length > 3 ? ` and ${most.length - 3} more` : ''}`; };
  return <><Table name="Pools, vaults and staking" place={company} wide head={['Name', 'Amount', 'Value', 'Paid in', 'Result', 'Getting it back']}>
    {shown.map(s => <tr key={s.id}>
      <td><strong>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.name} ↗</a> : s.name}</strong>{s.bet && <small>{s.bet.side === 'long' ? 'Long' : 'Short'} {s.bet.coin}, {usd(s.bet.sizeUsd)}{s.bet.room !== null && `. Forced close ${away(s.bet.room)}`}</small>}{held(s) && <small>{held(s)}</small>}{s.notes.map(n => <small key={n}>{n}</small>)}</td>
      <td>{amount(s.amount)} {s.symbol}</td><td>{usd(s.valueUsd)}</td><td>{s.paidUsd === null ? 'Not given' : usd(s.paidUsd)}</td><td>{s.resultUsd === null ? 'Not given' : <>{plus(s.resultUsd)}{!!s.paidUsd && <small>{percent(s.resultUsd / s.paidUsd, true)}</small>}</>}<MerklNow position={s} /></td>
      <td>{s.freeOn === null ? s.wayOut : `Free on ${day(s.freeOn)}`}</td></tr>)}
  </Table>{button}</>;
}
/** Read from contracts: the exchange never learns the address. The others are asked at their public service. */
const contracts: Partial<Record<ExchangeId, string>> = { gmx: 'on Arbitrum and Avalanche', veranta: 'on Base', gains: 'on Arbitrum, Base and Polygon', ostium: 'on Arbitrum' };
/** Why and when positions are closed by force, where they do not simply share one account. */
const closing: Partial<Record<ExchangeId, string>> = {
  gmx: 'GMX closes a position by force when its own money no longer covers its limit. Each position is closed alone. Where that money is BTC or ETH, it falls together with prices.', veranta: 'Veranta closes a position by force when most of its own money is lost. Each position is closed alone.',
  boros: 'Rate swaps are closed by force when the money behind them no longer covers their limit. Rates bring that nearer, prices don’t: the money and the swaps are counted in the same coin.',
  polymarket: 'Polymarket closes positions by force when the money behind them no longer covers its limit. It doesn’t say which positions have money of their own, so DeFiMon takes all money to stand behind all of them. A position with money of its own closes sooner than shown here.',
};

function Card({ result: r, risk }: { result: ExchangeResult; risk: boolean }) {
  const name = exchangeNames[r.exchange], company = exchangeCompanies[r.exchange], t = exchangeTotals([r]), accounts = r.accounts.filter(a => !risk || a.trades.length > 0), bets = risk ? r.shares.filter(s => s.bet) : r.shares, merkl = r.shares.some(s => s.merkl) ? ', but what Merkl pays for them is' : '';
  if (!accounts.length && !bets.length && (risk || !r.warnings.length)) return null;
  const parts: [string, number][] = [['Trading accounts', t.accountsUsd], ['Pools, vaults and staking', t.sharesUsd]];
  return <section aria-label={name} className="protocol hyperliquid">
    <div className="protocol-heading"><div className="protocol-name"><ProtocolLogo id={exchangeLogo(r.exchange)} name={company} /><div><h3><a href={r.url} target="_blank" rel="noreferrer">{name} ↗</a></h3><small>{r.exchange === 'boros' ? risk ? 'Rate swaps' : 'Rate swaps, the money behind them and pools' : risk ? 'Open positions' : poolsOnly(r.exchange) ? 'Pool shares only. Trading positions are not covered' : 'Trading positions, coins, pools, vaults and staking'}</small></div></div><span className={`status ${r.status}`}>{r.status === 'ok' ? 'Checked' : 'Partially checked'}</span></div>
    {(accounts.length > 0 || bets.length > 0) && <div className="protocol-interest"><div className="protocol-interest-totals">
      {!risk && <strong>Net value {usd(t.valueUsd)}</strong>}
      {!risk && parts.every(([, v]) => v >= SMALL_USD) && parts.map(([part, v]) => <span key={part}>{part} {usd(v)}</span>)}
      {t.positions > 0 && <span>{t.positions} open position{t.positions === 1 ? '' : 's'}: long {usd(t.longsUsd)}, short {usd(t.shortsUsd)}</span>}{t.swaps > 0 && <span>{t.swaps} rate swap{t.swaps === 1 ? '' : 's'} on {usd(t.swapsUsd)}</span>}
      {t.positions + t.swaps > 0 && <><span>Unrealized P&L {plus(r.accounts.reduce((s, a) => s + a.trades.reduce((n, x) => n + (x.priceUsd ?? x.valueUsd), 0), 0))}</span></>}
    </div>{poolsOnly(r.exchange) ? <p>What a pool earns raises the price of its shares. It is not in Monthly NPL{merkl}.</p> : <p>{risk ? closing[r.exchange] ?? `${company} closes positions by force when the money behind them no longer covers its limit. Positions that share their money are closed together, so the price moves with the rest of the account.` : `The size of a ${r.exchange === 'boros' ? 'rate swap' : 'position'} is not your money: only its unrealized P&L counts in Net value. Trading results, funding, pool results and staking rewards are not in Monthly NPL${merkl}.`}</p>}</div>}
    {r.warnings.map(w => <p key={w} className="notice protocol-warning">{w}</p>)}
    {accounts.map(a => <Account key={a.id} account={a} result={r} risk={risk} />)}
    {bets.length > 0 && <div className="position hyperliquid-account"><Shares shares={bets} company={company} /></div>}
    {!risk && (accounts.length > 0 || bets.length > 0) && <details className="wallet-coverage"><summary>How these figures work</summary>
      <p>Read from {company}’s {contracts[r.exchange] ? `contracts ${contracts[r.exchange]}` : 'public service'} at {new Date(r.updatedAt).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC. {contracts[r.exchange] ? `${company} does not learn which address was looked at.` : 'It always answers with the current state, so these figures are not tied to a block.'}</p>
      {!poolsOnly(r.exchange) && <p>Net value is the coins less loans, plus the unrealized P&L at the exchange’s mark price, plus funding that is not booked yet. Dollar coins count at their market price, which is looked up and never taken as $1.</p>}
      {(r.exchange === 'lighter' || r.exchange === 'lighter-robinhood') && <p>The trading account is compared with Lighter’s own total. That total leaves out pool shares, staked LIT and coins that back no positions, so they are added here. A pool share is worth its part of the pool’s trading account and coins.</p>}
      {r.exchange === 'aster' && <><p>Aster gives no total to compare with, no funding paid and no history. It doesn’t say either which positions have their own margin, so DeFiMon treats all margin coins as backing all positions. The forced closing price is worked out from Aster’s published limits.</p><p>Vouchers for fees (AFEE, BONUSUSD) are not counted, because they cannot be taken out.</p><p>ALP is a pool of Aster on BNB Chain. It is read from the contracts and counts at their own price, also when it is staked.</p></>}
      {r.exchange === 'gmx' && <><p>Every position has money of its own. It is worth that money plus its unrealized P&L, less the funding and the fee for borrowing that wait. Coins count at the lower of GMX’s two prices. What closing costs stands beside the position and is not taken off. GMX names no forced closing price, so DeFiMon works it out from the limits in the contracts.</p><p>GMX collects the rewards of staked GMX and pays them only when GMX costs $90, so they are not counted. Money that waits in open orders is not covered.</p></>}
      {r.exchange === 'boros' && <p>Each coin has an account of its own, and the swaps in it are counted in that coin. A swap is worth what Boros counts for it at today’s market rate, and each account is compared with Boros’s own total. Boros lists only the first account of a wallet, so others are not covered.</p>}
      {r.exchange === 'veranta' && <p>The price is the last one that Veranta wrote into its contract. For crypto it is a few minutes old. For shares, metals and currencies it is the last price of the day while their markets are closed. The forced closing price is the contract’s own. avUSDC counts at its full price, and taking it out costs the fee shown beside it. Staked AVNT is not covered.</p>}
      {r.exchange === 'risex' && <p>The account is compared with RISEx’s own total. The profit of closed trades can wait inside a position, so what a position is worth can differ from its unrealized P&L. The forced closing price is RISEx’s own.</p>}
      {r.exchange === 'nado' && <p>Nado counts everything in USDT0, and each account is compared with Nado’s own total. The profit of closed trades can wait inside a position, so what a position is worth can differ from its unrealized P&L. NLP is Nado’s own pool. It is a coin of the account and counts once. The forced closing price is worked out from Nado’s limits for each coin and market.</p>}
      {r.exchange === 'polymarket' && <p>Polymarket shows only the account’s total and its open positions. So the money beside the positions is that total less their unrealized P&L, there is nothing to compare it with, and funding paid so far is not given. The forced closing price is worked out from the limit of each market. Bets on Polymarket are not covered.</p>}
      {r.exchange === 'gains' && <p>A share counts at the pool’s own price, which is set anew about every 3 days. If traders have won since then, the next price is lower. A locked deposit counts in full. DeFiMon does not read trading positions on Gains.</p>}
      {r.exchange === 'ostium' && <p>OLP counts at the pool’s own price, which is set once a day. In July 2026 thieves took $23.75 million from the pool, and the price holds that loss. DeFiMon does not read trading positions on Ostium.</p>}
      {r.exchange === 'arcus' && <p>Arcus gives no forced closing price, so DeFiMon works it out from the published limit of each market. A pToken is worth its part of the account that trades for it now. The token contract’s own figure stands still between deposits and can be more than 10% off.</p>}
    </details>}
  </section>;
}

export function ExchangesView({ results, risk = false }: { results?: ExchangeResult[]; risk?: boolean }) {
  const all = results ?? [], unread = all.filter(r => r.status === 'error');
  return <>{all.filter(r => r.status !== 'error').map(r => <Card key={r.exchange} result={r} risk={risk} />)}
    {!risk && unread.length > 0 && <p className="notice">{unread.map(r => exchangeNames[r.exchange]).join(', ')} did not answer. What this wallet has there is not in Net value. Refresh to try again.</p>}</>;
}
