import React from 'react';
import settings from '../config/config.json';
import type { BetterAlternative } from './market-comparison';
const percent = (value: number) => `${(value * 100).toFixed(2)}%`;
export const wholeMoney = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
/** The lender's own rate and the Merkl reward beside each other, with the page of each programme and when it ends. */
export function RewardParts({ market, side, own }: { market: BetterAlternative; side: 'supply' | 'borrow'; own?: number }) {
  const rewards = (market.merklPrograms ?? []).filter(r => r.side === side), others = (market.otherRewards ?? []).filter(r => r.side === side), total = market.rewards[side];
  const soon = (at: string) => Date.parse(at) - Date.now() < settings.merkl.endsSoonDays * 86_400_000;
  return <>{total > 0 && <small>{own !== undefined && `Interest ${percent(own)} `}{side === 'supply' ? '+' : '−'} Merkl reward {percent(total)}</small>}
    {total > 0 && rewards.map(r => <small key={r.id} className={soon(r.endAt) ? 'lending-caution' : undefined}><a href={r.url} target="_blank" rel="noreferrer" title={`${r.name}. ${r.note}`}>Reward</a> {soon(r.endAt) ? 'ends soon, on' : 'until'} {new Date(r.endAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</small>)}
    {others.map(r => <small key={r.url + r.name}><a href={r.url} target="_blank" rel="noreferrer" title={r.name}>{r.access === 'some' ? 'Extra reward for some wallets' : 'Possible reward'}</a>, not counted. {r.why}.</small>)}</>;
}
/** What moving the loan changes in a year, and the two parts it comes from. */
export function PositionChange({ market: m, loan, collateral }: { market: BetterAlternative; loan: string; collateral?: string }) {
  const points = (n: number) => `${(Math.abs(n) * 100).toFixed(2)} percentage points`, moved = Math.abs(m.collateralDifference ?? 0) >= .00005;
  if (m.cost?.after == null) return <span className="muted">Not known</span>;
  if (m.yearlyGainUsd === null || !moved) return <>{points(m.difference)}{m.yearlyGainUsd !== null && <small>≈ {wholeMoney(m.yearlyGainUsd)} a year</small>}</>;
  return <><strong>{m.yearlyGainUsd < 0 ? '−' : '+'}{wholeMoney(Math.abs(m.yearlyGainUsd))} a year</strong><small>{loan} loan {points(m.difference)} {m.difference >= 0 ? 'cheaper' : 'dearer'}</small><small>{collateral} earns {points(m.collateralDifference!)} {m.collateralDifference! >= 0 ? 'more' : 'less'}</small></>;
}
