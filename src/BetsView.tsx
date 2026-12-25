import { useMemo } from 'react';
import { MARKETS, farApart, largePart, ownPriceOnly, type MarketFacts } from './bad-day';
import { realBets, readyToSend, type CoinBet } from './bets';
import { money } from './history-format';
import { LOSSES, halfGone, pieces, tradingAccounts, type Piece, type TradingAccount } from './losses';
import { Table } from './LossView';
import { exchangeNames } from './exchanges';
import type { Portfolio } from './types';
import { usePendleBases } from './use-pendle-bases';
import { EXPECTED, warningCheck } from './warning-check';

const whole = (n: number) => money(Math.round(n)).replace(/\.00$/, ''), times = (n: number) => `${n.toFixed(n >= 10 ? 0 : 1)} times`, share = (n: number) => n > 0 && n < 0.01 ? 'under 1%' : `${Math.round(n * 100)}%`, small = (n: number) => `${n >= 0.1 ? Math.round(n * 100) : (n * 100).toFixed(1)}%`;
const Named = ({ name, note }: { name: string; note?: string }) => <>{name}{note && <small>{note}</small>}</>;
/** What the wallet wins or loses with one coin, in one sentence. */
export function betText(c: CoinBet): string {
  const side = (parts: [number, string][]) => { const all = parts.filter(([usd]) => usd >= 1).map(([usd, what]) => `${what} ${whole(usd)}`); return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`; };
  return `${c.coin}: you ${side([[c.owned, 'own'], [c.longs, 'are long'], [c.owed, 'owe'], [c.shorts, 'are short']])}. Together you gain or lose like ${whole(Math.abs(c.net))} of ${c.coin}${c.net < 0 ? ', and you gain when it falls' : ''}.`;
}
/** Longs, shorts, coins and loans of every place added up coin by coin, and whether there is money when a trade goes wrong. */
export function BetsView({ portfolio, netValue }: { portfolio: Portfolio; netValue: number | null }) {
  const bases = usePendleBases(portfolio), all = useMemo(() => pieces(portfolio, bases), [portfolio, bases]), bets = useMemo(() => realBets(all), [all]);
  if (!netValue || netValue <= 0 || !bets.largest || bets.gross < LOSSES.minimumUsd) return null;
  const least = Math.max(LOSSES.minimumUsd, netValue / 100), seen = (c: CoinBet) => Math.max(c.owned + c.longs, c.owed + c.shorts) >= least, rows = bets.coins.filter(seen).slice(0, LOSSES.mostPriceLines), rest = bets.coins.length - rows.length, trades = bets.coins.some(c => c.longs || c.shorts), owes = bets.coins.some(c => c.owed >= 1);
  const accounts = tradingAccounts(portfolio), largest = bets.largest, notes = rows.flatMap(c => [
    ...(c.hedged !== null ? [`${betText(c)} ${share(c.hedged)} of the larger side is hedged.`] : []),
    ...(c.outside ? [`The exchange can’t see the ${c.coin} that you hold elsewhere. ${c.outside.room === null ? 'When it rises, your short needs money although you lose nothing in total.' : `If ${c.coin} rises ${small(c.outside.room)}, the exchange closes your short by force, although you lose nothing in total.`}`] : []),
    ...(c.twice ? [`Your long in ${c.coin} is backed by ${c.coin} itself. When it falls, you lose on both.`] : []),
  ]);
  const tile = (label: string, value: string, note: string) => <div><span>{label}</span><strong>{value}</strong><small>{note}</small></div>;
  return <section className="loss-view bets-view" aria-label="What your wallet really bets on">
    <div className="section-label"><h3>What your wallet really bets on</h3></div>
    <p>The same coin can be in your wallet, behind a loan and in a trade. Here each coin is added up once, over all places.</p>
    <div className="loss-summary three">
      {tile('Everything added up', times(bets.gross / netValue), `your money: ${whole(bets.gross)}, both sides of every bet`)}
      {tile('After hedges', times(bets.net / netValue), `your money: ${whole(bets.net)}, long and short of the same coin set off`)}
      {tile('Largest single bet', largest.coin, `${whole(Math.abs(largest.net))} on ${largest.net < 0 ? 'falling' : 'rising'} prices, ${share(Math.abs(largest.net) / netValue)} of your net value`)}
    </div>
    <Table name="What your wallet bets on, by coin" columns={[{ label: 'Coin' }, { label: 'You own', numeric: true }, ...(owes ? [{ label: 'You owe', numeric: true }] : []), ...(trades ? [{ label: 'Long trades', numeric: true }, { label: 'Short trades', numeric: true }] : []), { label: 'What is left', numeric: true }]}
      rows={rows.map(c => ({ key: c.coin, cells: [c.coin, whole(c.owned), ...(owes ? [whole(c.owed)] : []), ...(trades ? [whole(c.longs), whole(c.shorts)] : []), <Named key="net" name={whole(Math.abs(c.net))} note={c.net < 0 ? 'Gains when it falls' : 'Gains when it rises'} />] }))} />
    {rest > 0 && <p className="loss-note">{rest} smaller {rest === 1 ? 'coin is' : 'coins are'} only in the figures above. Different coins are never set off against each other, even when they usually move together.</p>}
    {notes.length > 0 && <ul>{notes.map(n => <li key={n}>{n}</li>)}</ul>}
    <SpareMoney accounts={accounts} all={all} />
    <Markets portfolio={portfolio} netValue={netValue} />
  </section>;
}
const checked = warningCheck(), monthText = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const checkedText = checked && `One day in ${Math.round(100 / EXPECTED)} should be as bad as these worst days. DeFiMon checks this every month with ${checked.accounts} public accounts: ${checked.from === checked.to ? `in ${monthText(checked.to)}` : `from ${monthText(checked.from)} to ${monthText(checked.to)}`} it was ${checked.worsePercent ? `one day in ${Math.round(100 / checked.worsePercent)}` : 'no day'}.`;
/** Most accounts are closed because money is missing on one day, not because the bet was wrong in the end. */
function SpareMoney({ accounts, all }: { accounts: TradingAccount[]; all: Piece[] }) {
  const open = accounts.filter(a => a.longs + a.shorts > 0 && a.own >= 1); if (!open.length) return null;
  const worst = open.flatMap(a => { const w = a.badDay?.worst; return w && w.usd >= LOSSES.minimumUsd ? [`${a.name} (${a.note}): the worst day for these trades was ${dated(w.on)}. They would have lost ${whole(w.usd)}${w.usd > a.own ? ', more than the account has' : ''}.`] : []; });
  const ready = readyToSend(all), halves = (a: TradingAccount) => { const h = halfGone(a); return { together: h.together === null ? 'No common move' : `Prices ${h.up ? 'rise' : 'fall'} ${small(h.together)}`, note: h.closesFirst ? 'The forced close comes first' : undefined, alone: h.alone === null || !a.biggest ? '' : `${a.biggest.coin} ${a.biggest.side === 'long' ? 'falls' : 'rises'} ${small(h.alone)}` }; };
  return <><h4>Is there money when a trade goes wrong?</h4><p>Spare money is what an account can lose before the exchange closes trades. {ready >= 1 ? <>You have <strong>{whole(ready)}</strong> of dollar coins ready to send there: in your wallet, and on accounts without trades.</> : 'You have no dollar coins ready to send there: none in your wallet, and none on an account without trades.'} Money in a vault, a queue or a lock is not ready.</p>
    <Table name="Spare money by trading account" columns={[{ label: 'Account' }, { label: 'Your money', numeric: true }, { label: 'A bad day', numeric: true }, { label: 'Spare money', numeric: true }, { label: 'What would cost half of it' }, { label: 'Its largest trade alone' }]}
      rows={open.map(a => { const h = halves(a); return { key: a.id, cells: [<Named key="name" name={a.name} note={a.note} />, whole(a.own), badDay(a), a.spare === null ? <Named key="spare" name="By trade" note="Each trade has money of its own" /> : <Named key="spare" name={whole(a.spare)} note={lasts(a)} />, <Named key="half" name={h.together} note={h.note} />, h.alone] }; })} />
    {open.some(a => a.badDay) && <p className="loss-note">A bad day is worked out from the trades you have now and the real prices of the last {MARKETS.badDay.days} days: the average of the worst {MARKETS.badDay.worstPercent}% of these days, from close to close. It is no forecast, and it changes when you change your trades.{checkedText && ` ${checkedText}`}</p>}
    {checked?.beingChecked && open.some(a => a.badDay) && <p className="notice">This figure is being checked: more than twice as many days were worse than it allows. Take a bad day as larger than shown until this note is gone.</p>}
    {worst.length > 0 && <ul>{worst.map(w => <li key={w}>{w}</li>)}</ul>}</>;
}
const dated = (on: string) => new Date(on).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const badDay = (a: TradingAccount) => !a.badDay ? <Named key="bad" name="Not known yet" note="Prices of past days were not read" /> : a.badDay.usd === null ? <Named key="bad" name="Not known" note={a.badDay.known * 100 < MARKETS.badDay.knownPercent ? `Past prices for ${share(a.badDay.known)} of the trades` : `Past prices for ${a.badDay.days} days only`} /> : <Named key="bad" name={`−${whole(a.badDay.usd)}`} note={`${share(a.badDay.usd / a.own)} of your money${a.badDay.days < MARKETS.badDay.days * 0.95 ? `, from ${a.badDay.days} days` : ''}`} />;
const lasts = (a: TradingAccount) => { const bad = a.badDay?.usd; if (!bad || a.spare === null) return undefined; const n = a.spare / bad; return n < 1 ? 'One bad day would be enough' : n > 20 ? 'Over 20 bad days' : `${n.toFixed(1)} bad days`; };
/** What the exchange can't tell: is the price right, and could the trade be closed at it? */
function Markets({ portfolio, netValue }: { portfolio: Portfolio; netValue: number }) {
  const rate = portfolio.hyperliquid?.usdcUsd ?? null, trades: { coin: string; side: string; where: string; usd: number; facts?: MarketFacts; own: boolean }[] = [
    ...(rate === null ? [] : portfolio.hyperliquid!.accounts).flatMap(a => a.perps.map(p => ({ coin: p.coin, side: p.side, where: 'Hyperliquid', usd: p.valueUsdc * rate!, facts: p.facts && { ...p.facts, day: p.facts.day === null ? null : p.facts.day * rate! }, own: ownPriceOnly(p, Date.parse(portfolio.hyperliquid!.updatedAt)) }))),
    ...(portfolio.exchanges ?? []).flatMap(r => r.accounts.flatMap(a => a.trades.filter(t => !t.swap).map(t => ({ coin: t.coin, side: t.side, where: exchangeNames[r.exchange], usd: t.sizeUsd, facts: t.facts, own: ownPriceOnly(t, Date.parse(r.updatedAt)) })))),
  ].filter(t => t.usd >= LOSSES.minimumUsd).sort((a, b) => b.usd - a.usd);
  const large = trades.flatMap(t => { const part = largePart(t.usd, t.facts); return part === null ? [] : [{ ...t, part }]; }).sort((a, b) => b.part - a.part), apart = trades.flatMap(t => { const by = farApart(t.facts); return by === null ? [] : [{ ...t, by }]; }), alone = trades.filter(t => t.own).reduce((s, t) => s + t.usd, 0), most = LOSSES.mostPriceLines;
  const lines = [
    ...large.slice(0, most).map(t => `${t.coin} on ${t.where}: your ${t.side} of ${whole(t.usd)} is ${t.part >= 1 ? `${t.part.toFixed(1)} times what` : `${share(t.part)} of what`} its market trades in a day. Closing it would move the price against you.`),
    ...apart.slice(0, most).map(t => `${t.coin} on ${t.where}: the exchange’s price is ${(Math.abs(t.by) * 100).toFixed(1)}% ${t.by > 0 ? 'above' : 'below'} the price outside. Your trade counts at the exchange’s price.`),
    ...(alone * 100 > netValue * MARKETS.ownPricePercent ? [`Trades of ${whole(alone)} follow prices that only the exchange itself sets now: it names no price from outside, or the markets outside are closed.`] : []),
  ];
  if (!lines.length) return null;
  return <><h4>Is the price right, and could you close?</h4><p>Your trades count at the exchange’s price. These are the ones where that price may not be what you would get.</p><ul>{lines.map(l => <li key={l}>{l}</li>)}</ul></>;
}
