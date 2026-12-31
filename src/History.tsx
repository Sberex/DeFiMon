import type { HistorySchedule } from './history-schedule';
import { HistoryScheduleControl } from './HistoryScheduleControl';
import type { WalletHistoryResponse } from './wallet-history';
import { WalletMonths } from './WalletMonths';
import { RebuildTracker } from './RebuildTracker';
import { useState } from 'react';
import { MyAnswers } from './MyAnswers';
import { OwnerBar } from './SignIn';
import { useOwner } from './sign-in';
import './styles/history.css';

type HistoryProps = { address: string | null; demo: boolean; loading: boolean; schedule: HistorySchedule | null | undefined; onSaved: (response: WalletHistoryResponse) => void };
/**
 * History: the wallet rebuilt month by month from its own transactions (WalletMonths.tsx), with the daily-rebuild
 * “Add one more month” button at the top (it replaced the daily-rebuild checkbox). Saved wallet snapshots are retired; the history is built only from transactions.
 */
export function History({ address, demo, loading, schedule, onSaved }: HistoryProps) {
  const available = !!address && !demo && !loading;
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0), shown = demo ? null : address, { signedIn } = useOwner(shown);
  return <>
    {shown && <OwnerBar key={`owner-${shown}`} address={shown} page="History" />}
    <HistoryScheduleControl key={address} busy={busy} address={address && !demo ? address : null} schedule={schedule ?? undefined} available={available} onSaved={onSaved} />
    {address && !demo && <RebuildTracker key={`progress-${address}`} address={address} onBusy={setBusy} onFinished={() => setReload(n => n + 1)} />}
    {shown && signedIn && <MyAnswers key={`answers-${shown}`} address={shown} />}
    {!address || demo ? <section aria-label="History"><p className="notice">Check a wallet address to see its history.</p></section>
      : <section aria-label="History months" className="history"><p className="recommendations-intro">Month by month, rebuilt by reading every transaction backward from a fresh check of the wallet.</p><WalletMonths key={reload} address={address} enabled={!!schedule?.enabled} /></section>}
  </>;
}
