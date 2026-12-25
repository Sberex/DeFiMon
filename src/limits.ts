import type { ExitSummary } from './exits';
import { positionHealth } from './health';
import { LOSSES, concentrations, pieces, poolLoans, scenarios, tradingAccounts } from './losses';
import { riskLevelBands } from './app-config';
import { slowPart, whenFree } from './when';
import type { Portfolio } from './types';
import { gapWarning, shareName } from './yieldbasis';
/** A limit of `losses.limits` that is crossed today, or a position with something wrong. `id` stays the same from check to check. */
export interface Crossing { id: string; text: string }
const percent = (part: number) => `${Math.round(part * 100)}%`;
/** Everything that is over a limit in one wallet check. `exits` is null when the ways out were not tested: then nothing is said about them. */
export function crossings(portfolio: Portfolio, netValue: number, exits: ExitSummary | null): Crossing[] {
  if (!(netValue > 0)) return [];
  const all = pieces(portfolio), limits = LOSSES.limits, out: Crossing[] = [];
  for (const c of concentrations(all, netValue)) if (c.overLimit && c.own >= LOSSES.minimumUsd) out.push({ id: `${c.kind}:${c.name}`, text: `${c.kind === 'issuer' ? `Coins of ${c.name} are` : `${c.name} holds`} ${percent(c.share)} of your net value. Your limit is ${limits.oneIssuerPercent}%.` });
  const bad = scenarios(all, netValue)[0];
  if (bad && bad.share * 100 > limits.badMonthPercent) out.push({ id: 'bad-month', text: `A bad month for crypto would cost ${percent(bad.share)} of your net value. Your limit is ${limits.badMonthPercent}%.` });
  for (const p of poolLoans(all)) if (p.overLimit) out.push({ id: `pool:${p.pool}`, text: `You owe ${percent(p.share)} of everything lent out in one pool of ${p.coin} (${p.pieces[0]!.protocol}, ${p.pieces[0]!.chain}), so your own steps set its rate. Your limit is ${limits.onePoolLoansPercent}%.` });
  // What could not be tested counts as neither fast nor slow.
  const slow = exits ? slowPart(whenFree(portfolio, all, exits)) : 0;
  if (slow * 100 > limits.slowExitPercent) out.push({ id: 'slow-exit', text: `${percent(slow)} of your money can’t be had within 7 days, or nobody says when. Your limit is ${limits.slowExitPercent}%.` });
  for (const a of tradingAccounts(portfolio)) if ((a.label === 'high' || a.label === 'liquidatable') && a.own >= LOSSES.minimumUsd) {
    const up = (a.rises ?? Infinity) < (a.falls ?? Infinity), room = Math.min(a.rises ?? Infinity, a.falls ?? Infinity), where = `${a.name} (${a.note})`;
    out.push({ id: `close:${a.id}`, text: a.swaps && !Number.isFinite(room) ? `${where}: your rate swaps need ${percent(a.swaps.used ?? 1)} of the money behind them. At 100% the exchange closes them by force.` : a.label === 'liquidatable' || room <= 0 ? `${where}: the exchange can close your trades by force now.` : `${where}: the exchange closes your trades by force if prices ${up ? 'rise' : 'fall'} ${(room * 100).toFixed(1)}%. High risk starts under ${((1 - 1 / riskLevelBands.standard.highBelow) * 100).toFixed(1)}%.` });
  }
  for (const a of tradingAccounts(portfolio)) if (a.badDay?.usd && a.spare !== null && a.spare < a.badDay.usd && a.own >= LOSSES.minimumUsd)
    out.push({ id: `bad-day:${a.id}`, text: `${a.name} (${a.note}): one bad day would be enough for a forced close. Your trades would lose about $${Math.round(a.badDay.usd).toLocaleString('en-US')}, and the account has $${Math.round(a.spare).toLocaleString('en-US')} to spare.` });
  for (const h of positionHealth(all, exits?.exits ?? null)) if ((h.state === 'weakened' || h.state === 'impaired') && h.piece.own >= LOSSES.minimumUsd)
    out.push({ id: `${h.state}:${h.piece.id}`, text: `${h.piece.label} (${h.piece.protocol ?? 'your wallet'}, ${h.piece.chain}): ${h.reasons[0]}.` });
  for (const r of portfolio.liquidity ?? []) for (const p of r.positions) {
    const warning = (p.netValueUsd ?? 0) >= LOSSES.minimumUsd ? gapWarning(p) : null;
    if (warning) out.push({ id: `${warning.id}:${r.chain}:${p.id}`, text: `${shareName(p)} (${r.name}, ${r.chain}): ${warning.text}.` });
  }
  return out;
}
