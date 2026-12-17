import { useState } from 'react';
import { apiUrl } from './api';
import type { HistorySchedule } from './history-schedule';
import { parseWalletHistory, type WalletHistoryResponse } from './wallet-history';
const time = (value: string | number) => { const date = new Date(value); return <time dateTime={date.toISOString()}>{date.toLocaleString(undefined, { timeZone: 'Europe/Kiev', timeZoneName: 'short' })}</time>; };
/** Hours between daily rebuilds; kept in the saved preference for compatibility (the old snapshot interval field). */
export const DAILY_REBUILD_HOURS = 24;
/**
 * "Rebuild this wallet's history every day" (History). Only the preference is saved: the daily job
 * (.github/workflows/wallet-history-rebuild.yml) checks each wallet with the box on, reads its new transactions and
 * rebuilds the last three months. Wallet snapshots are no longer saved.
 */
export function HistoryScheduleControl({ address, schedule, available, onSaved }: { address: string | null; schedule?: HistorySchedule; available: boolean; onSaved: (response: WalletHistoryResponse) => void }) {
  const [saving, setSaving] = useState<boolean | null>(null), [message, setMessage] = useState(''), [error, setError] = useState('');
  const enabled = !!schedule?.enabled;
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
        <div className="alert-option"><label><input type="checkbox" checked={saving ?? enabled} onChange={e => { void change(e.target.checked); }} />Rebuild this wallet’s history every day from its transactions</label></div>
      </fieldset>
      {!available ? <p className="history-schedule-note">Check a wallet address to use this option.</p> : <p className="history-schedule-note">When checked, DeFiMon checks the wallet once a day (about 03:17 Kyiv time), reads every new transaction on the rebuilt networks and rebuilds the last three months from the 1st. When you check this wallet on the site, the transactions made since the last daily rebuild are loaded too and listed below; they join the month figures at the next daily rebuild.</p>}
      {available && schedule && enabled && <p className="alert-saved-at">Daily rebuild on since {time(schedule.enabledAt)}.</p>}
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </div>
  </section>;
}
