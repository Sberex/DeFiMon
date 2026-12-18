import { cents, incomeParts, periodTotals } from './history-period';
import type { MonthRow, MonthlyPnl } from './wallet-months';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', signDisplay: 'exceptZero' });
export const pnlMoney = (value: number) => usd.format(value);
type Row = MonthRow & { pnl: MonthlyPnl };

export function HistoryPnl({ months }: { months: MonthRow[] }) {
  if (!months.length) return null;
  if (!months.every((m): m is Row => !!m.pnl)) return <p className="notice">This saved report uses the previous accounting method. The profit and loss breakdown will appear after the next rebuild.</p>;
  const rows = months;
  const totals = periodTotals(rows);
  const { sum } = totals;
  const amount = (key: keyof MonthlyPnl) => sum(m => m.pnl[key]);
  const line = (label: string, n: number, emphasis = false) =>
    <div className={emphasis ? 'pnl-subtotal' : ''}><dt>{label}</dt><dd>{pnlMoney(n)}</dd></div>;
  const residual = (value: number, ...parts: number[]) => {
    const delta = cents(value) - parts.reduce((n,x) => n + cents(x),0);
    return delta ? line(Math.abs(delta) <= rows.length * 2 ? 'Rounding' : 'Report discrepancy', delta/100) : null;
  };
  const total = totals.pnl, unresolved = amount('unresolved');
  return <section className="history-log" aria-label="Profit and loss">
    <div className="section-label"><h2>Profit and loss</h2><span>USD · change in value excluding external capital and amounts not classified</span></div>
    <div className="pnl-head" aria-live="polite"><strong>Total P&amp;L</strong><strong className={total < 0 ? 'negative' : 'positive'}>{pnlMoney(total)}</strong></div>
    {unresolved > 0 && <p className="notice">{unresolved} incomplete transaction(s). Unpriced or unmatched changes remain outside attributed P&amp;L. Check the transaction notes and the Not classified amount.</p>}
    <div className="pnl-grid">
      <dl>{line('Operating income', amount('operatingIncome'), true)}
        {line('Supply interest', sum(m => m.income.interestEarned))}
        {line('Savings yield', sum(m => m.income.savingsYield))}
        {line('Rewards', sum(m => incomeParts(m).rewards))}
      </dl>
      <dl>{line('Operating expenses', amount('operatingExpenses'), true)}
        {line('Borrow interest', sum(m => m.income.interestPaid))}
        {line('Network gas', amount('gas'))}
        {line('Bridge settlement difference', sum(m => m.income.bridgeCosts))}
        {residual(amount('operatingExpenses'), sum(m => m.income.interestPaid), amount('gas'), sum(m => m.income.bridgeCosts))}
        {line('Net operating income', amount('netOperating'), true)}
        {residual(amount('netOperating'), amount('operatingIncome'), amount('operatingExpenses'))}
      </dl>
      <dl>{line('Realized trading P&L', amount('realized'), true)}
        {line('Price gains / losses on disposals', amount('released'))}
        {line('Trade and position execution', amount('execution'))}
        {line('Liquidation proceeds less collateral', amount('liquidation'))}
        {line('Closed pool adjustments', amount('closedPools'))}
        {residual(amount('realized'),amount('released'),amount('execution'),amount('liquidation'),amount('closedPools'))}
      </dl>
      <dl>{line('Unrealized P&L change', amount('unrealized'), true)}
        {line('Market movement', sum(m => m.market))}
        {line('Reclassified on disposal', -amount('released'))}
        {line('Open pool adjustments', amount('openPools'))}
        {residual(amount('unrealized'),sum(m => m.market),-amount('released'),amount('openPools'))}
      </dl>
      <dl aria-label="Net income calculation">{line('Net income', totals.income, true)}
        {line('Net operating income', amount('netOperating'))}
        {line('Trade and position execution', amount('execution'))}
        {line('Liquidation proceeds less collateral', amount('liquidation'))}
        {line('Closed pool adjustments', amount('closedPools'))}
        {line('Open pool adjustments', amount('openPools'))}
        {residual(totals.income, amount('netOperating'), amount('execution'), amount('liquidation'), amount('closedPools'), amount('openPools'))}
      </dl>
      <dl>{line('External capital movements', sum(m => m.moneyInOut), true)}
        {line('Deposits', amount('deposits'))}{line('Withdrawals', amount('withdrawals'))}
        {residual(totals.flows,amount('deposits'),amount('withdrawals'))}
        {line('Internal bridges · excluded', amount('internalVolume'))}
      </dl>
      <dl>{line('Total P&L',total,true)}
        {line('Net operating income',amount('netOperating'))}
        {line('Realized trading P&L',amount('realized'))}
        {line('Unrealized P&L change',amount('unrealized'))}
        {residual(total,amount('netOperating'),amount('realized'),amount('unrealized'))}
      </dl>
      <dl>{line('Net value change', rows.at(-1)!.netValueEnd - rows[0].netValueStart, true)}
        {line('Total P&L', total)}{line('External capital', sum(m => m.moneyInOut))}
        {line('Not classified', totals.unexplained)}
        {totals.adjustment !== 0 && line('Overview valuation adjustment', totals.adjustment)}
        {residual(totals.end,totals.start,total,totals.flows,totals.unexplained,totals.adjustment)}
      </dl>
    </div>
    <details className="months-method"><summary>How profit and loss is calculated</summary>
      <p>Each sale releases a weighted-average share of prior price gains or losses. Holdings already present at the start of the rebuild and external deposits use their market value at entry. Earlier purchase costs are unknown. Selecting a month keeps the same basis.</p>
      <p>Realized gains move out of unrealized change, so the same gain counts once. Execution includes embedded fees. Pool adjustments combine trading, fees and inventory differences at month boundaries. Gas is separate. Net income equals Total P&L less market movement, as shown in What moved Net value. It includes execution, liquidation and pool adjustments in addition to net operating income. Saved amounts round independently to cents. Rounding lines explain the differences.</p>
    </details>
  </section>;
}
