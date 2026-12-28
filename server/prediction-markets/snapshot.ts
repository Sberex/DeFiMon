import {
  emptyDate,
  iso,
  missing,
  nextSettlements,
  type Asset,
  type ForecastDate,
  type ModelInput,
  type Quote,
  type Reliability,
  type Snapshot,
  type Touch,
} from '../../src/prediction-markets/shared.js';
import { type Listing } from './catalog.js';
import { checkBins, fitSurvival, screenBook } from './curves.js';
import { estimateBlend, type Calibration, type Direction } from './model.js';
import { createCollector, spotStatus, volOf, type Capture } from './sources.js';

export type Evidence = (
  end: number,
  now: number,
) => { calibration: Calibration; reliability: Reliability[]; scheduled?: Reliability[] };
export type EvidenceReader = (asset: Asset) => Promise<Evidence | undefined>;

function legs(c: Capture, l: Listing, now: number) {
  const used = new Set<string>();
  return l.contracts.map((contract) => {
    const quote = screenBook(contract, c.books.get(contract.yesTokenId), l.liquidity, now, c.at);
    if (used.has(contract.conditionId)) quote.reasons.push('DUPLICATE');
    used.add(contract.conditionId);
    return quote;
  });
}
function touchesOf(c: Capture, now: number) {
  return c.listings
    .filter((l) => (l.family === 'weekly' || l.family === 'touch') && l.end > now)
    .flatMap((l) =>
      legs(c, l, now).map((quote, i): Touch => {
        const contract = l.contracts[i],
          level = contract.strike,
          direction = contract.direction!;
        const weekly = l.family === 'weekly',
          path = c.path;
        let crossed = false;
        if (weekly) {
          if (!path || path.start !== l.start || path.through < Math.floor(c.at / 60000) * 60000)
            quote.reasons.push('INCOMPLETE_PATH');
          else if (direction === 'up' ? path.high >= level : path.low <= level) {
            quote.reasons.push('ALREADY_TOUCHED');
            crossed = true;
          }
          if (quote.rawProbability !== null && (quote.rawProbability < 0.025 || quote.rawProbability > 0.85))
            quote.reasons.push('EXTREME_PROBABILITY');
        }
        return {
          direction,
          level,
          startUtc: iso(contract.start ?? l.start),
          endUtc: iso(l.end),
          weekly,
          quote,
          rule: 'Binance one-minute ' + (direction === 'up' ? 'high ≥ level' : 'low ≤ level'),
          url: quote.url,
          status: crossed ? 'crossed' : quote.reasons.length ? 'excluded' : 'eligible',
        };
      }),
    );
}
function input(family: string, q: Quote, used: boolean, source = 'Polymarket'): ModelInput {
  return {
    family,
    tokenId: q.yesTokenId,
    source,
    outcome: family === 'Up/Down' ? 'Up' : 'Yes',
    observedUtc: q.bookUtc,
    url: q.url,
    used: used && !q.reasons.length,
    reasons: q.reasons,
  };
}

export function assembleSnapshot(c: Capture, now = c.at, lookup?: Evidence): Snapshot {
  const { asset, at } = c;
  const s = missing(asset, now);
  if (now - at >= 300000 || at > now) return missing(asset, now, 'STALE_SNAPSHOT');
  s.asOfUtc = iso(at);
  s.snapshotId = asset + '-' + at;
  s.spotStatus = spotStatus(c, now);
  s.spot = s.spotStatus === 'ok' ? c.spot : null;
  s.spotAsOfUtc = c.spotTime && Math.abs(c.spotTime) < 8.64e15 ? iso(c.spotTime) : null;
  s.dailyVolatility = volOf(c.closes);
  s.warnings = [...c.warnings];
  s.touches = touchesOf(c, now);
  const direction = c.listings.find((e) => e.family === 'up' && e.end > now);
  const up: Direction | undefined = direction
    ? { quote: legs(c, direction, now)[0], end: direction.end, source: direction.source }
    : undefined;
  s.dates = nextSettlements(now).map((slot): ForecastDate => {
    const end = Date.parse(slot.settleUtc);
    const matches = c.listings.filter((e) => e.end === end);
    const above = matches.filter((l) => l.family === 'above'),
      range = matches.filter((l) => l.family === 'range');
    const row = emptyDate(slot, at, 'NOT_LISTED');
    if (!nextSettlements(at).some((d) => d.date === slot.date)) return row;
    const a = above[0],
      r = range[0];
    row.aboveUrl = a?.url ?? null;
    row.binUrl = r?.url ?? null;
    row.liquidity = a?.liquidity ?? null;
    row.volume24h = a?.volume ?? null;
    row.quotes = above.flatMap((e) => legs(c, e, now)).sort((x, y) => x.strike - y.strike);
    row.bins = r ? legs(c, r, now).sort((x, y) => x.strike - y.strike) : [];
    const curve = fitSurvival(row.quotes);
    const bins = checkBins(row.bins, curve.brackets.median?.strikes);
    Object.assign(row, curve.prices);
    row.binCheck = bins.check;
    row.sensitivity = curve.sensitivity;
    row.brackets = curve.brackets;
    row.reasons = a ? [...curve.reasons] : [c.warnings.find((w) => w.startsWith('above.')) ?? 'NOT_LISTED'];
    if (a && row.quotes.filter((q) => q.fittedProbability !== null).length < 4) row.reasons.push('FEW_STRIKES');
    if (a && (a.volume === null || a.volume < 1000)) row.reasons.push('LOW_VOLUME');
    if (bins.check.status === 'conflict') row.reasons.push('BIN_CONFLICT');
    row.quality = row.median === null ? 'unavailable' : row.reasons.length ? 'caution' : 'ok';
    const inputs = [
      ...row.quotes.map((q) => input('Above', q, curve.prices.median !== null)),
      ...row.bins.map((q) => input('Price range', q, bins.prices.median !== null)),
      ...s.touches.filter((t) => t.weekly).map((t) => input('Hit price', t.quote, t.status === 'eligible')),
      ...(up ? [input('Up/Down', up.quote, true, up.source)] : []),
    ];
    const history = lookup?.(end, at);
    row.forecast = estimateBlend(
      { now: at, spot: s.spot, spotStatus: s.spotStatus, vol: s.dailyVolatility, up, touches: s.touches },
      end,
      curve,
      bins,
      inputs,
      history?.calibration,
    );
    row.reliability = history?.reliability ?? [];
    if (history?.scheduled?.length) row.scheduledReliability = history.scheduled;
    return row;
  });
  // Expire the browser copy before any accepted input crosses its own freshness limit.
  const inputs = s.dates.flatMap((r) => r.forecast.inputs);
  const expiries = inputs
    .filter((i) => i.observedUtc && !i.reasons.length)
    .map((i) => Date.parse(i.observedUtc!) + 300000);
  const touchExpiry = s.touches
    .filter((t) => t.status === 'eligible')
    .map((t) => Date.parse(t.quote.bookUtc!) + 300000);
  s.expiresUtc = iso(
    Math.min(
      at + 300000,
      ...expiries,
      ...touchExpiry,
      ...c.listings.filter((l) => l.end > now).map((l) => l.end),
      s.spotStatus === 'ok' ? c.spotTime! + 300000 : Infinity,
    ),
  );
  if (!c.books.size && c.warnings.length) {
    s.status = 'unavailable';
  } else if (now - at >= 120000) s.status = 'delayed';
  else
    s.status =
      s.warnings.length || s.dates.some((r) => r.median === null || r.forecast.status !== 'estimated')
        ? 'partial'
        : 'ok';
  return s;
}

export function createSnapshotService(collect = createCollector(), clock = Date.now, history?: EvidenceReader) {
  type Cache = { raw?: Capture; lookup?: Evidence; next: number; inFlight?: Promise<void>; failed?: boolean };
  const cache = new Map<Asset, Cache>();
  return async (asset: Asset) => {
    let entry = cache.get(asset);
    if (!entry) {
      entry = { next: 0 };
      cache.set(asset, entry);
    }
    const state = entry;
    if (clock() >= state.next && !state.inFlight) {
      state.inFlight = (async () => {
        try {
          const [raw, lookup] = await Promise.all([collect(asset), history?.(asset).catch(() => undefined)]);
          // Never merge quotes across batches. Retain the last coherent set only for a complete outage.
          if (!raw.books.size && raw.warnings.length && state.raw) state.failed = true;
          else {
            state.raw = raw;
            state.lookup = lookup;
            state.failed = false;
          }
        } catch {
          state.failed = true;
        }
        const now = clock();
        state.next = Math.min(now + 60000, Date.parse(nextSettlements(now)[0].settleUtc));
      })().finally(() => {
        state.inFlight = undefined;
      });
    }
    await state.inFlight;
    if (!state.raw) return missing(asset, clock());
    const snapshot = assembleSnapshot(state.raw, clock(), state.lookup);
    if (state.failed) {
      snapshot.warnings.push('REFRESH_FAILED');
      if (snapshot.status === 'ok') snapshot.status = 'partial';
    }
    return snapshot;
  };
}
