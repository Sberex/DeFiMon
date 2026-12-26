import { walletCategoryInterest, walletInterestIssues, walletTokenInterest, interestBearingToken } from './wallet-interest';
import { overviewProtocols } from './risk-assessment';
import { lendingLimits } from './app-config';
import type { Asset, InterestRate, Position, ProtocolResult, WalletBalances } from './types';
export interface MonthlyInterest { earnedUsd: number | null; paidUsd: number | null; nplUsd: number | null }
const finite = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
/** Same supply APR used in the table, including configured savings-token intrinsic yield exactly once. */
export function supplyApr(quote?: InterestRate, intrinsic?: InterestRate, merkl?: InterestRate): number | null {
  if (!finite(quote?.apr)) return null;
  if (intrinsic && !finite(intrinsic.apr)) return null;
  if (merkl && !finite(merkl.apr)) return null;
  const total = quote.apr + (intrinsic?.apr ?? 0) + (merkl?.apr ?? 0);
  return finite(total) ? total : null;
}
export function borrowApr(quote?: InterestRate, merkl?: InterestRate): number | null {
  if (!finite(quote?.apr) || (merkl && !finite(merkl.apr))) return null;
  const total = quote.apr - (merkl?.apr ?? 0);
  return finite(total) ? total : null;
}
function monthly(amount: number, apr: number | null | undefined): number | null {
  if (!finite(amount) || amount < 0) return null;
  if (amount === 0) return 0;
  if (!finite(apr)) return null;
  const result = amount * apr / 12;
  return finite(result) ? result : null;
}
function usd(amount: number | null, price: number | null): number | null {
  if (amount === 0) return 0;
  if (!finite(amount) || !finite(price) || price < 0) return null;
  const value = amount * price;
  return finite(value) ? value : null;
}
function net(earnedUsd: number | null, paidUsd: number | null): MonthlyInterest {
  const difference = earnedUsd !== null && paidUsd !== null ? earnedUsd - paidUsd : null;
  return { earnedUsd, paidUsd, nplUsd: finite(difference) ? difference : null };
}
export function assetMonthlyInterest(asset: Asset) {
  const earnedTokens = monthly(asset.supplied, supplyApr(asset.supplyRate, asset.intrinsicSupplyRate, asset.merklSupplyRate));
  const paidTokens = monthly(asset.borrowed, borrowApr(asset.borrowRate, asset.merklBorrowRate));
  return { earnedTokens, paidTokens, ...net(usd(earnedTokens, asset.priceUsd), usd(paidTokens, asset.priceUsd)) };
}
function sum(values: (number | null)[]): number | null {
  if (!values.every(finite)) return null;
  const total = values.reduce((a, b) => a + b, 0);
  return finite(total) ? total : null;
}
export function positionMonthlyInterest(position: Position): MonthlyInterest {
  // An unreadable position has no asset rows; it must never become a zero-interest loan.
  if (!position.assets.length) return net(position.suppliedUsd === 0 ? 0 : null, position.debtUsd === 0 ? 0 : null);
  const rows = position.assets.map(assetMonthlyInterest);
  return net(sum(rows.map(r => r.earnedUsd)), sum(rows.map(r => r.paidUsd)));
}
export function protocolMonthlyInterest(protocol: ProtocolResult): MonthlyInterest & { netValueUsd: number | null } {
  protocol = overviewProtocols([protocol])[0];
  if (!['ok', 'partial'].includes(protocol.status) || protocol.balanceDiscoveryComplete === false || (!protocol.positions.length && protocol.status !== 'ok' && protocol.balanceDiscoveryComplete !== true)) return { ...net(null, null), netValueUsd: null };
  const positions = protocol.positions.map(positionMonthlyInterest);
  const netValueUsd = sum(protocol.positions.map(p => p.suppliedUsd !== null && p.debtUsd !== null ? p.suppliedUsd - p.debtUsd : null));
  return { ...net(sum(positions.map(p => p.earnedUsd)), sum(positions.map(p => p.paidUsd))), netValueUsd };
}
export interface InterestIssue { protocol: string; chain?: string; position?: string; asset?: string; reason: string }
/** Explain unknown inputs without replacing unread borrowing costs with zero. */
export function monthlyInterestIssues(protocols: ProtocolResult[]): InterestIssue[] {
  const issues: InterestIssue[] = [];
  for (const protocol of overviewProtocols(protocols)) {
    const context = { protocol: protocol.name, chain: protocol.chain };
    if (!['ok', 'partial'].includes(protocol.status) || protocol.balanceDiscoveryComplete === false || (protocol.status === 'partial' && !protocol.positions.length && protocol.balanceDiscoveryComplete !== true)) {
      issues.push({ ...context, reason: 'Positions could not be fully checked. Refresh and check this protocol’s connection message below.' });
      continue;
    }
    for (const position of protocol.positions) {
      const location = { ...context, position: position.label };
      const interest = positionMonthlyInterest(position);
      if (interest.nplUsd !== null) continue;
      if (!position.assets.length) {
        issues.push({ ...location, reason: 'Asset balances could not be read.' });
        continue;
      }
      const start = issues.length;
      for (const asset of position.assets) {
        const row = assetMonthlyInterest(asset);
        for (const side of ['supply', 'borrow'] as const) {
          if ((side === 'supply' ? row.earnedUsd : row.paidUsd) !== null) continue;
          const reasons: string[] = [];
          const amount = side === 'supply' ? asset.supplied : asset.borrowed;
          const rate = side === 'supply' ? asset.supplyRate : asset.borrowRate;
          const merkl = side === 'supply' ? asset.merklSupplyRate : asset.merklBorrowRate;
          if (!finite(amount) || amount < 0) reasons.push('balance unavailable');
          if (!finite(rate?.apr)) reasons.push(`${side === 'supply' ? 'Supply' : 'Borrow'} APR unavailable`);
          if (side === 'supply' && asset.intrinsicSupplyRate && !finite(asset.intrinsicSupplyRate.apr)) reasons.push(asset.intrinsicSupplyRate.source.kind === 'lido' ? 'Lido staking APR unavailable' : asset.intrinsicSupplyRate.source.kind === 'lista' ? 'Lista slisBNB staking APR unavailable' : 'intrinsic (30-day) APR unavailable');
          if (merkl && !finite(merkl.apr)) reasons.push('Merkl APR unavailable');
          if (!finite(asset.priceUsd) || asset.priceUsd < 0) reasons.push('USD price unavailable');
          issues.push({ ...location, asset: asset.symbol, reason: reasons.length ? reasons.join('; ') : 'Interest calculation exceeds supported values.' });
        }
      }
      if (issues.length === start) issues.push({ ...location, reason: 'Interest total exceeds supported values.' });
    }
  }
  return issues;
}
/** Sum each protocol/network once; Fluid's vault rows are already inside its protocol total. */
export function totalMonthlyInterest(protocols: ProtocolResult[], wallets: WalletBalances[] = [], /** What Merkl pays pools and shares of exchanges in a month. */ poolRewardsUsd = 0): MonthlyInterest & { partial: boolean; issues: InterestIssue[] } {
  const totals = protocols.map(protocolMonthlyInterest);
  const walletIncome = walletCategoryInterest(wallets);
  return { ...net(sum([...totals.map(p => p.earnedUsd), walletIncome.earnedUsd, poolRewardsUsd]), sum(totals.map(p => p.paidUsd))), partial: protocols.some(p => p.status !== 'ok') || wallets.some(w => w.status !== 'ok') || walletIncome.earnedUsd === null, issues: [...monthlyInterestIssues(protocols), ...walletInterestIssues(wallets)] };
}
/** Readable cash-flow subtotal for the dashboard; strict position totals stay unknown
 * when a component is unreadable. Unknown income/costs are omitted explicitly,
 * and a missing-only portfolio never becomes a fabricated zero subtotal. */
export function availableMonthlyInterest(protocols: ProtocolResult[], wallets: WalletBalances[] = [], poolRewardsUsd = 0): MonthlyInterest & { partial: boolean; issues: InterestIssue[] } {
  const complete = totalMonthlyInterest(protocols, wallets, poolRewardsUsd);
  if (complete.nplUsd !== null) return complete;
  const earned: number[] = poolRewardsUsd > 0 ? [poolRewardsUsd] : [], paid: number[] = [];
  let activeKnown = poolRewardsUsd > 0;
  function add(amount: number, price: number | null, rate: InterestRate | undefined, values: number[], incentive = false, direction = 1) {
    const value = usd(monthly(amount, rate?.apr), price);
    if (!finite(value)) return;
    values.push(value * direction);
    if (amount > 0 && (!incentive || rate?.apr !== 0)) activeKnown = true;
  }
  for (const protocol of overviewProtocols(protocols)) {
    if (!['ok', 'partial'].includes(protocol.status)) continue;
    for (const position of protocol.positions) for (const a of position.assets) {
      add(a.supplied, a.priceUsd, a.supplyRate, earned);
      if (a.intrinsicSupplyRate) add(a.supplied, a.priceUsd, a.intrinsicSupplyRate, earned);
      if (a.merklSupplyRate) add(a.supplied, a.priceUsd, a.merklSupplyRate, earned, true);
      add(a.borrowed, a.priceUsd, a.borrowRate, paid);
      if (a.merklBorrowRate) add(a.borrowed, a.priceUsd, a.merklBorrowRate, paid, true, -1);
    }
  }
  for (const wallet of wallets) {
    if (wallet.status === 'error') continue;
    for (const token of wallet.tokens) {
      if (!interestBearingToken(token) || token.excludedReason) continue;
      const value = walletTokenInterest(token).earnedUsd;
      if (!finite(value)) continue;
      earned.push(value);
      if (finite(token.balance) && token.balance > 0) activeKnown = true;
    }
  }
  const earnedUsd = earned.length ? sum(earned) : complete.earnedUsd === 0 ? 0 : null;
  const paidUsd = paid.length ? sum(paid) : complete.paidUsd === 0 ? 0 : null;
  const nplUsd = activeKnown ? sum([...earned, ...paid.map(p => -p)]) : null;
  const issues = [...complete.issues];
  if (activeKnown && nplUsd === null) issues.push({ protocol: 'Portfolio', reason: 'The known interest subtotal exceeds supported values.' });
  return { earnedUsd, paidUsd, nplUsd, partial: true, issues };
}
type Sides = Pick<Position, 'suppliedUsd' | 'debtUsd'>;
/** Next to a large loan, own money near zero turns any interest into hundreds of percent, and below zero into the wrong sign (Manifest rule 95). */
export const almostNoOwnMoney = ({ suppliedUsd, debtUsd }: Sides) => finite(suppliedUsd) && finite(debtUsd) && debtUsd > 0 && suppliedUsd - debtUsd < suppliedUsd * lendingLimits.leastOwnPercent / 100;
/** The APR of one position. Null when it is not known, and when there is almost no own money to measure it on. */
export const positionApr = (p: Sides, monthlyNplUsd: number | null) => !finite(p.suppliedUsd) || !finite(p.debtUsd) || almostNoOwnMoney(p) ? null : annualizedNplApr(monthlyNplUsd, p.suppliedUsd - p.debtUsd);
/** Annualized NPL as a fraction of net value. Negative equity retains the user's signed formula. */
export function annualizedNplApr(monthlyNplUsd: number | null, netValueUsd: number | null): number | null {
  if (!finite(monthlyNplUsd) || !finite(netValueUsd) || netValueUsd === 0) return null;
  const apr = monthlyNplUsd * 12 / netValueUsd;
  return finite(apr) ? apr : null;
}
