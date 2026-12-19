import { useState } from 'react';
import { apiUrl } from './api';
import { REBUILD_STARTED_EVENT } from './RebuildTracker';
import { historyStart, oneMonthEarlier, type HistorySchedule } from './history-schedule';
import { parseWalletHistory, type WalletHistoryResponse } from './wallet-history';
const time = (value: string | number) => { const date = new Date(value); return <time dateTime={date.toISOString()}>{date.toLocaleString(undefined, { timeZone: 'UTC' })} GMT</time>; };
/** Hours between daily rebuilds; kept in the saved preference for compatibility (the old snapshot interval field). */
export const DAILY_REBUILD_HOURS = 24;
/**
 * "Rebuild this wallet's history every day" (History). Only the preference is saved: the daily job
 * (.github/workflows/wallet-history-rebuild.yml) checks each wallet with the box on, reads its new transactions and
 * rebuilds the last three months. Wallet snapshots are no longer saved.
 */
export function HistoryScheduleControl({ busy, address, schedule, available, onSaved }: { busy: boolean; address: string | null; schedule?: HistorySchedule; available: boolean; onSaved: (response: WalletHistoryResponse) => void }) {
  const [saving, setSaving] = useState<boolean | null>(null), [message, setMessage] = useState(''), [error, setError] = useState('');
  const enabled = !!schedule?.enabled;
  const [extending, setExtending] = useState(false);
  const start = historyStart(Date.now(), schedule), earlier = oneMonthEarlier(start, Date.now());
  const monthText = (t: number) => new Date(t).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const dayText = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const [requesting, setRequesting] = useState(false);
  function watch(requestedAt = Date.now()) {
    window.dispatchEvent(new CustomEvent(REBUILD_STARTED_EVENT, { detail: { address, requestedAt } }));
  }
  async function rebuildNow() {
    if (!address || !available || requesting || extending || busy) return;
    setRequesting(true); setError(''); setMessage('');
    try {
      const response = await fetch(apiUrl(`/api/wallet-history/${address}/rebuild`), { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.rebuild !== 'started') throw new Error(result.error);
      watch(result.requestedAt);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'The rebuild could not be started. Try again.');
    } finally { setRequesting(false); }
  }
  /** "Add one more month": the rebuild reaches one month further back and, where the server can, starts now. */
  async function extend() {
    if (!address || !available || !enabled || extending || earlier === null) return;
    setExtending(true); setError(''); setMessage('');
    try {
      const response = await fetch(apiUrl(`/api/wallet-history/${address}/extend-history`), { method: 'POST' });
      const result = await response.json().catch(() => ({})) as WalletHistoryResponse & { error?: string; historyFrom?: string; rebuild?: string; requestedAt?: number };
      if (!response.ok || !result.wallet) throw new Error(result.error);
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0];
      onSaved(result);
      if (result.rebuild === 'started' || result.rebuild === 'already-started') watch(result.requestedAt);
      const month = monthText(Date.parse(result.historyFrom ?? new Date(earlier).toISOString()));
      setMessage(result.rebuild === 'started' ? `${month} added. A rebuild of this wallet has started; its progress shows below and the months update when it finishes.`
        : result.rebuild === 'already-started' ? `${month} added. It joins the rebuild started a few minutes ago, or the next one.`
        : `${month} added. It is downloaded and analysed at the next daily rebuild (about 01:17 GMT).`);
    } catch (e) { setError(e instanceof Error && e.message ? e.message : 'The extra month could not be added. Try again.'); }
    finally { setExtending(false); }
  }
  async function change(next: boolean) {
    if (!address || !available || saving !== null) return;
    setSaving(next); setError(''); setMessage('');
    try {
      const response = await fetch(apiUrl(`/api/wallet-history/${address}/history-schedule`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: next, intervalHours: DAILY_REBUILD_HOURS }) });
      const result: WalletHistoryResponse = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((result as { error?: string }).error);
      if (!result.wallet || result.wallet.address.toLowerCase() !== address.toLowerCase()) throw new Error();
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0];
      onSaved(result);
      setMessage(next ? 'Daily rebuild is on. The first rebuild runs at the next daily run.' : 'Daily rebuild is off. The history already rebuilt stays available.');
    } catch (e) { setError(e instanceof Error && e.message ? e.message : 'The setting could not be saved. Try again.'); }
    finally { setSaving(null); }
  }
  return <section className="protocol history-schedule" aria-label="History rebuild">
    <div className="alert-form">
      <fieldset disabled={!available || saving !== null}>
        <legend>History rebuild</legend>
        <div className="history-extend">
          <button type="button" disabled={busy || requesting || extending} onClick={rebuildNow}>
            {requesting ? 'Requesting rebuild…' : 'Rebuild History now'}
          </button>
          <small className="history-schedule-note">Refresh this wallet once without changing the daily schedule or adding earlier months.</small>
        </div>
        <div className="alert-option"><label><input type="checkbox" checked={saving ?? enabled} onChange={e => { void change(e.target.checked); }} />Rebuild this wallet’s history every day from its transactions</label></div>
      </fieldset>
      {!available ? <p className="history-schedule-note">Check a wallet address to use this option.</p> : <p className="history-schedule-note">When checked, DeFiMon checks the wallet once a day (about 01:17 GMT), reads every new transaction on the rebuilt networks and rebuilds the history from the 1st of the month three months back, or from the earlier month you added. When you check this wallet on the site, the transactions made since the last daily rebuild are loaded too and listed below; they join the month figures at the next daily rebuild.</p>}
      {available && schedule && enabled && <p className="alert-saved-at">Daily rebuild on since {time(schedule.enabledAt)}.</p>}
      <div className="history-extend">
        <button type="button" className="secondary" disabled={!available || !enabled || requesting || extending || earlier === null} onClick={() => { void extend(); }}>
          {extending ? 'Adding…' : earlier === null ? 'History reaches back 24 months (the limit)' : `Add one more month: ${monthText(earlier)}`}
        </button>
        <small className="history-schedule-note">{!enabled ? 'Turn on the daily rebuild to add earlier months.' : `History reaches back to ${dayText(start)}. Each added month downloads and analyses that month's transactions; the daily rebuild keeps it.`}</small>
      </div>
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </div>
  </section>;
}
