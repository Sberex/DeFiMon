import type { WalletBalances, WalletToken } from './types';
const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const growing = (t: WalletToken) => t.interestBearing === true || t.category === 'Savings stablecoin' || t.pendle?.kind === 'PT';
/** Coins that earn by themselves, and coins that Merkl pays for holding. */
export const interestBearingToken = (t: WalletToken) => growing(t) || !!t.merklSupplyRate;
/** The coin's own yield plus what Merkl pays for holding it. Null when a part is not known. */
export function walletTokenApr(t: WalletToken): number | null {
  const own = t.intrinsicSupplyRate ? t.intrinsicSupplyRate.apr : growing(t) ? null : 0, reward = t.merklSupplyRate ? t.merklSupplyRate.apr : 0;
  return finite(own) && finite(reward) ? own + reward : null;
}
/** Pendle LP, PT and YT tokens are shown in the Pendle section only; their value still enters wallet Net value once via pricedValueUsd, and PT income enters Total NPL once. */
export const walletTableToken = (t: WalletToken) => !t.pendleLp && !t.pendle;
/** Wallets with Pendle-section tokens removed, for Wallet tokens displays only (never for totals). */
export const walletTableWallets = (wallets: WalletBalances[]) => wallets.map(w => ({ ...w, pendle: undefined, tokens: w.tokens.filter(walletTableToken) }));
export function walletTokenInterest(token: WalletToken): { earnedTokens: number | null; earnedUsd: number | null } {
  if (!interestBearingToken(token) || token.excludedReason || token.balance === 0) return { earnedTokens: 0, earnedUsd: 0 };
  if (!finite(token.balance) || token.balance < 0) return { earnedTokens: null, earnedUsd: null };
  const apr = walletTokenApr(token);
  const earnedTokens = finite(token.balance) && token.balance >= 0 && finite(apr) ? token.balance * apr / 12 : null;
  const earnedUsd = finite(token.valueUsd) && token.valueUsd >= 0 && finite(apr) ? token.valueUsd * apr / 12 : null;
  return { earnedTokens: finite(earnedTokens) ? earnedTokens : null, earnedUsd: finite(earnedUsd) ? earnedUsd : null };
}
export function walletCategoryInterest(wallets: WalletBalances[]) {
  const tokens = wallets.flatMap(w => w.tokens).filter(t => interestBearingToken(t) && !t.excludedReason);
  const complete = wallets.every(w => w.status !== 'error' && w.interestDiscoveryComplete !== false && w.pendle?.balanceDiscoveryComplete !== false);
  const amounts = tokens.map(t => walletTokenInterest(t).earnedUsd);
  const earnedUsd = complete && amounts.every(finite) ? amounts.reduce((sum, value) => sum + value, 0) : null;
  const values = tokens.map(t => t.balance === 0 ? 0 : t.valueUsd);
  const valueUsd = complete && values.every((v): v is number => finite(v) && v >= 0) ? values.reduce((sum, value) => sum + value, 0) : null;
  const knownValueUsd = values.filter((v): v is number => finite(v) && v >= 0).reduce((s, v) => s + v, 0);
  const apr = finite(earnedUsd) && finite(valueUsd) && valueUsd > 0 ? earnedUsd * 12 / valueUsd : null;
  // Keep strict totals for portfolio calculations; the category may separately
  // display verified income without turning missing observations into zero.
  const knownAmounts = amounts.filter((value, index): value is number => finite(value) && tokens[index].balance !== 0);
  const knownEarnedUsd = knownAmounts.length ? knownAmounts.reduce((sum, value) => sum + value, 0) : earnedUsd;
  const knownApr = finite(knownEarnedUsd) && knownValueUsd > 0 ? knownEarnedUsd * 12 / knownValueUsd : null;
  return { earnedUsd: finite(earnedUsd) ? earnedUsd : null, valueUsd: finite(valueUsd) ? valueUsd : null, knownValueUsd, apr: finite(apr) ? apr : null,
    knownEarnedUsd: finite(knownEarnedUsd) ? knownEarnedUsd : null, knownApr: finite(knownApr) ? knownApr : null, partial: earnedUsd === null || valueUsd === null };
}
export function walletInterestIssues(wallets: WalletBalances[]) {
  return wallets.flatMap(wallet => {
    const context = { protocol: 'Wallet tokens', chain: wallet.chain, position: 'Interest bearing tokens' };
    const issues: (typeof context & { asset?: string; reason: string })[] = [];
    if (wallet.status === 'error') issues.push({ ...context, reason: 'Wallet balance discovery is unavailable. Check this chain’s RPC connection; wallet income is unknown.' });
    else if (wallet.interestDiscoveryComplete === false) {
      const reasons = wallet.interestDiscoveryIssues?.length ? wallet.interestDiscoveryIssues : ['Savings-token balance discovery or receipt classification is incomplete. Check this chain’s RPC connection.'];
      for (const reason of new Set(reasons)) issues.push({ ...context, reason });
    }
    if (wallet.pendle?.balanceDiscoveryComplete === false) issues.push({ ...context, reason: wallet.pendle.message ?? 'Pendle PT/YT discovery is incomplete. Check the Pendle catalog and this chain’s RPC connection; additional PT income is unknown.' });
    for (const token of wallet.tokens.filter(t => interestBearingToken(t) && !t.excludedReason && t.balance !== 0)) {
      const reasons: string[] = [];
      if (!finite(token.balance) || token.balance < 0) reasons.push('balance unavailable');
      if (walletTokenApr(token) === null) reasons.push('intrinsic APR unavailable');
      if (!finite(token.valueUsd) || token.valueUsd < 0) reasons.push('USD value unavailable');
      if (reasons.length) issues.push({ ...context, asset: token.symbol, reason: reasons.join('; ') });
    }
    return issues;
  });
}
