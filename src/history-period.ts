import type { MonthRow, WalletMonthsReport } from './wallet-months';

// Saved reports round each field independently. Preserve the reported totals and
// expose any residual instead of changing a reward, transfer or unexplained amount.
export const cents = (n: number) => Math.round(n * 100);
export function periodTotals<T extends MonthRow>(rows: T[]) {
  const sum = (f: (m: T) => number) => rows.reduce((s,m) => s + cents(f(m)), 0) / 100;
  const start = rows[0]?.netValueStart ?? 0, end = rows.at(-1)?.netValueEnd ?? 0;
  const market = sum(m => m.market), flows = sum(m => m.moneyInOut), unexplained = sum(m => m.unexplained);
  const detailed = rows.length > 0 && rows.every(m => m.pnl);
  const pnl = sum(m => m.pnl?.total ?? m.market + m.income.total);
  const income = (cents(pnl) - cents(market)) / 100;
  const adjustment = sum(m => m.valuationAdjustment ?? 0);
  const difference = (cents(end) - cents(start) - cents(flows) - cents(pnl) - cents(unexplained) - cents(adjustment)) / 100;
  const days = rows.reduce((s,m) => s + m.days, 0);
  const apr = days && start + flows/2 > 0 ? income * 365 / days / (start + flows/2) * 100 : null;
  return { start, end, flows, market, income, pnl, unexplained, adjustment, difference, detailed, apr, sum };
}

export function selectPeriod(report: WalletMonthsReport, period: string): WalletMonthsReport {
  const i = report.months.findIndex(m => m.month === period);
  if (i < 0) return report;
  const pair = <T,>(a: T[]) => a.slice(i, i + 2);
  return { ...report, months: [report.months[i]], columns: pair(report.columns),
    positionRates: report.positionRates.filter(r => r.month === period),
    netValueByChain: report.netValueByChain.map(c => ({ ...c, values: pair(c.values), other: pair(c.other) })),
    holdings: report.holdings.map(h => ({ ...h, amounts: pair(h.amounts), usd: pair(h.usd) })) };
}

export function incomeParts(m: MonthRow) {
  const p = m.pnl, i = m.income;
  const rates = cents(i.interestEarned) + cents(i.interestPaid) + cents(i.savingsYield);
  const rewards = p ? cents(p.operatingIncome) - cents(i.interestEarned) - cents(i.savingsYield) : cents(i.rewards);
  const costs = cents(i.bridgeCosts) + (p ? cents(p.gas) : 0);
  const trading = p ? cents(p.execution) + cents(p.liquidation) + cents(p.closedPools) + cents(p.openPools) : cents(i.swapsAndGas);
  const income = p ? cents(p.total) - cents(m.market) : cents(i.total);
  return { rates: rates/100, rewards: rewards/100, costs: costs/100, trading: trading/100,
    difference: (income - rates - rewards - costs - trading)/100, income: income/100 };
}
