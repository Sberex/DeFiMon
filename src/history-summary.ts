import type { MerklOpportunity, MerklRewards, Portfolio, Risk } from './types';
import type { WalletSnapshotReason } from './history-schedule';
import { applyMerklApr } from './merkl-rates';
import { overviewProtocols } from './risk-assessment';
import { annualizedNplApr } from './monthly-interest';
import { portfolioTotals } from './portfolio-totals';
import { positionRows } from './components/institutional/position-rows';
import { networkNames, portfolioNetwork } from './networks';

/**
 * History section data. Each saved wallet snapshot (Google Drive "DeFiMon wallet history") becomes one small
 * summary point: the Wallet overview headline figures plus one line per position, computed with the same code
 * as Wallet overview (portfolioTotals, positionRows). The page loads only these points (a few hundred bytes
 * per snapshot), never the full snapshots.
 *
 * Unknown is never zero: a figure that Wallet overview would show as Unavailable is null here. A snapshot whose
 * check was incomplete is kept with `partial: true` and the reasons in `issues`; charts and changes skip it.
 */
export interface HistoryPositionPoint {
  /** protocol:chain:position id, stable across snapshots. */
  key: string;
  protocol: string;
  chain: string;
  label: string;
  netUsd: number | null;
  monthlyNplUsd: number | null;
  /** Fraction (0.05 = 5%), as Wallet overview's position APR. */
  apr: number | null;
  healthFactor: number | null;
  risk: Risk;
}
/** Bump when the summary arithmetic changes: the monitor then recomputes older points from their snapshots. */
export const HISTORY_FORMULA = 3;
export const MERKL_LOST_ISSUE = 'Merkl reward rates were not saved with this snapshot, so Monthly NPL and APR are unavailable';
export const MERKL_ESTIMATED_ISSUE = 'Merkl reward rates estimated from the latest save that has them';
export interface HistoryPoint {
  /** HISTORY_FORMULA used for this point; missing = 1. */
  formula?: number;
  /** Snapshot file name in Drive. */
  file: string;
  savedAt: string;
  reason: WalletSnapshotReason;
  netValueUsd: number | null;
  suppliedUsd: number | null;
  borrowedUsd: number | null;
  monthlyNplUsd: number | null;
  /** Portfolio APR as a fraction. */
  apr: number | null;
  /** Lowest numeric health factor of borrowing positions; null when none is readable. */
  lowestHealthFactor: number | null;
  partial: boolean;
  issues: string[];
  positions: HistoryPositionPoint[];
}
export interface HistorySummaryFile { version: 1; address: string; updatedAt: string; points: HistoryPoint[] }
export interface SnapshotInput { version?: number; address: string; savedAt: string; reason: WalletSnapshotReason; portfolio: Portfolio; rewards: MerklRewards | null }

const round = (n: number | null, digits: number) => n === null || !Number.isFinite(n) ? null : Number(n.toFixed(digits));
const usd = (n: number | null) => round(n, 2);

/**
 * `merklReference`: the Merkl campaigns of the wallet's latest snapshot that saved them. Snapshots saved before
 * 16 Dec 2026 (version 2) dropped their own campaigns; with a reference their Monthly NPL and APR are estimated
 * with those campaigns (labelled), otherwise they stay Unavailable.
 */
export function summarizeSnapshot(snapshot: SnapshotInput, file: string, merklReference?: MerklOpportunity[] | null): HistoryPoint {
  const lost = (snapshot.version ?? 2) < 3 && !!snapshot.rewards && !snapshot.rewards.opportunities;
  const estimated = lost && !!merklReference;
  const rewards = estimated ? { ...snapshot.rewards!, opportunities: merklReference! } : snapshot.rewards;
  const full = applyMerklApr(snapshot.portfolio, rewards).portfolio;
  const data: Portfolio = { ...full, protocols: overviewProtocols(full.protocols) };
  const t = portfolioTotals(data, rewards);
  const knownBalances = t.hasKnownTotals && (t.pricedPositions.length > 0 || !t.missingValuations);
  const rows = positionRows(data.protocols, networkNames[portfolioNetwork(data.chain)]);
  const issues: string[] = [];
  for (const p of data.protocols) if (p.status !== 'ok' || p.balanceDiscoveryComplete === false) issues.push(`${p.name}${p.chain ? ` · ${p.chain}` : ''}: not fully checked`);
  for (const n of data.networks ?? []) if (n.status !== 'ok') issues.push(`${n.chain}: network not read`);
  for (const w of data.wallets ?? []) {
    if (w.status !== 'ok') issues.push(`Wallet tokens${w.chain ? ` · ${w.chain}` : ''}: not fully checked`);
    if (w.pendle && w.pendle.status !== 'ok') issues.push(`Pendle${w.chain ? ` · ${w.chain}` : ''}: not fully checked`);
  }
  if (t.missingValuations > 0) issues.push(`${t.missingValuations} position${t.missingValuations === 1 ? '' : 's'} without a USD price`);
  if (t.missingWalletValues > 0) issues.push(`${t.missingWalletValues} wallet token${t.missingWalletValues === 1 ? '' : 's'} without a USD price`);
  if (t.rewardBalances.partial) issues.push('Merkl rewards: not fully checked');
  if (t.options.partial) issues.push('Rysk: options coverage or valuation incomplete');
  if (t.exchange.partial) issues.push('Hyperliquid: not fully checked');
  if (t.liquidity.partial) issues.push('Liquidity pools: not fully valued');
  if (t.totalInterest?.nplUsd === null) issues.push('Monthly NPL unavailable');
  // Snapshots saved before 16 Dec 2026 (version 2) dropped the Merkl reward campaigns, so their Merkl APR, and with it
  // Monthly NPL and APR, cannot be recomputed. Unknown is never zero: those figures are Unavailable, not shown without Merkl.
  const merklLost = lost && !estimated;
  if (merklLost) issues.push(MERKL_LOST_ISSUE);
  if (estimated) issues.push(MERKL_ESTIMATED_ISSUE);
  const healthFactors = rows.filter(r => r.borrowing && r.healthFactor !== null).map(r => r.healthFactor!);
  return {
    formula: HISTORY_FORMULA, file, savedAt: snapshot.savedAt, reason: snapshot.reason,
    netValueUsd: usd(t.netPortfolioValue),
    suppliedUsd: knownBalances ? usd(t.supplied) : null,
    borrowedUsd: knownBalances ? usd(t.borrowed) : null,
    monthlyNplUsd: merklLost ? null : usd(t.totalInterest?.nplUsd ?? null),
    apr: merklLost ? null : round(annualizedNplApr(t.totalInterest?.nplUsd ?? null, t.netPortfolioValue), 6),
    lowestHealthFactor: healthFactors.length ? round(Math.min(...healthFactors), 4) : null,
    partial: issues.length > 0 || t.partialApr,
    issues: [...new Set(issues)],
    positions: rows.map(r => ({ key: r.key, protocol: r.protocol.name, chain: r.chain, label: r.position.label, netUsd: usd(r.netUsd), monthlyNplUsd: merklLost ? null : usd(r.monthlyNplUsd), apr: merklLost ? null : round(r.positionApr, 6), healthFactor: round(r.healthFactor, 4), risk: r.risk })),
  };
}

/** Adds points (replacing any with the same file name) and keeps them oldest first. */
export function mergeHistorySummary(existing: HistorySummaryFile | null, address: string, points: HistoryPoint[], now = new Date()): HistorySummaryFile {
  const byFile = new Map((existing?.points ?? []).map(p => [p.file, p]));
  for (const p of points) byFile.set(p.file, p);
  return { version: 1, address: address.toLowerCase(), updatedAt: now.toISOString(), points: [...byFile.values()].sort((a, b) => a.savedAt.localeCompare(b.savedAt) || a.file.localeCompare(b.file)) };
}

const num = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v));
export function parseHistorySummary(value: unknown): HistorySummaryFile {
  const fail = () => { throw new Error('Wallet history summary is invalid.'); };
  if (!value || typeof value !== 'object') return fail();
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || typeof v.address !== 'string' || !/^0x[0-9a-f]{40}$/.test(v.address) || typeof v.updatedAt !== 'string' || !Array.isArray(v.points)) return fail();
  for (const p of v.points as Record<string, unknown>[]) {
    if (!p || typeof p.file !== 'string' || typeof p.savedAt !== 'string' || !Number.isFinite(Date.parse(p.savedAt)) || typeof p.partial !== 'boolean' || !Array.isArray(p.issues) || !Array.isArray(p.positions)) return fail();
    if (!['netValueUsd', 'suppliedUsd', 'borrowedUsd', 'monthlyNplUsd', 'apr', 'lowestHealthFactor'].every(k => num(p[k]))) return fail();
  }
  return value as HistorySummaryFile;
}

/** Summary files live in their own Drive folder, one per wallet. */
export const HISTORY_SUMMARY_FOLDER = 'DeFiMon wallet history summaries';
export const historySummaryName = (address: string) => `${address.toLowerCase()}-summary.json`;
/** Snapshot file names start with the wallet address: <wallet>-<UTC time>.json. */
export const isSnapshotFileFor = (address: string, name: string) => new RegExp(`^${address.toLowerCase()}-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z\\.json$`).test(name);

export type HistoryMetric = 'netValueUsd' | 'monthlyNplUsd' | 'apr' | 'suppliedUsd' | 'lowestHealthFactor';
export interface MetricChange { now: number | null; start: number | null; change: number | null; low: HistoryPoint | null; high: HistoryPoint | null; lowValue: number | null; highValue: number | null }
/** Points usable for charts and changes: complete snapshots only. */
/**
 * Standing gaps: coverage issues present in more than half of the snapshots in view (for example a network whose
 * wallet tokens are never fully discovered). Large wallets nearly always have some, so every snapshot is charted
 * (owner decision 16 Dec 2026); the page names the standing gaps once and marks snapshots with any other gap.
 */
export function standingIssues(points: HistoryPoint[]): Set<string> {
  const counts = new Map<string, number>();
  for (const p of points) for (const issue of new Set(p.issues)) counts.set(issue, (counts.get(issue) ?? 0) + 1);
  return new Set([...counts].filter(([, n]) => n * 2 > points.length).map(([issue]) => issue));
}
/** Issues of this snapshot beyond the standing ones (for example a read that failed only this time). */
export const extraIssues = (point: HistoryPoint, standing: Set<string>) => point.issues.filter(i => !standing.has(i));
/** Points used for charts and changes: every snapshot, partial ones included (they show what could be checked). */
export const chartPoints = (points: HistoryPoint[]) => points;
export function pointsInRange(points: HistoryPoint[], fromMs: number | null) { return fromMs === null ? points : points.filter(p => Date.parse(p.savedAt) >= fromMs); }
/** Latest vs first complete snapshot of the range, plus the low and high within it. */
export function metricChange(points: HistoryPoint[], metric: HistoryMetric): MetricChange {
  const known = chartPoints(points).filter(p => p[metric] !== null);
  if (!known.length) return { now: null, start: null, change: null, low: null, high: null, lowValue: null, highValue: null };
  const first = known[0], last = known.at(-1)!;
  let low = known[0], high = known[0];
  for (const p of known) { if (p[metric]! < low[metric]!) low = p; if (p[metric]! > high[metric]!) high = p; }
  return { now: last[metric], start: first[metric], change: known.length > 1 ? last[metric]! - first[metric]! : null, low, high, lowValue: low[metric], highValue: high[metric] };
}
