import type { HistorySchedule } from './history-schedule';
import { HistoryScheduleControl } from './HistoryScheduleControl';
import type { WalletHistoryResponse } from './wallet-history';
import { WalletMonths } from './WalletMonths';
import { RebuildTracker } from './RebuildTracker';
import { useState } from 'react';
import './styles/history.css';

type HistoryProps = { address: string | null; demo: boolean; loading: boolean; schedule: HistorySchedule | null | undefined; onSaved: (response: WalletHistoryResponse) => void };
/**
 * History: the wallet rebuilt month by month from its own transactions (WalletMonths.tsx), with the daily-rebuild
 * “Add one more month” button at the top (it replaced the daily-rebuild checkbox). Saved wallet snapshots are retired; the history is built only from transactions.
 */
export function History({ address, demo, loading, schedule, onSaved }: HistoryProps) {
  const available = !!address && !demo && !loading;
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  return <>
    <HistoryScheduleControl key={address} busy={busy} address={address && !demo ? address : null} schedule={schedule ?? undefined} available={available} onSaved={onSaved} />
    {address && !demo && <RebuildTracker key={`progress-${address}`} address={address} onBusy={setBusy} onFinished={() => setReload(n => n + 1)} />}
    {!address || demo ? <section aria-label="History"><p className="notice">Check a wallet address to see its history.</p></section>
      : <section aria-label="History months" className="history"><p className="recommendations-intro">Month by month, rebuilt by reading every transaction backward from a fresh check of the wallet.</p><WalletMonths key={reload} address={address} enabled={!!schedule?.enabled} /></section>}
  </>;
}
