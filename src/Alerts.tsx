import { LiquidityMonitorStatus } from './LiquidityMonitorStatus';
import { HistoryScheduleControl } from './HistoryScheduleControl';
import { useEffect, useState, type ReactNode } from 'react';
import { apiUrl, dataFileUrl } from './api';
import { alertPositions, alertScopeKey, defaultAlertRules, parsePositionAlertInput, retainedAlertPositions, type AlertRules, type PositionAlerts } from './alert-rules';
import { parseWalletHistory, type SavedWallet, type WalletHistoryResponse } from './wallet-history';
import { positionLinks } from './position-links';
import type { Portfolio } from './types';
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
      setMessage(result.persistence.synced ? 'Alerts saved to GitHub.' : result.persistence.message ?? 'Saved on this server; GitHub sync is pending.');
    } catch { setMessage(''); setError('Alert preferences could not be saved. Your selections are still here; press Save alerts to retry.'); }
    finally { setSaving(false); }
  }
  return <form className="alert-form" aria-label={`Alert rules for ${entry.position.label}`} onSubmit={save}>
    <fieldset disabled={disabled || saving}><legend>Alert conditions</legend>
      <label className="alert-option"><input type="checkbox" checked={rules.borrowAprAboveSupplyApr} onChange={e => setRules({ ...rules, borrowAprAboveSupplyApr: e.target.checked })} />Borrow APR higher than supply APR</label>
      <div className="alert-option"><label><input type="checkbox" checked={rules.utilizationAbove.enabled} onChange={e => setRules({ ...rules, utilizationAbove: { ...rules.utilizationAbove, enabled: e.target.checked } })} />Utilization ratio higher than</label><input aria-label="Utilization threshold (%)" type="number" min="0" max="100" step="any" value={utilization} required={rules.utilizationAbove.enabled} onChange={e => setUtilization(e.target.value)} /><span>%</span></div>
      <label className="alert-option"><input type="checkbox" checked={rules.healthFactorBelow.enabled} onChange={e => setRules({ ...rules, healthFactorBelow: { enabled: e.target.checked, threshold: 1.01 } })} />Health factor is lower than 1.01</label>
      <div className="alert-option"><label><input type="checkbox" checked={rules.positionAprBelow.enabled} onChange={e => setRules({ ...rules, positionAprBelow: { ...rules.positionAprBelow, enabled: e.target.checked } })} />Position total APR is lower than</label><input aria-label="Position APR threshold (%)" type="number" step="any" value={positionApr} required={rules.positionAprBelow.enabled} onChange={e => setPositionApr(e.target.value)} /><span>%</span></div>
      <label className="alert-option"><input type="checkbox" checked={rules.newLiquidityAdded ?? false} onChange={e => setRules({ ...rules, newLiquidityAdded: e.target.checked })} />New liquidity added to the market</label>
      <label className="alert-option"><input type="checkbox" checked={rules.liquidityWithdrawn ?? false} onChange={e => setRules({ ...rules, liquidityWithdrawn: e.target.checked })} />Liquidity is withdrawn from the market</label>
      <button className="secondary" type="submit">{saving ? 'Saving alerts…' : 'Save alerts'}</button>
    </fieldset>
    {saved && <p className="alert-saved-at">Last saved: <time dateTime={saved.updatedAt}>{new Date(saved.updatedAt).toLocaleString(undefined, { timeZone: 'Europe/Kiev', timeZoneName: 'short' })}</time></p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
  </form>;
}
export function Alerts({ portfolio, sourcePortfolio, savedWallet, persistence, snapshot, demo, loading, onSaved, renderPosition }: { portfolio: Portfolio | null; sourcePortfolio?: Portfolio | null; savedWallet?: SavedWallet | null; persistence?: WalletHistoryResponse['persistence']; snapshot: object | null; demo: boolean; loading: boolean; onSaved: (response: WalletHistoryResponse) => void; renderPosition: (entry: Entry) => ReactNode }) {
  const entries = portfolio ? alertPositions(portfolio) : [];
  const savedAlerts = savedWallet?.address.toLowerCase() === portfolio?.address.toLowerCase() ? savedWallet?.alerts : [];
  const retained = portfolio ? retainedAlertPositions(sourcePortfolio ?? portfolio, savedAlerts) : [];
  const historySchedule = savedWallet?.address.toLowerCase() === portfolio?.address.toLowerCase() ? savedWallet?.historySchedule : undefined;
  return <section aria-label="Alerts"><HistoryScheduleControl address={portfolio && !demo ? portfolio.address : null} schedule={historySchedule} available={!!portfolio && !demo && !loading} onSaved={onSaved} /><div className="section-label"><h2>Alerts</h2><span>Position preferences</span></div><p className="recommendations-intro">Save alert conditions for active lending and deposit positions. Closed positions with enabled alerts remain below with zero balances until you disable and save their alerts. Supply APR includes intrinsic yield. Preferences are public in <a href={dataFileUrl('wallet-history.json')} target="_blank" rel="noreferrer">wallet-history.json ↗</a> (stored in Google Drive). Liquidity and utilization alerts run in GitHub Actions, triggered by GitHub cron or a configured external scheduler. Runs may be delayed or skipped. Liquidity increase, liquidity withdrawal and utilization alerts are delivered to the configured Telegram chat when delivery is enabled in the workflow. Withdrawal alerts detect a decrease in available liquidity between checks; borrowing can also cause this decrease. Monitoring of other rules is not enabled yet.</p>
    <p className="recommendations-intro"><a href={dataFileUrl('liquidity-alert-notifications.json')} target="_blank" rel="noreferrer">Liquidity notifications JSON ↗</a> · <a href={dataFileUrl('utilization-alert-notifications.json')} target="_blank" rel="noreferrer">Utilization notifications JSON ↗</a> · <a href={dataFileUrl('position-alert-notifications.json')} target="_blank" rel="noreferrer">Position alert notifications JSON ↗</a> · <a href={dataFileUrl('telegram-deliveries.json')} target="_blank" rel="noreferrer">Telegram delivery status JSON ↗</a> · <a href="https://github.com/Sberex/DeFiMon/actions/workflows/market-liquidity-monitor.yml" target="_blank" rel="noreferrer">Monitoring runs ↗</a></p>
    {loading ? <p role="status">Checking wallet positions…</p> : !portfolio ? <p className="recommendations-empty">Check a wallet address to configure position alerts.</p> : <>
      {!demo && savedWallet && <><LiquidityMonitorStatus wallet={savedWallet} /><LiquidityMonitorStatus wallet={savedWallet} kind="utilization" /></>}
      {demo && <p className="notice">Example positions are shown for illustration. Check a wallet address to save alerts.</p>}
      {persistence && !persistence.synced && persistence.message && <p className="notice">{persistence.message}</p>}
      {!entries.length && !retained.length && <p className="recommendations-empty">No active lending or deposit positions were found in Wallet Overview.</p>}
      <div className="protocol-list">{entries.map(entry => {
        const scope = { network: entry.network, protocol: entry.protocol.id, positionId: entry.position.id };
        const key = alertScopeKey(scope), saved = savedWallet?.alerts?.find(a => alertScopeKey(a) === key);
        return <article className={`protocol alert-position ${entry.protocol.id}`} key={`${portfolio.address}:${key}`}><div className="protocol-heading"><h3>{entry.protocol.name} · {entry.chain}</h3></div>{renderPosition(entry)}<AlertForm entry={entry} address={portfolio.address} saved={saved} snapshot={snapshot ?? portfolio} disabled={demo} onSaved={onSaved} /></article>;
      })}{retained.map(entry => {
        const key = alertScopeKey({ network: entry.network, protocol: entry.protocol.id, positionId: entry.position.id });
        const saved = savedAlerts?.find(a => alertScopeKey(a) === key);
        return <article className={`protocol alert-position ${entry.protocol.id}`} key={`${portfolio.address}:${key}`}>
          <div className="protocol-heading"><h3>{entry.protocol.name} · {entry.chain}</h3><span className="status">{entry.closed ? 'Closed position' : 'Position not verified'}</span></div>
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
