import { useState } from 'react';
import type { MonthRow, MonthlyPnl } from './wallet-months';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', signDisplay: 'exceptZero' });
export const pnlMoney = (value: number) => usd.format(value);
type Row = MonthRow & { pnl: MonthlyPnl };

export function HistoryPnl({ months }: { months: MonthRow[] }) {
  const [period, setPeriod] = useState('all');
  if (!months.length) return null;
  if (!months.every((m): m is Row => !!m.pnl)) return <p className="notice">This saved report uses the previous accounting method. The profit and loss breakdown will appear after the next rebuild.</p>;
  const selected = months.filter(m => m.month === period);
  const rows = selected.length ? selected : months;
  const sum = (f: (row: Row) => number) => rows.reduce((s, m) => s + f(m), 0);
  const amount = (key: keyof MonthlyPnl) => sum(m => m.pnl[key]);
  const line = (label: string, n: number, emphasis = false) =>
    <div className={emphasis ? 'pnl-subtotal' : ''}><dt>{label}</dt><dd>{pnlMoney(n)}</dd></div>;
  const total = amount('total'), unresolved = amount('unresolved');
  return <section className="history-log" aria-label="Profit and loss">
    <div className="section-label"><h2>Profit and loss</h2><span>USD · change in value excluding external capital and amounts not classified</span></div>
    <div className="history-metrics" role="group" aria-label="Profit and loss period">
      <button type="button" aria-pressed={!selected.length} onClick={() => setPeriod('all')}>Whole period</button>
      {months.map(m => <button type="button" key={m.month} aria-pressed={period === m.month} onClick={() => setPeriod(m.month)}>{m.month}{m.partial ? ' · to date' : ''}</button>)}
    </div>
    <div className="pnl-head" aria-live="polite"><strong>Total P&amp;L</strong><strong className={total < 0 ? 'negative' : 'positive'}>{pnlMoney(total)}</strong></div>
    {unresolved > 0 && <p className="notice">{unresolved} incomplete transaction(s). Unpriced or unmatched changes remain outside attributed P&amp;L. Check the transaction notes and the Not classified amount.</p>}
    <div className="pnl-grid">
      <dl>{line('Operating income', amount('operatingIncome'), true)}
        {line('Supply interest', sum(m => m.income.interestEarned))}
        {line('Savings yield', sum(m => m.income.savingsYield))}
        {line('Rewards', sum(m => m.pnl.operatingIncome - m.income.interestEarned - m.income.savingsYield))}
      </dl>
      <dl>{line('Operating expenses', amount('operatingExpenses'), true)}
        {line('Borrow interest', sum(m => m.income.interestPaid))}
        {line('Network gas', amount('gas'))}
        {line('Bridge settlement difference', sum(m => m.income.bridgeCosts))}
        {line('Net operating income', amount('netOperating'), true)}
      </dl>
      <dl>{line('Realized trading P&L', amount('realized'), true)}
        {line('Price gains / losses on disposals', amount('released'))}
        {line('Trade and position execution', amount('execution'))}
        {line('Liquidation proceeds less collateral', amount('liquidation'))}
        {line('Closed pool adjustments', amount('closedPools'))}
      </dl>
      <dl>{line('Unrealized P&L change', amount('unrealized'), true)}
        {line('Market movement', sum(m => m.market))}
        {line('Reclassified on disposal', -amount('released'))}
        {line('Open pool adjustments', amount('openPools'))}
      </dl>
      <dl>{line('External capital movements', sum(m => m.moneyInOut), true)}
        {line('Deposits', amount('deposits'))}{line('Withdrawals', amount('withdrawals'))}
        {line('Internal bridges · excluded', amount('internalVolume'))}
      </dl>
      <dl>{line('Net value change', rows.at(-1)!.netValueEnd - rows[0].netValueStart, true)}
        {line('Total P&L', total)}{line('External capital', sum(m => m.moneyInOut))}
        {line('Not classified', sum(m => m.unexplained))}
      </dl>
    </div>
    <details className="months-method"><summary>How profit and loss is calculated</summary>
      <p>Each sale releases a weighted-average share of prior price gains or losses. Holdings already present at the start of the rebuild and external deposits use their market value at entry. Earlier purchase costs are unknown. Selecting a month keeps the same basis.</p>
      <p>Realized gains move out of unrealized change, so the same gain counts once. Execution includes embedded fees. Pool adjustments combine trading, fees and inventory differences at month boundaries. Gas is separate. The Months table below groups these same results by market movement and net income.</p>
    </details>
  </section>;
}
