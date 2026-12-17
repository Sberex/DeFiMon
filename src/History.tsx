import type { HistorySchedule } from './history-schedule';
import { HistoryScheduleControl } from './HistoryScheduleControl';
import type { WalletHistoryResponse } from './wallet-history';
import { WalletMonths } from './WalletMonths';
import './styles/history.css';

type HistoryProps = { address: string | null; demo: boolean; loading: boolean; schedule: HistorySchedule | null | undefined; onSaved: (response: WalletHistoryResponse) => void };
/**
 * History: the wallet rebuilt month by month from its own transactions (WalletMonths.tsx), with the daily-rebuild
 * checkbox at the top. Saved wallet snapshots are retired; the history is built only from transactions.
 */
export function History({ address, demo, loading, schedule, onSaved }: HistoryProps) {
  const available = !!address && !demo && !loading;
  return <>
    <HistoryScheduleControl address={address && !demo ? address : null} schedule={schedule ?? undefined} available={available} onSaved={onSaved} />
    {!address || demo ? <section aria-label="History"><p className="notice">Check a wallet address to see its history.</p></section>
      : <section aria-label="History months" className="history"><p className="recommendations-intro">Month by month, rebuilt by reading every transaction backward from a fresh check of the wallet. Covers the last 3 months from the 1st.</p><WalletMonths address={address} enabled={!!schedule?.enabled} /></section>}
  </>;
}
