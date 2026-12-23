import { placeNames, type HistoryPlace } from '../../src/networks.js';
import type { RebuildNetworkProgress, RebuildProgress } from '../../src/wallet-months.js';
import type { RebuildProgressEvent } from './engine.js';

/**
 * Turns the engine's progress events into the live tracker file. Each network counts for an equal share of 85%
 * (scan 50%, receipts 30%, decoding 20% of its share); prices, rebuild and saving the report make up the rest.
 */
export function createProgressTracker(address: string, networks: HistoryPlace[], from: number, now: () => number = Date.now) {
  const iso = (t: number) => new Date(t).toISOString(), name = (n: HistoryPlace) => placeNames[n] ?? n;
  const startedAt = iso(now());
  const rows: RebuildNetworkProgress[] = networks.map(network => ({ network, step: 'waiting', done: null, total: null }));
  let tail = 0, step = 'Starting', status: RebuildProgress['status'] = 'running', error: string | undefined, finishedAt: string | undefined;
  const share = (r: RebuildNetworkProgress) => {
    const f = r.total ? Math.min(1, (r.done ?? 0) / r.total) : 0;
    return r.step === 'done' ? 1 : r.step === 'scan' ? 0.5 * f : r.step === 'receipts' ? 0.5 + 0.3 * f : r.step === 'decode' ? 0.8 + 0.2 * f : 0;
  };
  return {
    event(e: RebuildProgressEvent) {
      if (e.network && ['scan', 'receipts', 'decode'].includes(e.stage)) {
        const r = rows.find(x => x.network === e.network); if (!r) return;
        for (const before of rows) { if (before === r) break; before.step = 'done'; before.done = before.total = null; }
        r.step = e.stage as RebuildNetworkProgress['step']; r.done = e.done ?? null; r.total = e.total ?? null;
        const what = e.network === 'hyperliquid' ? 'reading account values and transfers' : e.stage === 'scan' ? 'finding transactions' : e.stage === 'receipts' ? 'downloading transactions' : 'decoding transactions';
        step = `${name(e.network)}: ${what}${e.total && e.total > 1 ? ` (${(e.done ?? 0).toLocaleString('en-US')} of ${e.total.toLocaleString('en-US')})` : ''}`;
      } else {
        for (const r of rows) { r.step = 'done'; r.done = r.total = null; }
        if (e.stage === 'prices') { tail = 0; step = 'Loading hourly prices'; }
        else if (e.stage === 'rebuild') { tail = 0.05; step = `${e.network ? name(e.network) : ''}: rebuilding month by month`.replace(/^: /, ''); }
        else if (e.stage === 'report') { tail = 0.1; step = 'Building the report and saving it'; }
      }
    },
    finish(ok: boolean, message?: string) { status = ok ? 'done' : 'failed'; finishedAt = iso(now()); step = ok ? 'Finished' : 'Failed'; if (!ok) error = message; if (ok) { for (const r of rows) r.step = 'done'; tail = 0.15; } },
    snapshot(): RebuildProgress {
      const perNetwork = rows.length ? rows.reduce((s, r) => s + share(r), 0) / rows.length : 1;
      const percent = status === 'done' ? 100 : Math.min(99, Math.round((perNetwork * 0.85 + tail) * 100));
      return { version: 1, address: address.toLowerCase(), status, startedAt, updatedAt: iso(now()), ...(finishedAt ? { finishedAt } : {}), from: iso(from * 1000), step, percent, networks: rows.map(r => ({ ...r })), ...(error ? { error } : {}) };
    },
  };
}
