import { applySavedMerkl } from './merkl-saved';
import { applyWalletMerkl, type MerklMatchResult } from './merkl-wallet';
import type { MerklRewards, Portfolio } from './types';
export type { MerklMatchResult } from './merkl-wallet';
/** Adds the wallet's Merkl rewards to its rates. Saved checks from before 25 December 2026 carry their rules in the rewards instead. */
export function applyMerklApr(portfolio: Portfolio, rewards: MerklRewards | null): MerklMatchResult {
  return portfolio.merkl ? applyWalletMerkl({ ...portfolio, merkl: portfolio.merkl }, rewards) : applySavedMerkl(portfolio, rewards);
}
