import { useEffect, useState } from 'react';
import type { SavedWallet } from './wallet-history';
import { monitoredAlerts, monitorStatus, type MonitorKind } from './monitor-status';
import { walletFetch } from './sign-in';
export function MonitorStatus({ wallet, kind }: { wallet: SavedWallet; kind: MonitorKind }) {
  const enabled = monitoredAlerts(wallet, kind).length > 0;
  const [state, setState] = useState<unknown>(null), [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    const load = async () => {
      try {
        const response = await walletFetch(wallet.address, `/api/monitor-status/${kind}/${wallet.address}?minute=${Math.floor(Date.now() / 60000)}`, { cache: 'no-store', signal: abort.signal });
        if (!response.ok) throw new Error(); const result = await response.json(); if (!abort.signal.aborted) { setState(result); setNow(Date.now()); }
      } catch { if (!abort.signal.aborted) { setState(null); setNow(Date.now()); } }
    };
    void load(); const timer = setInterval(() => { void load(); }, 60000);
    return () => { abort.abort(); clearInterval(timer); };
  }, [wallet.address, enabled, kind]);
  const status = monitorStatus(state, wallet, now, kind);
  const time = (value: string) => <time dateTime={value}>{new Date(value).toLocaleString(undefined, { timeZone: 'UTC' })} GMT</time>;
  return <section className="monitoring-status" aria-label={`${{ positions: 'Position', 'free-money': 'Free money', room: 'Full market' }[kind]} monitoring status`}><strong>{status.text}</strong>{status.lastRunAt && <p>Last tracker check: {time(status.lastRunAt)}</p>}{status.lastScheduledRunAt && <p>Last scheduled check: {time(status.lastScheduledRunAt)}</p>}{status.lastExternalRunAt && <p>Last external trigger check: {time(status.lastExternalRunAt)}</p>}</section>;
}
