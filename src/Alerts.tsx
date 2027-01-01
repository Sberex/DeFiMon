import { ProtocolLogo } from './ProtocolLogo';
import { RyskView } from './Rysk';
import { RoomAlerts } from './RoomAlerts';
import { MonitorStatus } from './MonitorStatus';
import { useEffect, useState, type ReactNode } from 'react';
import { walletFetch } from './sign-in';
import { alertPositions, alertScopeKey, defaultAlertRules, parsePositionAlertInput, presentRules, retainedAlertPositions, rulesToSave, type PositionAlerts } from './alert-rules';
import { parseWalletHistory, type SavedWallet, type WalletHistoryResponse } from './wallet-history';
import { positionLinks } from './position-links';
import { marketAlertsSupported } from './alert-support';
import { LOSSES } from './losses';
import { POOLED_LIMITS } from './yieldbasis';
import { limitsOf, urgentBelow } from './risk-outlook';
import { roomToTarget } from './loan-rate';
import type { Portfolio, Position } from './types';
import config from '../config/config.json' with { type: 'json' };
const LIMITS = LOSSES.limits, WATCH = config.alerts;
type Entry = ReturnType<typeof alertPositions>[number];
interface FormRules { forcedSale: boolean; costs: boolean; percent: string; freeMoney: boolean; borrowMore: boolean }
/** The saved alerts as the form shows them. A level that was typed and switched off stays in its field. */
function formRules(saved?: PositionAlerts): FormRules {
  const rules = saved?.rules ?? defaultAlertRules(), { forcedSale, costsBelowPercent, freeMoney, borrowMore } = presentRules(rules);
  return { forcedSale, costs: costsBelowPercent !== null, percent: String(costsBelowPercent ?? rules.positionAprBelow.thresholdPercent ?? 0), freeMoney, borrowMore };
}
const share = (v: number) => `${Number((v * 100).toFixed(1))}%`, amount = (v: number) => v.toLocaleString('en-US', v >= 1000 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 3 });
/** Where the market of each loan stands now, from the same rate rules that the alert uses. */
function marketNow(position: Position): string[] {
  return position.assets.filter(a => a.borrowed > 0 && a.loanRate !== undefined).map(({ symbol, loanRate }) => {
    const room = loanRate && roomToTarget(loanRate);
    if (!room) return loanRate ? `The ${symbol} market has no target, so nothing can be told about it.` : `The target of the ${symbol} market could not be read now.`;
    return `${symbol}: ${share(room.use)} is lent out now, the target is ${share(room.target)}.${room.coins > 0 ? ` About ${amount(room.coins)} ${symbol} can be borrowed before it is back there.` : ''}`;
  });
}
function AlertForm({ entry, address, saved, snapshot, disabled, watched, onSaved }: { entry: Entry; address: string; saved?: PositionAlerts; snapshot: object; disabled: boolean; /** The whole wallet is watched, so this loan is too. */ watched: boolean; onSaved: (response: WalletHistoryResponse) => void }) {
  // Positions without a readable lending market (savings and staking) keep a saved alert about it visible only so it can be turned off.
  const { position } = entry, market = marketAlertsSupported(entry.network, entry.protocol.id, position.id), owes = position.assets.some(a => a.borrowed > 0), high = limitsOf(position).highBelow;
  /** A position that is closed or could not be read may have been a loan. */
  const loan = owes || !position.assets.length;
  const [rules, setRules] = useState(() => formRules(saved)), change = (part: Partial<FormRules>) => setRules({ ...rules, ...part });
  const [saving, setSaving] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    setRules(formRules(saved)); setMessage(''); setError('');
  }, [snapshot]);
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (disabled || saving) return;
    let input;
    try {
      const { forcedSale, costs, percent, freeMoney } = rules, borrowMore = loan && rules.borrowMore;
      input = parsePositionAlertInput({ network: entry.network, protocol: entry.protocol.id, positionId: entry.position.id, rules: rulesToSave({ forcedSale, costs: { enabled: costs, percent: percent.trim() === '' ? null : Number(percent) }, freeMoney, borrowMore }) });
    } catch { setError('Enter a percent for the alert about what the position earns. 0 means: tell me when it loses money.'); return; }
    setSaving(true); setError(''); setMessage('Saving alert preferences…');
    try {
      const response = await walletFetch(address, `/api/wallet-history/${address}/alerts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      if (!response.ok) throw new Error();
      const result: WalletHistoryResponse = await response.json();
      if (!result.wallet || result.wallet.address.toLowerCase() !== address.toLowerCase() || !result.persistence || typeof result.persistence.synced !== 'boolean') throw new Error();
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0];
      onSaved(result);
      setMessage(result.persistence.synced ? 'Alerts saved.' : result.persistence.message ?? 'Saved on this server; sync is pending.');
    } catch { setMessage(''); setError('Alert preferences could not be saved. Your selections are still here; press Save alerts to retry.'); }
    finally { setSaving(false); }
  }
  return <form className="alert-form" aria-label={`Alert rules for ${position.label}`} onSubmit={save}>
    <fieldset disabled={disabled || saving}><legend>Tell me when</legend>
      <label className="alert-option"><input type="checkbox" checked={rules.forcedSale} onChange={e => change({ forcedSale: e.target.checked })} />A forced sale is near</label>
      {position.healthFactor !== null && !position.debtLimit && position.risk !== 'no-debt' && <p className="alert-note">For this loan: a message when its health factor falls below {Number(high.toFixed(3))} (High risk), and an urgent one below {Number(urgentBelow(high).toFixed(3))}.{watched ? ' It is on for the whole wallet.' : ''}</p>}
      <div className="alert-option"><label><input type="checkbox" checked={rules.costs} onChange={e => change({ costs: e.target.checked })} />{owes ? 'This loan earns less than' : 'It earns less than'}</label><input aria-label="Lowest APR (%)" type="number" step="any" value={rules.percent} required={rules.costs} onChange={e => change({ percent: e.target.value })} /><span>% a year</span></div>
      <p className="alert-note">{owes ? 'The average of 24 hours, after interest and with rewards. With 0: when the loan costs more than it earns.' : 'The average of 24 hours, with rewards. With 0: when it loses money.'}</p>
      {(market || rules.freeMoney) && <label className="alert-option"><input type="checkbox" checked={rules.freeMoney} onChange={e => change({ freeMoney: e.target.checked })} />Free money in its market changes a lot</label>}
      {market && position.assets.length > 0 && <p className="alert-note">{owes ? 'Free money is what can still be borrowed.' : 'Free money is what lenders can take out now. You are told when it is less than your deposit.'} A message when it falls by {WATCH.freeMoneyFallPercent}% or grows by {WATCH.freeMoneyRisePercent}%, at most once in {WATCH.freeMoneyWaitDays} days.</p>}
      {loan && (market || rules.borrowMore) && <label className="alert-option"><input type="checkbox" checked={rules.borrowMore} onChange={e => change({ borrowMore: e.target.checked })} />I can borrow more</label>}
      {market && owes && <p className="alert-note">Sent at the next check when the lent out part of the market falls {WATCH.borrowMoreBelowTargetPoints} percentage point{WATCH.borrowMoreBelowTargetPoints === 1 ? '' : 's'} under its target. Above the target the rate climbs steeply.{marketNow(position).map(line => ` ${line}`).join('')}</p>}
      {!market && <p className="alert-note">There is no alert about free money here: this position has no lending market that DeFiMon can read.{rules.freeMoney || loan && rules.borrowMore ? ' Turn it off and save.' : ''}</p>}
      <button className="secondary" type="submit">{saving ? 'Saving alerts…' : 'Save alerts'}</button>
    </fieldset>
    {saved && <p className="alert-saved-at">Last saved: <time dateTime={saved.updatedAt}>{new Date(saved.updatedAt).toLocaleString(undefined, { timeZone: 'UTC' })} GMT</time></p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
  </form>;
}
/** One switch for the whole wallet. */
function WalletSwitch({ address, path, on, usable, legend, label, children, onSaved }: { address: string; path: 'limit-alerts' | 'loan-alerts'; on: boolean; usable: boolean; legend: string; label: string; children: ReactNode; onSaved: (response: WalletHistoryResponse) => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  async function save(enabled: boolean) {
    setSaving(true); setError('');
    try {
      const response = await walletFetch(address, `/api/wallet-history/${address}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) }), result: WalletHistoryResponse & { error?: string } = await response.json();
      if (response.status === 409 && result.error) { setError(result.error); return; }
      if (!response.ok || result.wallet?.address.toLowerCase() !== address.toLowerCase()) throw new Error();
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0]; onSaved(result);
    } catch { setError('The setting could not be saved. Try again.'); } finally { setSaving(false); }
  }
  return <form className="alert-form" onSubmit={e => e.preventDefault()}><fieldset disabled={saving || !usable && !on}><legend>{legend}</legend>
      <label className="alert-option"><input type="checkbox" checked={on} onChange={e => void save(e.target.checked)} />{label}</label>
      {children}
    </fieldset>{saving && <p role="status">Saving…</p>}{error && <p role="alert">{error}</p>}</form>;
}
/** What is watched in the whole wallet, without a rule for each position. */
function WholeWallet({ address, wallet, onSaved }: { address: string; wallet: SavedWallet; onSaved: (response: WalletHistoryResponse) => void }) {
  const daily = wallet.historySchedule?.enabled === true, same = { address, onSaved };
  return <article className="protocol alert-wallet" aria-label="The whole wallet"><div className="protocol-heading"><h3>The whole wallet</h3></div>
    <WalletSwitch {...same} path="loan-alerts" on={wallet.loanAlerts?.enabled === true} usable legend="Loans and coins" label="Watch all my loans and coins">
      <p className="alert-note">A message when a forced sale is near on any loan, when a dollar, BTC or ETH coin you hold is {WATCH.coinFallPercent}% or more under its usual price for {WATCH.coinFallMinutes} minutes, and when DeFiMon can’t see your loans for {WATCH.blindMinutes} minutes.</p>
      <p className="alert-note">Checked about every 5 minutes. A loan at a lender you did not use before is found within {WATCH.newLoanHours} hours.</p>
    </WalletSwitch>
    <WalletSwitch {...same} path="limit-alerts" on={wallet.limitAlerts?.enabled === true} usable={daily} legend="Limits" label="Tell me when a limit is crossed or a position weakens">
      <p className="alert-note">One message per warning: more than {LIMITS.oneIssuerPercent}% with one issuer or protocol, a bad month for crypto costing more than {LIMITS.badMonthPercent}%, more than {LIMITS.slowExitPercent}% that can’t be sold within 7 days, closed withdrawals, more than {LIMITS.onePoolLoansPercent}% of one pool’s loans, less than {LIMITS.daysToReact} days to a forced sale if a loan’s pool fills up and stays full, or a Yieldbasis share that pays out {POOLED_LIMITS.exitGapPercent}% less than Yieldbasis shows, or whose pool is about to lose the market price.</p>
      <p className="alert-note">{daily ? 'Checked once a day, with the daily History rebuild.' : 'It is checked with the daily History rebuild. Turn that on first: press “Add one more month” on History.'}</p>
    </WalletSwitch></article>;
}
export function Alerts({ portfolio, sourcePortfolio, savedWallet, persistence, snapshot, demo, loading, onSaved, renderPosition }: { portfolio: Portfolio | null; sourcePortfolio?: Portfolio | null; savedWallet?: SavedWallet | null; persistence?: WalletHistoryResponse['persistence']; snapshot: object | null; demo: boolean; loading: boolean; onSaved: (response: WalletHistoryResponse) => void; renderPosition: (entry: Entry) => ReactNode }) {
  const entries = portfolio ? alertPositions(portfolio) : [];
  const savedAlerts = savedWallet?.address.toLowerCase() === portfolio?.address.toLowerCase() ? savedWallet?.alerts : [];
  const watched = savedWallet?.address.toLowerCase() === portfolio?.address.toLowerCase() && savedWallet?.loanAlerts?.enabled === true;
  const retained = portfolio ? retainedAlertPositions(sourcePortfolio ?? portfolio, savedAlerts) : [];
  const historySchedule = savedWallet?.address.toLowerCase() === portfolio?.address.toLowerCase() ? savedWallet?.historySchedule : undefined;
  return <section aria-label="Alerts"><div className="section-label"><h2>Alerts</h2><span>Position preferences</span></div><p className="recommendations-intro">Choose what to be told about in Telegram. Everything is checked about every 5 minutes; checks may be late or left out. A closed position stays in the list below until you turn its alerts off.</p>
    {loading ? <p role="status">Checking wallet positions…</p> : !portfolio ? <p className="recommendations-empty">Check a wallet address to configure position alerts.</p> : <>
      {!demo && savedWallet && <><MonitorStatus wallet={savedWallet} kind="positions" /><MonitorStatus wallet={savedWallet} kind="free-money" /></>}
      {demo && <p className="notice">Example positions are shown for illustration. Check a wallet address to save alerts.</p>}
      {persistence && !persistence.synced && persistence.message && <p className="notice">{persistence.message}</p>}
      {!demo && portfolio.rysk?.some(r=>r.positions.length) && <RyskView results={portfolio.rysk} alerts={savedAlerts} onSaved={onSaved} />}
      {!demo && savedWallet?.address.toLowerCase() === portfolio.address.toLowerCase() && <><WholeWallet address={portfolio.address} wallet={savedWallet} onSaved={onSaved} /><RoomAlerts key={portfolio.address} address={portfolio.address} wallet={savedWallet} onSaved={onSaved} /></>}
      {!entries.length && !retained.length && <p className="recommendations-empty">No active lending or deposit positions were found in Wallet overview.</p>}
      <div className="protocol-list">{entries.map(entry => {
        const scope = { network: entry.network, protocol: entry.protocol.id, positionId: entry.position.id };
        const key = alertScopeKey(scope), saved = savedWallet?.alerts?.find(a => alertScopeKey(a) === key);
        return <article className={`protocol alert-position ${entry.protocol.id}`} key={`${portfolio.address}:${key}`}><div className="protocol-heading"><div className="protocol-name"><ProtocolLogo id={entry.protocol.id} name={entry.protocol.name} /><h3>{entry.protocol.name} · {entry.chain}</h3></div></div>{renderPosition(entry)}<AlertForm entry={entry} address={portfolio.address} saved={saved} snapshot={snapshot ?? portfolio} disabled={demo} watched={watched} onSaved={onSaved} /></article>;
      })}{retained.map(entry => {
        const key = alertScopeKey({ network: entry.network, protocol: entry.protocol.id, positionId: entry.position.id });
        const saved = savedAlerts?.find(a => alertScopeKey(a) === key);
        return <article className={`protocol alert-position ${entry.protocol.id}`} key={`${portfolio.address}:${key}`}>
          <div className="protocol-heading"><div className="protocol-name"><ProtocolLogo id={entry.protocol.id} name={entry.protocol.name} /><h3>{entry.protocol.name} · {entry.chain}</h3></div><span className="status">{entry.closed ? 'Closed position' : 'Position not verified'}</span></div>
          <div className="position retained-alert-position"><div className="position-title"><h3>{entry.position.label}</h3></div>
            {positionLinks(entry.protocol.id, entry.chain, entry.position).map(link => <p key={link.url}>{link.label}: <a href={link.url} target="_blank" rel="noreferrer">{link.address} ↗</a></p>)}
            <p>{entry.closed ? 'No supplied assets or borrowings remain. Saved alerts are still enabled.' : 'The latest check could not confirm this position’s balances. Saved alerts are still enabled.'}</p>
            <div className="position-stats">{['Supplied', 'Borrowed', 'Net value', 'Monthly NPL', 'Monthly interest earned', 'Monthly interest paid'].map(label => <div key={label}><span>{label}</span><strong>{entry.closed ? '$0.00' : 'Unavailable'}</strong></div>)}</div>
          </div>
          <AlertForm entry={entry} address={portfolio.address} saved={saved} snapshot={snapshot ?? portfolio} disabled={demo} watched={watched} onSaved={onSaved} />
        </article>;
      })}</div>
    </>}
  </section>;
}
