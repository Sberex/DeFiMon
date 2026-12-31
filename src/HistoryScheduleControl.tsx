import { useState } from 'react';
import { walletFetch } from './sign-in';
import { REBUILD_STARTED_EVENT } from './RebuildTracker';
import { MAX_HISTORY_MONTHS, firstHistoryStart, historyStart, oneMonthEarlier, earliestAddedMonth, type HistorySchedule } from './history-schedule';
import { parseWalletHistory, type WalletHistoryResponse } from './wallet-history';
/** The button's words when no month can be added: the usual limit, or a history that was set to reach further back. */
export const historyLimitText = (start: number, now: number) => start < earliestAddedMonth(now) ? `History reaches back to ${new Date(start).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}` : `History reaches back ${MAX_HISTORY_MONTHS} months (the limit)`;
const time = (value: string | number) => { const date = new Date(value); return <time dateTime={date.toISOString()}>{date.toLocaleString(undefined, { timeZone: 'UTC' })} GMT</time>; };
/**
 * History rebuild controls. "Add one more month: <month>" replaced the daily-rebuild checkbox (21 Dec 2026): on a new
 * wallet the first press turns the daily rebuild on and downloads the history from the 1st of the previous month;
 * each later press reaches one month further back. The daily job (.github/workflows/wallet-history-rebuild.yml)
 * then checks the wallet every day and adds its new transactions. "Stop rebuild" (shown while it is
 * on) turns the daily rebuild off through POST /history-schedule; the months already rebuilt stay.
 */
export function HistoryScheduleControl({ busy, address, schedule, available, onSaved }: { busy: boolean; address: string | null; schedule?: HistorySchedule; available: boolean; onSaved: (response: WalletHistoryResponse) => void }) {
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const enabled = !!schedule?.enabled;
  const [extending, setExtending] = useState(false), [stopping, setStopping] = useState(false);
  const now = Date.now(), start = historyStart(now, schedule);
  // Without the daily rebuild the button starts the history at the 1st of the previous month (or keeps an earlier start).
  const earlier = enabled ? oneMonthEarlier(start, now) : Math.min(firstHistoryStart(now), schedule?.historyFrom ? Date.parse(schedule.historyFrom) : Infinity);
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
      const response = await walletFetch(address, `/api/wallet-history/${address}/rebuild`, { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.rebuild !== 'started') throw new Error(result.error);
      watch(result.requestedAt);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'The rebuild could not be started. Try again.');
    } finally { setRequesting(false); }
  }
  /** "Add one more month": turns the daily rebuild on if needed, reaches one month further back and, where the server can, starts now. */
  async function extend() {
    if (!address || !available || extending || earlier === null) return;
    setExtending(true); setError(''); setMessage('');
    try {
      const response = await walletFetch(address, `/api/wallet-history/${address}/extend-history`, { method: 'POST' });
      const result = await response.json().catch(() => ({})) as WalletHistoryResponse & { error?: string; historyFrom?: string; rebuild?: string; requestedAt?: number };
      if (!response.ok || !result.wallet) throw new Error(result.error);
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0];
      onSaved(result);
      if (result.rebuild === 'started' || result.rebuild === 'already-started') watch(result.requestedAt);
      const month = monthText(Date.parse(result.historyFrom ?? new Date(earlier).toISOString()));
      const first = enabled ? '' : ' Daily rebuild is on.';
      setMessage(result.rebuild === 'started' ? `${month} added.${first} The history download has started; its progress shows below and the months update when it finishes.`
        : result.rebuild === 'already-started' ? `${month} added.${first} It joins the rebuild started a few minutes ago, or the next one.`
        : `${month} added.${first} It is downloaded and analysed at the next daily rebuild (about 01:17 GMT).`);
    } catch (e) { setError(e instanceof Error && e.message ? e.message : 'The extra month could not be added. Try again.'); }
    finally { setExtending(false); }
  }
  /** "Stop rebuild": turns the daily rebuild off. The months already rebuilt and the history start stay saved. */
  async function stop() {
    if (!address || !available || !enabled || stopping || extending) return;
    setStopping(true); setError(''); setMessage('');
    try {
      const response = await walletFetch(address, `/api/wallet-history/${address}/history-schedule`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false, intervalHours: 24 }) });
      const result: WalletHistoryResponse & { error?: string } = await response.json().catch(() => ({}));
      if (!response.ok || !result.wallet || result.wallet.address.toLowerCase() !== address.toLowerCase()) throw new Error(result.error);
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0];
      onSaved(result);
      setMessage('Daily rebuild stopped. The history already rebuilt stays below; press “Add one more month” to turn it on again.');
    } catch (e) { setError(e instanceof Error && e.message ? e.message : 'The daily rebuild could not be stopped. Try again.'); }
    finally { setStopping(false); }
  }
  return <section className="protocol history-schedule" aria-label="History rebuild">
    <div className="alert-form">
      <div className="history-rebuild-header">
        <div>
          <h2>History rebuild</h2>
          <p className="history-schedule-note">Refresh this wallet once. Your daily schedule and history range stay the same.</p>
        </div>
        <button type="button" className="history-rebuild-now" disabled={!available || busy || requesting || extending} onClick={rebuildNow}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 4v6h-6M3 20v-6h6M21 10a9.25 9.25 0 0 0-16.7-3M3 14a9.25 9.25 0 0 0 16.7 3" />
          </svg>
          {requesting ? 'Requesting rebuild…' : 'Rebuild History now'}
        </button>
      </div>
      <div className="history-extend">
        <button type="button" className="secondary history-add-month" disabled={!available || requesting || extending || stopping || earlier === null} onClick={() => { void extend(); }}>
          {extending ? 'Adding…' : earlier === null ? historyLimitText(start, now) : `Add one more month: ${monthText(earlier)}`}
        </button>
        {available && enabled && <button type="button" className="secondary history-stop" disabled={stopping || extending || requesting} onClick={() => { void stop(); }}>{stopping ? 'Stopping…' : 'Stop rebuild'}</button>}
      </div>
      <p className="history-schedule-note">{!available ? 'Check a wallet address to use this option.'
        : enabled ? `History reaches back to ${dayText(start)}. DeFiMon rebuilds it every day around 01:17 GMT; new transactions appear below and enter the monthly totals after the next rebuild.`
        : 'Press the button to start collecting this wallet’s history: its transactions are downloaded back to the 1st of that month, then DeFiMon adds new ones every day around 01:17 GMT. Press again to reach one more month back.'}</p>
      {available && schedule && enabled && <p className="alert-saved-at">Daily rebuild on since {time(schedule.enabledAt)}.</p>}
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </div>
  </section>;
}
