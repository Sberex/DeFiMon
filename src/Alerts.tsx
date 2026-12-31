import { ProtocolLogo } from './ProtocolLogo';
import { RyskView } from './Rysk';
import { LiquidityMonitorStatus } from './LiquidityMonitorStatus';
import { useEffect, useState, type ReactNode } from 'react';
import { apiUrl } from './api';
import { alertPositions, alertScopeKey, defaultAlertRules, parsePositionAlertInput, retainedAlertPositions, type AlertRules, type PositionAlerts } from './alert-rules';
import { parseWalletHistory, type SavedWallet, type WalletHistoryResponse } from './wallet-history';
import { positionLinks } from './position-links';
import { marketAlertsSupported } from './alert-support';
import { LOSSES } from './losses';
import { POOLED_LIMITS } from './yieldbasis';
import { limitsOf, urgentBelow } from './risk-outlook';
import type { Portfolio } from './types';
const LIMITS = LOSSES.limits;
type Entry = ReturnType<typeof alertPositions>[number];
function AlertForm({ entry, address, saved, snapshot, disabled, onSaved }: { entry: Entry; address: string; saved?: PositionAlerts; snapshot: object; disabled: boolean; onSaved: (response: WalletHistoryResponse) => void }) {
  const [rules, setRules] = useState<AlertRules>(() => saved?.rules ?? defaultAlertRules());
  const [utilization, setUtilization] = useState(() => saved?.rules.utilizationAbove.thresholdPercent?.toString() ?? '');
  const [positionApr, setPositionApr] = useState(() => saved?.rules.positionAprBelow.thresholdPercent?.toString() ?? '');
  const [saving, setSaving] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    setRules(saved?.rules ?? defaultAlertRules()); setUtilization(saved?.rules.utilizationAbove.thresholdPercent?.toString() ?? ''); setPositionApr(saved?.rules.positionAprBelow.thresholdPercent?.toString() ?? ''); setMessage(''); setError('');
  }, [snapshot]);
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (disabled || saving) return;
    let input;
    try {
      const percentage = (value: string) => value.trim() === '' ? null : Number(value);
      input = parsePositionAlertInput({ network: entry.network, protocol: entry.protocol.id, positionId: entry.position.id, rules: { ...rules, utilizationAbove: { ...rules.utilizationAbove, thresholdPercent: percentage(utilization) }, positionAprBelow: { ...rules.positionAprBelow, thresholdPercent: percentage(positionApr) } } });
    } catch { setError('Enter a utilization threshold from 0 to 100 and a valid position APR threshold for each enabled rule.'); return; }
    setSaving(true); setError(''); setMessage('Saving alert preferences…');
    try {
      const response = await fetch(apiUrl(`/api/wallet-history/${address}/alerts`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      if (!response.ok) throw new Error();
      const result: WalletHistoryResponse = await response.json();
      if (!result.wallet || result.wallet.address.toLowerCase() !== address.toLowerCase() || !result.persistence || typeof result.persistence.synced !== 'boolean') throw new Error();
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0];
      onSaved(result);
      setMessage(result.persistence.synced ? 'Alerts saved.' : result.persistence.message ?? 'Saved on this server; sync is pending.');
    } catch { setMessage(''); setError('Alert preferences could not be saved. Your selections are still here; press Save alerts to retry.'); }
    finally { setSaving(false); }
  }
  // Positions without a readable lending market (savings and staking) keep a saved market rule visible only so it can be turned off.
  const market = marketAlertsSupported(entry.network, entry.protocol.id, entry.position.id);
  return <form className="alert-form" aria-label={`Alert rules for ${entry.position.label}`} onSubmit={save}>
    <fieldset disabled={disabled || saving}><legend>Alert conditions</legend>
      <label className="alert-option"><input type="checkbox" checked={rules.borrowAprAboveSupplyApr} onChange={e => setRules({ ...rules, borrowAprAboveSupplyApr: e.target.checked })} />Borrow APR higher than supply APR</label>
      {(market || rules.utilizationAbove.enabled) && <div className="alert-option"><label><input type="checkbox" checked={rules.utilizationAbove.enabled} onChange={e => setRules({ ...rules, utilizationAbove: { ...rules.utilizationAbove, enabled: e.target.checked } })} />Utilization ratio higher than</label><input aria-label="Utilization threshold (%)" type="number" min="0" max="100" step="any" value={utilization} required={rules.utilizationAbove.enabled} onChange={e => setUtilization(e.target.value)} /><span>%</span></div>}
      <label className="alert-option"><input type="checkbox" checked={rules.healthFactorBelow.enabled} onChange={e => setRules({ ...rules, healthFactorBelow: { ...rules.healthFactorBelow, enabled: e.target.checked } })} />A forced sale is near</label>
      {entry.position.healthFactor !== null && !entry.position.debtLimit && entry.position.risk !== 'no-debt' && <p className="alert-note">For this loan: a message when its health factor falls below {Number(limitsOf(entry.position).highBelow.toFixed(3))} (High risk), and an urgent one below {Number(urgentBelow(limitsOf(entry.position).highBelow).toFixed(3))}.</p>}
      <div className="alert-option"><label><input type="checkbox" checked={rules.positionAprBelow.enabled} onChange={e => setRules({ ...rules, positionAprBelow: { ...rules.positionAprBelow, enabled: e.target.checked } })} />Position total APR is lower than</label><input aria-label="Position APR threshold (%)" type="number" step="any" value={positionApr} required={rules.positionAprBelow.enabled} onChange={e => setPositionApr(e.target.value)} /><span>%</span></div>
      {(market || rules.newLiquidityAdded) && <label className="alert-option"><input type="checkbox" checked={rules.newLiquidityAdded ?? false} onChange={e => setRules({ ...rules, newLiquidityAdded: e.target.checked })} />New liquidity added to the market</label>}
      {(market || rules.liquidityWithdrawn) && <label className="alert-option"><input type="checkbox" checked={rules.liquidityWithdrawn ?? false} onChange={e => setRules({ ...rules, liquidityWithdrawn: e.target.checked })} />Liquidity is withdrawn from the market</label>}
      {!market && <p className="alert-note">Utilization and market liquidity alerts are not available here: this position has no lending market DeFiMon can read{rules.newLiquidityAdded || rules.liquidityWithdrawn || rules.utilizationAbove.enabled ? '. Turn off the rule above and save' : ''}.</p>}
      <button className="secondary" type="submit">{saving ? 'Saving alerts…' : 'Save alerts'}</button>
    </fieldset>
    {saved && <p className="alert-saved-at">Last saved: <time dateTime={saved.updatedAt}>{new Date(saved.updatedAt).toLocaleString(undefined, { timeZone: 'UTC' })} GMT</time></p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
  </form>;
}
/** One switch for the whole wallet: a message when a limit is crossed or a position weakens. */
function LimitSwitch({ address, wallet, onSaved }: { address: string; wallet: SavedWallet; onSaved: (response: WalletHistoryResponse) => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), daily = wallet.historySchedule?.enabled === true, on = wallet.limitAlerts?.enabled === true;
  async function save(enabled: boolean) {
    setSaving(true); setError('');
    try {
      const response = await fetch(apiUrl(`/api/wallet-history/${address}/limit-alerts`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) }), result: WalletHistoryResponse = await response.json();
      if (!response.ok || result.wallet?.address.toLowerCase() !== address.toLowerCase()) throw new Error();
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0]; onSaved(result);
    } catch { setError('The setting could not be saved. Try again.'); } finally { setSaving(false); }
  }
  return <article className="protocol alert-wallet" aria-label="Limits of the whole wallet"><div className="protocol-heading"><h3>The whole wallet</h3></div>
    <form className="alert-form" onSubmit={e => e.preventDefault()}><fieldset disabled={saving || !daily && !on}><legend>Limits</legend>
      <label className="alert-option"><input type="checkbox" checked={on} onChange={e => void save(e.target.checked)} />Tell me when a limit is crossed or a position weakens</label>
      <p className="alert-note">One message per warning: more than {LIMITS.oneIssuerPercent}% with one issuer or protocol, a bad month for crypto costing more than {LIMITS.badMonthPercent}%, more than {LIMITS.slowExitPercent}% that can’t be sold within 7 days, closed withdrawals, more than {LIMITS.onePoolLoansPercent}% of one pool’s loans, less than {LIMITS.daysToReact} days to a forced sale if a loan’s pool fills up and stays full, or a Yieldbasis share that pays out {POOLED_LIMITS.exitGapPercent}% less than Yieldbasis shows, or whose pool is about to lose the market price.</p>
      <p className="alert-note">{daily ? 'Checked once a day, with the daily History rebuild.' : 'It is checked with the daily History rebuild. Turn that on first: press “Add one more month” on History.'}</p>
    </fieldset>{saving && <p role="status">Saving…</p>}{error && <p role="alert">{error}</p>}</form></article>;
}
export function Alerts({ portfolio, sourcePortfolio, savedWallet, persistence, snapshot, demo, loading, onSaved, renderPosition }: { portfolio: Portfolio | null; sourcePortfolio?: Portfolio | null; savedWallet?: SavedWallet | null; persistence?: WalletHistoryResponse['persistence']; snapshot: object | null; demo: boolean; loading: boolean; onSaved: (response: WalletHistoryResponse) => void; renderPosition: (entry: Entry) => ReactNode }) {
  const entries = portfolio ? alertPositions(portfolio) : [];
  const savedAlerts = savedWallet?.address.toLowerCase() === portfolio?.address.toLowerCase() ? savedWallet?.alerts : [];
  const retained = portfolio ? retainedAlertPositions(sourcePortfolio ?? portfolio, savedAlerts) : [];
  const historySchedule = savedWallet?.address.toLowerCase() === portfolio?.address.toLowerCase() ? savedWallet?.historySchedule : undefined;
  return <section aria-label="Alerts"><div className="section-label"><h2>Alerts</h2><span>Position preferences</span></div><p className="recommendations-intro">Save alert conditions for active lending and deposit positions. Closed positions with enabled alerts remain below with zero balances until you disable and save their alerts. Supply APR includes intrinsic yield. Alerts are checked automatically about every 5 minutes; checks may be delayed or skipped. Triggered alerts are delivered to the configured Telegram chat when delivery is enabled. Withdrawal alerts detect a decrease in available liquidity between checks; borrowing can also cause this decrease.</p>
    {loading ? <p role="status">Checking wallet positions…</p> : !portfolio ? <p className="recommendations-empty">Check a wallet address to configure position alerts.</p> : <>
      {!demo && savedWallet && <><LiquidityMonitorStatus wallet={savedWallet} /><LiquidityMonitorStatus wallet={savedWallet} kind="utilization" /></>}
      {demo && <p className="notice">Example positions are shown for illustration. Check a wallet address to save alerts.</p>}
      {persistence && !persistence.synced && persistence.message && <p className="notice">{persistence.message}</p>}
      {!demo && portfolio.rysk?.some(r=>r.positions.length) && <RyskView results={portfolio.rysk} alerts={savedAlerts} onSaved={onSaved} />}
      {!demo && savedWallet?.address.toLowerCase() === portfolio.address.toLowerCase() && <LimitSwitch address={portfolio.address} wallet={savedWallet} onSaved={onSaved} />}
      {!entries.length && !retained.length && <p className="recommendations-empty">No active lending or deposit positions were found in Wallet overview.</p>}
      <div className="protocol-list">{entries.map(entry => {
        const scope = { network: entry.network, protocol: entry.protocol.id, positionId: entry.position.id };
        const key = alertScopeKey(scope), saved = savedWallet?.alerts?.find(a => alertScopeKey(a) === key);
        return <article className={`protocol alert-position ${entry.protocol.id}`} key={`${portfolio.address}:${key}`}><div className="protocol-heading"><div className="protocol-name"><ProtocolLogo id={entry.protocol.id} name={entry.protocol.name} /><h3>{entry.protocol.name} · {entry.chain}</h3></div></div>{renderPosition(entry)}<AlertForm entry={entry} address={portfolio.address} saved={saved} snapshot={snapshot ?? portfolio} disabled={demo} onSaved={onSaved} /></article>;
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
          <AlertForm entry={entry} address={portfolio.address} saved={saved} snapshot={snapshot ?? portfolio} disabled={demo} onSaved={onSaved} />
        </article>;
      })}</div>
    </>}
  </section>;
}
