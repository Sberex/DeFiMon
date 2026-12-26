import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiUrl } from './api';
import { EXITS, exitCoins, exitSummary, loanSales, readExit, type Exit, type ExitReading, type ExitSummary } from './exits';
import { dayText } from './fixed-term';
import { chain, money, utcTime } from './history-format';
import type { Portfolio } from './types';
import './styles/exits.css';

const whole = (n: number) => money(Math.round(n)).replace(/\.00$/, ''), share = (part: number, of: number) => { const p = of ? part / of * 100 : 0; return p > 0 && p < 0.1 ? 'under 0.1%' : p > 99 && p < 100 ? 'over 99%' : `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1)}%`; };
const days = (n: number) => { const d = Math.ceil(n); return `${d} day${d === 1 ? '' : 's'}`; };
const STATES: Record<Exit['verdict'], string> = { open: 'Open', costly: 'Open, at a cost', move: 'After moving it', late: 'After a wait', stuck: 'Mostly stuck', unknown: 'Not known' };
/** Without a test of the issuer's own redemption, only the sale is known to be hard. */
const stateText = (e: Exit) => e.verdict === 'stuck' && e.reading?.redemption.state === 'unknown' ? 'Hard to sell' : STATES[e.verdict];

/** What the test found, in one or two sentences. */
export function exitText(e: Exit): string {
  const r = e.reading?.redemption, sale = e.reading?.sale, paid = r?.paidIn ? `, in ${r.paidIn}` : '';
  const lentOut = (e.lentOut ?? 0) >= 1 ? ` ${whole(e.lentOut!)} of it sits in a lending pool that has no free coins to pay it out now.` : '', fixed = (e.fixed?.usd ?? 0) >= 1 ? ` ${whole(e.fixed!.usd)} of it is lent until a fixed day, ${dayText(e.fixed!.until)} at the latest, and nobody offers to buy that claim today.` : '';
  if (sale?.state === 'dollars') return `It is a dollar coin already.${lentOut}${fixed}`;
  const redemption = r?.state === 'open' ? `Its vault pays all of it now${paid}.` : r?.state === 'part' ? `Its vault can pay ${(r.amount ?? 0) < e.amount / 1000 ? 'almost nothing' : `only ${share(r.amount ?? 0, e.amount)}`} of it now${paid}.` : r?.state === 'wait' ? `Its vault pays after ${days(r.days ?? 0)}${paid}.` : r?.state === 'closed' ? 'Its vault pays nothing today.' : null;
  const loss = e.saleLoss ?? 0, cheap = loss < e.usd * EXITS.costlyPercent / 100;
  const sold = sale?.state === 'quoted' && sale.usd !== null ? `Sold all at once it brings ${whole(sale.usd)}${cheap ? '' : `, ${share(loss, e.usd)} under its value`}.` : sale?.state === 'none' ? `No buyer was found on ${chain(e.network)}.` : 'The price of a sale could not be read.';
  const market = !cheap && e.gap !== null && e.gap >= EXITS.costlyPercent / 100 && e.gap < EXITS.noMarketPercent / 100 ? `Even a small sale brings ${share(e.gap, 1)} less than its value.` : null;
  const elsewhere = e.reading?.elsewhere && e.verdict !== 'open' ? `Moved to ${chain(e.reading.elsewhere.network)}, it would sell for ${whole(e.reading.elsewhere.usd)}.` : null;
  const untested = e.verdict === 'stuck' && !redemption ? 'Whether its issuer pays it back could not be tested.' : null;
  return [r?.state === 'open' ? null : sold, market, redemption, elsewhere, untested].filter(Boolean).join(' ') + lentOut + fixed;
}

export interface ExitState { coins: number; summary: ExitSummary | null; error: string | null; busy: boolean; check: () => void }
/** Tests every larger coin at the wallet's real amount once per wallet check. Two sections of the page use the answer. */
export function useExits(portfolio: Portfolio, enabled = true): ExitState {
  const coins = useMemo(() => enabled ? exitCoins(portfolio) : [], [portfolio, enabled]), [readings, setReadings] = useState<ExitReading[] | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const check = useCallback((signal?: AbortSignal) => {
    if (!coins.length) return;
    setBusy(true); setError(null);
    fetch(apiUrl('/api/exits'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify({ coins: coins.map(({ network, token, amount, inVault, holders }) => ({ network, token, amount, inVault, holders })) }) })
      .then(async r => { const body = await r.json().catch(() => null); if (!r.ok || !Array.isArray(body?.exits) || body.exits.length !== coins.length) throw new Error(body?.error || 'The exit check could not be read right now.'); setReadings(body.exits as ExitReading[]); })
      .catch(e => { if (!signal?.aborted) setError(e instanceof Error ? e.message : 'The exit check could not be read right now.'); })
      .finally(() => { if (!signal?.aborted) setBusy(false); });
  }, [coins]);
  useEffect(() => { const c = new AbortController(); setReadings(null); check(c.signal); return () => c.abort(); }, [check]);
  const summary = useMemo(() => readings?.length === coins.length ? exitSummary(coins.map((c, i) => readExit(c, readings[i] ?? null))) : null, [coins, readings]);
  return { coins: coins.length, summary, error, busy, check: useCallback(() => check(), [check]) };
}
/** Whether a sale of its collateral, at its real size, pays each loan back. */
function LoansSold({ portfolio, exits }: { portfolio: Portfolio; exits: Exit[] }) {
  const loans = loanSales(portfolio, exits), short = loans.filter(l => l.brings !== null && l.brings < l.owed), unknown = loans.filter(l => l.brings === null).length;
  if (!loans.length) return null;
  return <><h4>If all collateral had to be sold today</h4>
    <p>{short.length ? `${short.length} of your ${loans.length} loans would not be paid back by it. The health factor cannot show this, because it uses the lender’s price and not what buyers pay for the whole amount.` : unknown === loans.length ? 'What it would bring could not be tested.' : `Every loan that could be tested would be paid back by it.`}{unknown > 0 && unknown < loans.length ? ` ${unknown} could not be tested.` : ''}</p>
    {short.length > 0 && <div className="table-scroll" role="region" aria-label="Loans that a sale would not pay back" tabIndex={0}><table>
      <thead><tr><th scope="col">Loan</th><th scope="col" className="numeric">Owed</th><th scope="col" className="numeric">The sale brings</th><th scope="col" className="numeric">Missing</th></tr></thead>
      <tbody>{short.map(l => <tr key={l.id}><th scope="row">{l.label}<small>{l.protocol} · {chain(l.network)}</small></th><td className="numeric" data-label="Owed">{whole(l.owed)}</td><td className="numeric" data-label="The sale brings">{whole(l.brings!)}</td><td className="numeric" data-label="Missing">{whole(l.owed - l.brings!)}</td></tr>)}</tbody>
    </table></div>}
  </>;
}
/** "Can you get out today?": every larger coin tested at the wallet's real amount (Manifest rule 33). */
export function ExitCheck({ portfolio, exits }: { portfolio: Portfolio; exits: ExitState }) {
  const { coins, summary, error, busy, check } = exits, owed = portfolio.protocols.reduce((s, p) => s + p.positions.reduce((t, x) => t + (x.debtUsd ?? 0), 0), 0);
  if (!coins) return null;
  const tile = (label: string, value: number, note: string) => <div><span>{label}</span><strong>{whole(value)}</strong><small>{note}</small></div>;
  return <section className="exit-check" aria-label="Can you get out today?">
    <div className="section-label"><h3>Can you get out today?</h3><button type="button" className="text-button" disabled={busy} onClick={() => check()}>Check again</button></div>
    <p>What your coins would bring if you closed your loans and turned everything over {whole(EXITS.minimumUsd)} into dollars. DeFiMon asks each coin’s vault, and the exchanges for the price of your whole amount.</p>
    {busy && !summary && <div className="loading" role="status"><span className="spinner" />Testing {coins} coin{coins === 1 ? '' : 's'}…</div>}
    {error && <p className="notice" role="alert">{error}</p>}
    {summary && <>
      <div className="exit-summary">
        {tile('DeFiMon’s value', summary.value, 'Used for your net value')}
        {tile('Out today', summary.now, `${share(summary.now, summary.value)} of the value`)}
        {tile('Out within 7 days', summary.week, 'After a wait, or a move to another network')}
        {tile('You owe on loans', owed, 'To be repaid out of this')}
      </div>
      {summary.unknown > 0 && <p className="notice">{whole(summary.unknown)} could not be tested. It is counted as not out, which may be too strict.</p>}
      <div className="table-scroll" role="region" aria-label="Ways out by coin" tabIndex={0}><table>
        <thead><tr><th scope="col">Coin</th><th scope="col" className="numeric">DeFiMon’s value</th><th scope="col" className="numeric">Out today</th><th scope="col">State</th><th scope="col">What the test found</th></tr></thead>
        <tbody>{summary.exits.map(e => <tr key={`${e.network}|${e.token}|${e.inVault}`}>
          <th scope="row">{e.symbol}<small>{chain(e.network)}</small></th><td className="numeric" data-label="DeFiMon’s value">{whole(e.usd)}</td><td className="numeric" data-label="Out today">{e.now === null ? 'Not known' : whole(e.now)}</td>
          <td><span className={`exit-state ${e.verdict}`}>{stateText(e)}</span></td><td>{exitText(e)}</td></tr>)}</tbody>
      </table></div>
      <LoansSold portfolio={portfolio} exits={summary.exits} />
      <p className="exit-note">Tested {utcTime(summary.exits[0]?.reading?.checkedAt ?? '')}. Each coin was priced alone: selling several coins of one issuer together would bring less. Collateral counts in full, because closing a loan means selling all of it. A coin that is late is not lost.</p>
    </>}
  </section>;
}
