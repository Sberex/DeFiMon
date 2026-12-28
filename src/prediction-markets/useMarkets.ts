import { useCallback, useEffect, useRef, useState } from 'react';
import { apiUrl } from '../api';
import {
  assets,
  fields,
  missing,
  nextSettlements,
  ordered,
  rule,
  safeMarketUrl,
  type Asset,
  type Snapshot,
} from './shared';

type Loaded = { data: Snapshot; failed: boolean };
type Selection = { asset: Asset; date: string };
function selection(): Selection {
  const query = new URLSearchParams(location.search);
  return { asset: query.get('asset') === 'ETH' ? 'ETH' : 'BTC', date: query.get('date') ?? '' };
}
function updateUrl({ asset, date }: Selection, push = false) {
  const url = new URL(location.href);
  url.searchParams.delete('wallet');
  url.searchParams.delete('tokens');
  url.searchParams.set('section', 'prediction-markets');
  url.searchParams.set('asset', asset);
  url.searchParams.set('date', date);
  if (location.href !== url.href) history[push ? 'pushState' : 'replaceState'](history.state, '', url);
}
export function isSnapshot(data: Snapshot, asset: Asset) {
  if (
    !data ||
    data.asset !== asset ||
    data.schemaVersion !== '1.2' ||
    data.pair !== asset + 'USDT' ||
    !Array.isArray(data.dates) ||
    data.dates.length !== 7 ||
    !Array.isArray(data.touches) ||
    !Array.isArray(data.warnings) ||
    ![data.asOfUtc, data.servedUtc, data.expiresUtc].every((t) => Number.isFinite(Date.parse(t)))
  )
    return false;
  const slots = nextSettlements(Date.parse(data.servedUtc));
  return data.dates.every((r, i) => {
    const f = r.forecast;
    return (
      r.date === slots[i].date &&
      Date.parse(r.settleUtc) === Date.parse(slots[i].settleUtc) &&
      r.rule === rule &&
      ordered(r) &&
      f &&
      ordered(f) &&
      Array.isArray(f.inputs) &&
      Array.isArray(f.fallbackFields) &&
      Array.isArray(r.bins) &&
      Array.isArray(r.quotes) &&
      Array.isArray(r.reliability) &&
      [r.aboveUrl, r.binUrl].every((url) => url === null || safeMarketUrl(url)) &&
      fields.every((k) => f.fallbackFields.includes(k) === (r[k] === null && f[k] !== null))
    );
  });
}
export function currentData(loaded: Loaded | undefined, asset: Asset, now: number) {
  if (!loaded) return missing(asset, now, 'LOADING');
  const s = loaded.data;
  const age = now - Date.parse(s.asOfUtc);
  if (
    age >= 300000 ||
    now >= Date.parse(s.expiresUtc) ||
    age < -60000 ||
    Date.parse(s.dates[0].settleUtc) <= now
  ) {
    const gap = missing(asset, now, 'STALE_SNAPSHOT');
    for (const row of gap.dates) {
      const old = s.dates.find((d) => d.date === row.date);
      if (old) {
        row.aboveUrl = old.aboveUrl;
        row.binUrl = old.binUrl;
      }
    }
    return gap;
  }
  if (s.status === 'unavailable') return s;
  if (loaded.failed || age >= 120000)
    return {
      ...s,
      status: age >= 120000 ? ('delayed' as const) : ('partial' as const),
      warnings: loaded.failed ? [...new Set([...s.warnings, 'REFRESH_FAILED'])] : s.warnings,
    };
  return s;
}
export function useMarkets() {
  const [loaded, setLoaded] = useState<Partial<Record<Asset, Loaded>>>({});
  const [now, setNow] = useState(Date.now);
  const [pending, setPending] = useState(false);
  const [selected, setSelected] = useState(selection);
  const [notice, setNotice] = useState('');
  const refresh = useRef<() => void>(() => {});
  const slots = nextSettlements(now);
  const date = slots.some((s) => s.date === selected.date) ? selected.date : slots[0].date;
  const select = useCallback((asset: Asset, date: string) => {
    setSelected({ asset, date });
    updateUrl({ asset, date }, true);
    setNotice('');
  }, []);
  useEffect(() => {
    if (selected.date !== date) {
      if (selected.date)
        setNotice('That settlement is outside the next seven dates. Showing the first future date.');
      setSelected({ ...selected, date });
    }
    updateUrl({ ...selected, date });
  }, [selected, date]);
  useEffect(() => {
    let active = true,
      generation = 0;
    let controller: AbortController | undefined;
    function poll() {
      if (document.hidden || !active) return;
      const request = ++generation;
      controller?.abort();
      controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]);
      setPending(true);
      void Promise.all(
        assets.map(async (asset) => {
          try {
            const response = await fetch(apiUrl('/api/prediction-markets?asset=' + asset), {
              signal,
              credentials: 'omit',
              referrerPolicy: 'no-referrer',
              cache: 'no-store',
            });
            if (!response.ok && response.status !== 503) throw Error('Unavailable');
            const data: Snapshot = await response.json();
            if (!isSnapshot(data, asset)) throw Error('Invalid snapshot');
            if (!active || request !== generation) return;
            setLoaded((prev) => {
              const prior = prev[asset];
              if (
                prior &&
                prior.data.status !== 'unavailable' &&
                (Date.parse(prior.data.asOfUtc) > Date.parse(data.asOfUtc) ||
                  (data.status === 'unavailable' && Date.parse(prior.data.expiresUtc) > Date.now()))
              )
                return { ...prev, [asset]: { ...prior, failed: true } };
              return { ...prev, [asset]: { data, failed: false } };
            });
          } catch {
            if (!active || request !== generation) return;
            setLoaded((prev) => ({
              ...prev,
              [asset]: { data: prev[asset]?.data ?? missing(asset, Date.now()), failed: true },
            }));
          }
          setNow(Date.now());
        }),
      ).finally(() => {
        if (active && request === generation) setPending(false);
      });
    }
    const reset = () => {
      setNow(Date.now());
      poll();
    };
    const back = () => {
      if (new URLSearchParams(location.search).get('section') === 'prediction-markets') setSelected(selection());
    };
    refresh.current = reset;
    poll();
    const timer = window.setInterval(poll, 60000);
    const tick = window.setInterval(() => setNow(Date.now()), 5000);
    document.addEventListener('visibilitychange', reset);
    window.addEventListener('popstate', back);
    return () => {
      active = false;
      controller?.abort();
      clearInterval(timer);
      clearInterval(tick);
      document.removeEventListener('visibilitychange', reset);
      window.removeEventListener('popstate', back);
    };
  }, []);
  const first = slots[0].settleUtc;
  useEffect(() => {
    const timer = window.setTimeout(() => refresh.current(), Math.max(1, Date.parse(first) - Date.now() + 5));
    return () => clearTimeout(timer);
  }, [first]);
  // Recheck immediately when any live input reaches five minutes between polls.
  useEffect(() => {
    if (pending) return;
    const at = Date.now();
    const expiries = Object.values(loaded)
      .filter((l) => !l.failed && l.data.status !== 'unavailable')
      .map((l) => Date.parse(l.data.expiresUtc))
      .filter((t) => t > at && t < at + 60000 && t < Date.parse(first));
    if (!expiries.length) return;
    const timer = window.setTimeout(() => refresh.current(), Math.min(...expiries) - at + 50);
    return () => clearTimeout(timer);
  }, [first, loaded, pending]);
  const snapshots = { BTC: currentData(loaded.BTC, 'BTC', now), ETH: currentData(loaded.ETH, 'ETH', now) };
  return {
    snapshots,
    asset: selected.asset,
    date,
    select,
    notice,
    now,
    pending,
    refresh: () => refresh.current(),
  };
}
