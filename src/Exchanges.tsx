import { useState } from 'react';
import { usd } from './components/institutional/position-rows';
import { closeAt, exchangeCompanies, exchangeLogo, exchangeNames, exchangeTotals, tradeRoom, type ExchangeAccount, type ExchangeResult, type ExchangeShare } from './exchanges';
import { amount, day, percent, price, Table } from './Hyperliquid';
import { ProtocolLogo } from './ProtocolLogo';
import config from '../config/config.json' with { type: 'json' };
/** Every exchange in the common form (src/exchanges.ts) gets the same card. */
const SMALL_USD = 0.01, ROWS = config.exchanges.mostTradeRows;
const plus = (n: number) => `${n > 0 ? '+' : ''}${usd(n)}`, away = (room: number) => room >= 1 ? `${Math.round(room * 100).toLocaleString('en-US')}% away` : `${percent(room)} away`;

function Trades({ account: a, company }: { account: ExchangeAccount; company: string }) {
  const [all, setAll] = useState(false), shown = all ? a.trades : a.trades.slice(0, ROWS), more = a.trades.length - ROWS;
  return <><Table name="Open positions" place={company} wide head={['Market', 'Size', 'Entry price', 'Price now', 'Forced closing price', 'Unrealized P&L', 'Funding']}>
    {shown.map(t => { const close = closeAt(a, t), room = tradeRoom({ ...t, closePrice: close?.price ?? null }); return <tr key={t.id}>
      <td><strong>{t.market}</strong><small>{t.side === 'long' ? 'Long' : 'Short'}{t.leverage !== null && ` · ${Number(t.leverage.toFixed(1))}×`}{t.isolatedUsd !== null && ' · isolated'}</small></td>
      <td>{amount(t.size)}<small>{usd(t.sizeUsd)}</small></td><td>{t.entryPrice === null ? 'Unavailable' : price(t.entryPrice)}</td><td>{price(t.markPrice)}</td>
      <td>{price(close?.price ?? null)}{room !== null && <small>{away(room)}</small>}{close && !close.own && <small>Worked out by DeFiMon</small>}</td>
      <td>{t.priceUsd === null ? plus(t.valueUsd) : plus(t.priceUsd)}{t.isolatedUsd !== null && <small>Own margin {usd(t.isolatedUsd)}</small>}</td>
      <td>{t.fundingUsd === null ? 'Not given' : `${plus(t.fundingUsd)} since opened`}<small>{t.fundingApr === null ? 'Current rate unavailable' : t.fundingApr === 0 ? 'Nothing now' : `Now ${t.fundingApr < 0 ? 'pays' : 'receives'} ${percent(Math.abs(t.fundingApr))} a year`}</small></td>
    </tr>; })}
  </Table>{more > 0 && <button type="button" className="text-button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Show the ${ROWS} largest` : `Show all ${a.trades.length} positions`}</button>}</>;
}

function Account({ account: a, result: r, risk }: { account: ExchangeAccount; result: ExchangeResult; risk: boolean }) {
  const company = exchangeCompanies[r.exchange], coins = a.coins.filter(c => c.valueUsd === null || Math.abs(c.valueUsd) >= SMALL_USD), hidden = a.coins.length - coins.length;
  const where = (backs: number, stable: boolean, held: number) => !a.trades.length ? null : held < 0 ? 'Loan from the exchange' : backs <= 0 ? 'Does not back the positions' : backs > 0.995 || stable ? 'Backs the positions' : `Backs the positions with ${Math.round(backs * 100)}% of its value`;
  return <div className="position hyperliquid-account">
    <div className="position-title"><div className="position-identity"><h3>{a.name ?? 'Main account'}</h3></div><strong>{usd(Math.max(0, a.equityUsd))}</strong></div>
    {a.equityUsd < 0 && <p className="notice protocol-warning">This account owes {usd(-a.equityUsd)} more than it holds. It counts as zero, because nobody can ask the owner for more than the account holds.</p>}
    {!risk && a.month && <p className="hyperliquid-account-note">Trading, last {a.month.days} days: <strong>{plus(a.month.resultUsd)}</strong> after fees and funding{Math.abs(a.month.movedUsd) >= 1 && `, and ${usd(Math.abs(a.month.movedUsd))} net ${a.month.movedUsd > 0 ? 'moved in' : 'moved out'}`}.</p>}
    {!risk && Math.abs(a.waitingUsd) >= SMALL_USD && <p className="hyperliquid-account-note">Funding that is not booked yet: {plus(a.waitingUsd)}. It is part of the value above{a.ownTotalUsd !== null && `, while ${company}’s own total of ${usd(a.ownTotalUsd)} leaves it out`}.</p>}
    {a.trades.length > 0 && <Trades account={a} company={company} />}
    {!risk && coins.length > 0 && <Table name="Coins" place={company} head={['Coin', 'Amount', 'Value']}>
      {coins.map((c, i) => <tr key={`${c.symbol}:${i}`}><td><strong>{c.symbol}</strong><small>{where(c.backs, c.stable, c.amount)}</small></td><td>{amount(c.amount)}</td><td>{usd(c.valueUsd)}</td></tr>)}
      {a.trades.length > 0 && <tr><td><strong>Open positions</strong><small>Unrealized P&L{a.trades.some(t => t.isolatedUsd !== null) && ' and own margin'}</small></td><td>—</td><td>{plus(a.trades.reduce((s, t) => s + t.valueUsd, 0))}</td></tr>}
    </Table>}
    {!risk && hidden > 0 && <p className="hyperliquid-account-note">{hidden} balance{hidden === 1 ? '' : 's'} under $0.01 not listed.</p>}
  </div>;
}

function Shares({ shares, company }: { shares: ExchangeShare[]; company: string }) {
  return <Table name="Pools, vaults and staking" place={company} wide head={['Name', 'Amount', 'Value', 'Paid in', 'Result', 'Getting it back']}>
    {shares.map(s => <tr key={s.id}>
      <td><strong>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.name} ↗</a> : s.name}</strong>{s.bet && <small>{s.bet.side === 'long' ? 'Long' : 'Short'} {s.bet.coin}, {usd(s.bet.sizeUsd)}{s.bet.room !== null && `. Forced close ${away(s.bet.room)}`}</small>}{s.notes.map(n => <small key={n}>{n}</small>)}</td>
      <td>{amount(s.amount)} {s.symbol}</td><td>{usd(s.valueUsd)}</td><td>{s.paidUsd === null ? 'Not given' : usd(s.paidUsd)}</td><td>{s.resultUsd === null ? 'Not given' : <>{plus(s.resultUsd)}{!!s.paidUsd && <small>{percent(s.resultUsd / s.paidUsd, true)}</small>}</>}</td>
      <td>{s.freeOn === null ? s.wayOut : `Free on ${day(s.freeOn)}`}</td></tr>)}
  </Table>;
}

function Card({ result: r, risk }: { result: ExchangeResult; risk: boolean }) {
  const name = exchangeNames[r.exchange], company = exchangeCompanies[r.exchange], t = exchangeTotals([r]), accounts = r.accounts.filter(a => !risk || a.trades.length > 0), bets = risk ? r.shares.filter(s => s.bet) : r.shares;
  if (!accounts.length && !bets.length && (risk || !r.warnings.length)) return null;
  const parts: [string, number][] = [['Trading accounts', t.accountsUsd], ['Pools, vaults and staking', t.sharesUsd]];
  return <section aria-label={name} className="protocol hyperliquid">
    <div className="protocol-heading"><div className="protocol-name"><ProtocolLogo id={exchangeLogo(r.exchange)} name={company} /><div><h3><a href={r.url} target="_blank" rel="noreferrer">{name} ↗</a></h3><small>{risk ? 'Open positions' : 'Trading positions, coins, pools, vaults and staking'}</small></div></div><span className={`status ${r.status}`}>{r.status === 'ok' ? 'Checked' : 'Partially checked'}</span></div>
    {(accounts.length > 0 || bets.length > 0) && <div className="protocol-interest"><div className="protocol-interest-totals">
      {!risk && <strong>Net value {usd(t.valueUsd)}</strong>}
      {!risk && parts.every(([, v]) => v >= SMALL_USD) && parts.map(([part, v]) => <span key={part}>{part} {usd(v)}</span>)}
      {t.positions > 0 && <><span>{t.positions} open position{t.positions === 1 ? '' : 's'}: long {usd(t.longsUsd)}, short {usd(t.shortsUsd)}</span><span>Unrealized P&L {plus(r.accounts.reduce((s, a) => s + a.trades.reduce((n, x) => n + (x.priceUsd ?? x.valueUsd), 0), 0))}</span></>}
    </div><p>{risk ? `${company} closes positions by force when the money behind them no longer covers its limit. Positions that share their money are closed together, so the price moves with the rest of the account.` : 'The size of a position is not your money: only its unrealized P&L counts in Net value. Trading results, funding, pool results and staking rewards are not in Monthly NPL.'}</p></div>}
    {r.warnings.map(w => <p key={w} className="notice protocol-warning">{w}</p>)}
    {accounts.map(a => <Account key={a.id} account={a} result={r} risk={risk} />)}
    {bets.length > 0 && <div className="position hyperliquid-account"><Shares shares={bets} company={company} /></div>}
    {!risk && (accounts.length > 0 || bets.length > 0) && <details className="wallet-coverage"><summary>How these figures work</summary>
      <p>Read from {company}’s public service at {new Date(r.updatedAt).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC. It always answers with the current state, so these figures are not tied to a block.</p>
      <p>Net value is the coins less loans, plus the unrealized P&L at the exchange’s mark price, plus funding that is not booked yet. Dollar coins count at their market price, which is looked up and never taken as $1.</p>
      {(r.exchange === 'lighter' || r.exchange === 'lighter-robinhood') && <p>The trading account is compared with Lighter’s own total. That total leaves out pool shares, staked LIT and coins that back no positions, so they are added here. A pool share is worth its part of the pool’s trading account and coins.</p>}
      {r.exchange === 'aster' && <><p>Aster gives no total to compare with, no funding paid and no history. It doesn’t say either which positions have their own margin, so DeFiMon treats all margin coins as backing all positions. The forced closing price is worked out from Aster’s published limits.</p><p>Vouchers for fees (AFEE, BONUSUSD) are not counted, because they cannot be taken out.</p></>}
      {r.exchange === 'arcus' && <p>Arcus gives no forced closing price, so DeFiMon works it out from the published limit of each market. A pToken is worth its part of the account that trades for it now. The token contract’s own figure stands still between deposits and can be more than 10% off.</p>}
    </details>}
  </section>;
}

export function ExchangesView({ results, risk = false }: { results?: ExchangeResult[]; risk?: boolean }) {
  const all = results ?? [], unread = all.filter(r => r.status === 'error');
  return <>{all.filter(r => r.status !== 'error').map(r => <Card key={r.exchange} result={r} risk={risk} />)}
    {!risk && unread.length > 0 && <p className="notice">{unread.map(r => exchangeNames[r.exchange]).join(', ')} did not answer. What this wallet has there is not in Net value. Refresh to try again.</p>}</>;
}
