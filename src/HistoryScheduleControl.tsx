import { useEffect, useState } from 'react';
import { apiUrl } from './api';
import { nextScheduledSave, type HistorySchedule } from './history-schedule';
import { parseWalletHistory, type WalletHistoryResponse } from './wallet-history';
type ScheduleResponse = WalletHistoryResponse & { snapshot?: { file: string; savedAt: string; synced: boolean; location?: 'google-drive' | 'github' | 'local'; url?: string } | null; snapshotError?: string };
const savedWhere = (s: NonNullable<ScheduleResponse['snapshot']>) => s.location === 'google-drive' || s.file.startsWith('google-drive:') ? `to Google Drive as ${s.file.replace('google-drive:', '')}` : s.synced ? `to ${s.file}` : `to ${s.file} on the server (GitHub sync is not configured)`;
const time = (value: string | number) => { const date = new Date(value); return <time dateTime={date.toISOString()}>{date.toLocaleString(undefined, { timeZone: 'Europe/Kiev', timeZoneName: 'short' })}</time>; };
/**
 * "Save wallet history every N hours". Checking saves the loaded wallet now, then at the next full hour,
 * then every N hours from that hour. While checked, each Check wallet or Refresh you start also adds an extra save. Unchecking saves once more and stops. Only available for a loaded wallet.
 */
export function HistoryScheduleControl({ address, schedule, available, onSaved }: { address: string | null; schedule?: HistorySchedule; available: boolean; onSaved: (response: WalletHistoryResponse) => void }) {
  const [hours, setHours] = useState(() => String(schedule?.intervalHours ?? 1));
  const [saving, setSaving] = useState<boolean | null>(null), [message, setMessage] = useState(''), [error, setError] = useState('');
  const enabled = !!schedule?.enabled;
  useEffect(() => { setHours(String(schedule?.intervalHours ?? 1)); setMessage(''); setError(''); }, [address]);
  const interval = Number(hours), validInterval = Number.isSafeInteger(interval) && interval >= 1;
  async function change(next: boolean) {
    if (!address || !available || saving !== null) return;
    if (next && !validInterval) { setError('Enter a whole number of hours, 1 or more.'); return; }
    setSaving(next); setError(''); setMessage(next ? 'Saving the current wallet state and turning on automatic saves…' : 'Saving the current wallet state one last time…');
    try {
      const response = await fetch(apiUrl(`/api/wallet-history/${address}/history-schedule`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: next, intervalHours: next ? interval : schedule?.intervalHours ?? interval }) });
      const result: ScheduleResponse = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((result as { error?: string }).error);
      if (!result.wallet || result.wallet.address.toLowerCase() !== address.toLowerCase()) throw new Error();
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0];
      onSaved(result);
      if (result.snapshotError) { setMessage(''); setError(result.snapshotError); }
      else setMessage(result.snapshot ? `${next ? 'Saved' : 'Final state saved'} ${savedWhere(result.snapshot)}.${next ? '' : ' Automatic saves are off.'}` : next ? 'Automatic saves are on.' : 'Automatic saves are off.');
    } catch (e) { setMessage(''); setError(e instanceof Error && e.message ? e.message : 'The setting could not be saved. Try again.'); }
    finally { setSaving(null); }
  }
  const nextAt = schedule && enabled ? nextScheduledSave(schedule, Date.now()) : null;
  return <section className="protocol history-schedule" aria-label="Wallet history saving">
    <div className="alert-form">
      <fieldset disabled={!available || saving !== null}>
        <legend>Wallet history</legend>
        <div className="alert-option"><label><input type="checkbox" checked={saving ?? enabled} onChange={e => { void change(e.target.checked); }} />Save wallet history every</label><input aria-label="Save interval (hours)" type="number" min="1" step="1" inputMode="numeric" value={hours} disabled={saving ?? enabled} onChange={e => { setHours(e.target.value); setError(''); }} /><span>hours</span></div>
      </fieldset>
      {!available ? <p className="history-schedule-note">Check a wallet address to use this option.</p> : <p className="history-schedule-note">{enabled ? 'Uncheck to change the interval. ' : ''}When checked, the loaded wallet is saved now, then at the next full hour and every {validInterval ? interval : 'N'} hour{interval === 1 ? '' : 's'} after that. Each save is a full wallet check written as one file to the “DeFiMon wallet history” folder in the owner’s Google Drive (or to <a href="https://github.com/Sberex/DeFiMon/tree/main/analysis/wallet-history" target="_blank" rel="noreferrer">analysis/wallet-history ↗</a> on GitHub while Drive is unavailable; those files are moved to Drive later). Unchecking saves once more and stops. Saves run in GitHub Actions with the alert monitor, usually a few minutes after the hour; runs may be delayed or skipped, and missed hours are not saved later.</p>}
      {available && schedule && <p className="alert-saved-at">{enabled && <>Saving every {schedule.intervalHours} hour{schedule.intervalHours === 1 ? '' : 's'} since {time(schedule.enabledAt)}.{nextAt !== null && <> Next save: {time(nextAt)}.</>} </>}{schedule.lastSavedAt && <>Last saved: {time(schedule.lastSavedAt)}.</>}</p>}
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </div>
  </section>;
}
