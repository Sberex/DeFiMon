import parameters from '../config/config.json' with { type: 'json' };
import { useEffect, useRef, useState } from 'react';
import { walletFetch } from './sign-in';
import { placeNames } from './networks';
import { isRebuildActive, REBUILD_WATCH_MS, parseRebuildProgress, type RebuildProgress } from './wallet-months';

/** Fired by the manual and extra-month controls when a rebuild was started, so the tracker starts watching at once. */
export const REBUILD_STARTED_EVENT = 'defimon:history-rebuild-started';
const POLL_MS = parameters.walletHistory.progressSeconds * 1000, SHOW_FINISHED_MS = parameters.walletHistory.showFinishedMinutes * 60_000;
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' GMT';
const stepText: Record<RebuildProgress['networks'][number]['step'], string> = { waiting: 'waiting', scan: 'finding transactions', receipts: 'downloading', decode: 'decoding', done: 'done' };

/**
 * Live tracker of the wallet's history rebuild (GitHub Actions job → "<wallet>-progress.json" → GET /progress):
 * shown while a rebuild runs, while one that was just started is still queued, and for a while after it finished.
 * Polls every 15 seconds only while there is something to watch; reloads the months when the rebuild finishes.
 */
export function RebuildTracker({ address, onBusy, onFinished }: { address: string; onBusy: (busy: boolean) => void; onFinished: () => void }) {
  const [progress, setProgress] = useState<RebuildProgress | null>(null);
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const lastStatus = useRef<string | null>(null);
  useEffect(() => {
    const start = (e: Event) => {
      const detail = (e as CustomEvent<{address: string; requestedAt: number}>).detail;
      if (detail.address.toLowerCase() !== address.toLowerCase()) return;
      setWaitingSince(detail.requestedAt);
      setTick(t => t + 1);
    };
    window.addEventListener(REBUILD_STARTED_EVENT, start);
    return () => window.removeEventListener(REBUILD_STARTED_EVENT, start);
  }, [address]);
  useEffect(() => {
    const controller = new AbortController();
    walletFetch(address, `/api/wallet-history/${address}/progress`, { signal: controller.signal, cache: 'no-store' })
      .then(async r => r.ok ? parseRebuildProgress(await r.json()) : null)
      .then(p => {
        if (controller.signal.aborted || !p || p.address.toLowerCase() !== address.toLowerCase()) return;
        // Drive can still return the previous job while the requested workflow is queued.
        if (waitingSince !== null && Date.parse(p.startedAt) < waitingSince) return;
        setProgress(p);
        if (p.status === 'done' && (lastStatus.current === 'running' || waitingSince !== null)) onFinished();
        lastStatus.current = p.status;
        setWaitingSince(null);
      })
      .catch(() => { /* keep the last state; the next poll tries again */ });
    return () => controller.abort();
  }, [address, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const running = isRebuildActive(progress);
  const waiting = waitingSince !== null && Date.now() - waitingSince < REBUILD_WATCH_MS;
  useEffect(() => { onBusy(running || waiting); }, [running, waiting, onBusy]);
  useEffect(() => {
    if (!running && !waiting) return;
    const id = window.setTimeout(() => setTick(t => t + 1), POLL_MS);
    return () => window.clearTimeout(id);
  }, [running, waiting, tick]);
  if (!running && !waiting && (waitingSince !== null || progress?.status === 'running')) {
    return <p role="alert" className="notice">No rebuild update for six hours. Completion is unconfirmed. You can request another rebuild.</p>;
  }
  const recent = progress && progress.status !== 'running' && progress.finishedAt && Date.now() - Date.parse(progress.finishedAt) < SHOW_FINISHED_MS;
  if (!running && !waiting && !recent && progress?.status !== 'failed') return null;
  const from = progress ? new Date(progress.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null;
  return <section className="protocol rebuild-tracker" aria-label="History rebuild progress">
    {waiting && !running ? <>
      <div className="section-label"><h2>Rebuild starting</h2><span>checks every {parameters.walletHistory.progressSeconds} seconds</span></div>
      <p className="history-schedule-note">The rebuild has been started and is waiting for a GitHub runner (usually under a minute, longer when another wallet is being rebuilt).</p>
      <div className="rebuild-bar" role="progressbar" aria-label="Rebuild progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}><span style={{ width: '2%' }} /></div>
    </> : progress && <>
      <div className="section-label"><h2>{progress.status === 'running' ? 'Rebuild in progress' : progress.status === 'done' ? 'Rebuild finished' : 'Rebuild failed'}</h2>
        <span>{progress.status === 'failed' ? new Date(progress.finishedAt ?? progress.updatedAt).toUTCString() : progress.status === 'running' ? `started ${time(progress.startedAt)} · updated ${time(progress.updatedAt)} · checks every ${parameters.walletHistory.progressSeconds} seconds` : `finished ${time(progress.finishedAt!)}`}</span></div>
      <p className="history-schedule-note">{progress.status === 'running' ? `${progress.step} · history from ${from}` : progress.status === 'done' ? `The months below now reach back to ${from}.` : progress.error ?? 'The rebuild stopped with an error.'}</p>
      {running && Date.now() - Date.parse(progress.updatedAt) >= 30 * 60_000 &&
        <p className="history-schedule-note">This step is taking longer than usual. History is still checking for completion and will refresh automatically.</p>}
      <div className={`rebuild-bar ${progress.status}`} role="progressbar" aria-label="Rebuild progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}><span style={{ width: `${Math.max(2, progress.percent)}%` }} /></div>
      <ul className="rebuild-networks">{progress.networks.map(n => <li key={n.network} className={n.step}>
        <strong>{placeNames[n.network] ?? n.network}</strong> {n.network === 'hyperliquid' && n.step === 'scan' ? 'reading its records' : stepText[n.step]}{n.total && n.total > 1 && n.step !== 'done' ? ` ${(n.done ?? 0).toLocaleString('en-US')} of ${n.total.toLocaleString('en-US')}` : ''}
      </li>)}<li className="percent">{progress.percent}%</li></ul>
    </>}
  </section>;
}
