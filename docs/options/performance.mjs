/** Offline reference for the four paper ledgers. No network, order or storage calls. */
import assert from 'node:assert/strict';
import config from './strategy-v1.json' with { type: 'json' };

const { evaluation: policy } = config;
const target = policy.researchTarget;
const day = 86_400_000;
const accounts = [config.account, ...config.comparisonAccounts];
const scale = 100000n;
const usd = units => Number(units) / Number(scale);

function units(value) {
  assert.match(value, /^\d+(\.\d{1,5})?$/, 'Expected a nonnegative decimal USD string');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * scale + BigInt(fraction.padEnd(5, '0'));
}

function time(utc) {
  assert.match(utc, /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(\.\d{3})?Z$/);
  const t = Date.parse(utc);
  assert.ok(Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === utc.slice(0, 10));
  return t;
}

// Inputs are all-in. The same settled cohort drives all three ratios.
export function ratios(start, days, settledCost, net) {
  assert.ok([start, days, settledCost, net].every(Number.isFinite));
  assert.ok(start > 0 && Number.isInteger(days) && days > 0 && settledCost >= 0 && net >= -settledCost);
  assert.ok(settledCost || net === 0);
  const annual = target.daysPerYear / days;
  const portfolioApr = net * target.daysPerYear / (start * days);
  return {
    tradingRoi: settledCost ? net / settledCost : null,
    turnover: settledCost / start,
    annualTurnover: settledCost / start * annual,
    portfolioApr,
    band: portfolioApr < target.lower ? 'below' : portfolioApr <= target.upper ? 'within' : 'above'
  };
}

export function requiredVolume(start, tradingRoi) {
  assert.ok(Number.isFinite(start) && start > 0);
  if (!Number.isFinite(tradingRoi) || tradingRoi <= 0) return null;
  return [target.lower, target.upper].map(apr => ({
    apr, annualProfit: start * apr, annualTurnover: apr / tradingRoi,
    annualSpend: start * apr / tradingRoi, dailySpend: start * apr / tradingRoi / target.daysPerYear
  }));
}

// Whole UTC days, including idle days. Monday weeks retain partial endpoints.
// Recompute APR with the number of calendar days in each resampled path.
function interval(weeks, start) {
  if (weeks.length < 12) return { apr95: null, profit95: null };
  let seed = policy.seed;
  const rates = [], profits = [];
  for (let i = 0; i < policy.bootstrapSamples; i++) {
    let net = 0, days = 0;
    for (let j = 0; j < weeks.length; j += policy.bootstrapWeeks) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const index = Math.floor(seed / 2 ** 32 * weeks.length);
      for (let k = 0; k < policy.bootstrapWeeks && j + k < weeks.length; k++) {
        const week = weeks[(index+k) % weeks.length];
        net += week.net;
        days += week.days;
      }
    }
    rates.push(net * target.daysPerYear / (start * days));
    profits.push(net / Number(scale));
  }
  const bounds = values => {
    values.sort((a, b) => a-b);
    const tail = Math.round(values.length * (1 - target.confidence) / 2);
    return [values[tail], values[values.length-1-tail]];
  };
  return { apr95: bounds(rates), profit95: bounds(profits) };
}

/**
 * Evaluate a since-inception ledger through the last completed UTC day.
 * Each fill has accountId, id, asset, fillUtc, cost and optional settledUtc + payout.
 * Supply aggregate net exit values by date only for days closing with open shares.
 * External quality and forecast checks must explicitly pass to qualify any size.
 */
export function report({ accountId, firstDay, lastDay, fills, exitValues = {},
  coverageVerified = false, brierImprovementLower = null }) {
  const account = accounts.find(a => a.accountId === accountId);
  assert.ok(account, 'Unknown paper account');
  const start = units(account.initialCash), shares = account.shares ?? config.order.shares;
  const from = time(firstDay+'T00:00:00Z'), end = time(lastDay+'T00:00:00Z') + day;
  const days = (end-from)/day;
  assert.ok(days > 0);
  const daily = Array.from({ length: days }, () => ({ net: 0n, openDelta: 0n }));
  const bucket = t => daily[Math.floor((t-from)/day)];
  let settledCost = 0n, costTime = 0n;
  const ids = new Set(), dates = new Set();
  const counts = { BTC: 0, ETH: 0 };
  for (const f of fills) {
    assert.equal(f.accountId, accountId, 'Mixed paper accounts');
    assert.ok(f.id && !ids.has(f.id), 'Duplicate or missing fill ID');
    ids.add(f.id);
    assert.ok(Object.hasOwn(counts, f.asset));
    const cost = units(f.cost), fill = time(f.fillUtc);
    assert.ok(cost > 0n && cost <= units(account.reservePerAttempt) && fill >= from && fill < end);
    assert.equal(f.settledUtc == null, f.payout == null, 'Incomplete settlement');
    const resolved = f.settledUtc != null;
    const stop = resolved ? time(f.settledUtc) : end;
    assert.ok(stop >= fill && (!resolved || stop < end), 'Out-of-period settlement');
    costTime += cost * BigInt(stop - fill);
    bucket(fill).openDelta += cost;
    if (!resolved) continue;
    const paid = units(f.payout);
    assert.ok(paid <= BigInt(shares) * scale);
    counts[f.asset]++;
    dates.add(f.settledUtc.slice(0,10));
    settledCost += cost;
    bucket(stop).openDelta -= cost;
    bucket(stop).net += paid - cost;
  }
  let net = 0n, open = 0n, peak = start, maxDrawdown = 0, missingMarks = 0;
  const weeks = [], curve = [];
  for (const [i, d] of daily.entries()) {
    const date = new Date(from + i * day);
    if (!i || date.getUTCDay() === 1) weeks.push({ net: 0, days: 0 });
    weeks.at(-1).net += Number(d.net);
    weeks.at(-1).days++;
    net += d.net;
    open += d.openDelta;
    const cash = start + net - open;
    assert.ok(cash >= 0n && open >= 0n, 'Invalid closing balance');
    const mark = exitValues[date.toISOString().slice(0,10)];
    const point = { date: date.toISOString().slice(0,10), profit: usd(net).toFixed(5), equity: null, drawdown: null };
    curve.push(point);
    if (open && mark == null) { missingMarks++; continue; }
    const equity = cash + (open ? units(mark) : 0n);
    if (equity > peak) peak = equity;
    point.equity = usd(equity).toFixed(5);
    point.drawdown = Number(peak-equity)/Number(peak);
    maxDrawdown = Math.max(maxDrawdown, point.drawdown);
  }
  const settled = counts.BTC + counts.ETH;
  const metrics = ratios(usd(start), days, usd(settledCost), usd(net));
  const { apr95, profit95 } = interval(weeks, Number(start));
  const afterExtraCent = usd(net - BigInt(settled*shares) * scale / 100n);
  const withoutBestWeek = usd(net - BigInt(Math.max(...weeks.map(w => w.net))));
  const ready = days >= policy.minCalendarDays && settled >= policy.minSettledFills &&
    Object.values(counts).every(n => n >= policy.minSettledPerAsset) &&
    dates.size >= policy.minDistinctSettlementDates && !missingMarks && !open &&
    coverageVerified === true && apr95 !== null && Number.isFinite(brierImprovementLower);
  const supported = ready && profit95[0] > 0 && apr95[0] > 0 && brierImprovementLower > 0 &&
    afterExtraCent > 0 && withoutBestWeek > 0;
  const reviewable = ready && days >= target.minEvidenceDays;
  const sustained = reviewable && supported && apr95[0] >= target.lower;
  const evidenceStatus = !reviewable ? 'collecting' : sustained ? 'floor-supported' : 'floor-unproven';
  return {
    accountId, firstDay, lastDay, days, initialCash: usd(start), settled, counts, settlementDates: dates.size,
    settledCost: usd(settledCost), settledProfit: usd(net), openCost: usd(open), ...metrics,
    utilization: Number(costTime) / Number(start * BigInt(end-from)),
    maxDrawdown: missingMarks ? null : maxDrawdown, missingMarks, apr95, profit95, evidenceStatus,
    curve, afterExtraCent, withoutBestWeek, ready, supported, sustained
  };
}

// The largest tested profitable size is a lower bound on observed capacity only.
export function capacity(reports) {
  assert.equal(reports.length, accounts.length);
  for (const a of accounts) {
    const r = reports.find(row => row.accountId === a.accountId);
    assert.ok(r && r.initialCash === Number(a.initialCash) &&
      r.firstDay === reports[0].firstDay && r.lastDay === reports[0].lastDay, 'Mismatched comparison');
  }
  const largest = test => Math.max(0, ...reports.filter(test).map(r => r.initialCash)) || null;
  return {
    largestProfitableTestedUsd: largest(r => r.supported),
    largestMeetingFloorUsd: largest(r => r.sustained)
  };
}
