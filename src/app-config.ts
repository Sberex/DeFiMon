import config from '../config/config.json' with { type: 'json' };

export interface CookbookConfig { minimumAprPercent: number; savingsEthMinimumAprPercent: number; savingsBtcMinimumAprPercent: number }
const percentage = (value: unknown, key: keyof CookbookConfig): number => {
  const percent = (value as { cookbook?: Record<string, unknown> } | null)?.cookbook?.[key];
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) {
    throw new Error(`config/config.json: cookbook.${key} must be a finite, non-negative percentage.`);
  }
  return percent;
};

/** Health-factor bands: below `highBelow` is High risk, below `watchBelow` is Watch; 1 or below is always Liquidatable. */
export interface RiskBands { highBelow: number; watchBelow: number }
export interface RiskLevelsConfig { standard: RiskBands; pegged: RiskBands }
export const defaultRiskLevels: RiskLevelsConfig = { standard: { highBelow: 1.1, watchBelow: 1.3 }, pegged: { highBelow: 1.01, watchBelow: 1.03 } };
function parseRiskLevels(value: unknown): RiskLevelsConfig {
  const levels = (value as { riskLevels?: unknown } | null)?.riskLevels;
  if (levels === undefined) return defaultRiskLevels;
  const bands = (key: keyof RiskLevelsConfig): RiskBands => {
    const band = (levels as Record<string, unknown> | null)?.[key] as Record<string, unknown> | undefined;
    const high = band?.highBelow, watch = band?.watchBelow;
    if (typeof high !== 'number' || typeof watch !== 'number' || !Number.isFinite(high) || !Number.isFinite(watch) || high <= 1 || watch < high) {
      throw new Error(`config/config.json: riskLevels.${key} needs highBelow above 1 and watchBelow at or above highBelow.`);
    }
    return { highBelow: high, watchBelow: watch };
  };
  return { standard: bands('standard'), pegged: bands('pegged') };
}

/** Minutes between extra wallet history saves from a person's Check wallet / Refresh (scheduled saves are not limited by this). */
export const defaultManualSaveMinimumIntervalMinutes = 60;
function parseWalletHistoryConfig(value: unknown): { manualSaveMinimumIntervalMinutes: number } {
  const minutes = (value as { walletHistory?: { manualSaveMinimumIntervalMinutes?: unknown } } | null)?.walletHistory?.manualSaveMinimumIntervalMinutes;
  if (minutes === undefined) return { manualSaveMinimumIntervalMinutes: defaultManualSaveMinimumIntervalMinutes };
  if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes < 1 || minutes > 43_200) {
    throw new Error('config/config.json: walletHistory.manualSaveMinimumIntervalMinutes must be a whole number of minutes from 1 to 43200.');
  }
  return { manualSaveMinimumIntervalMinutes: minutes };
}

/** What "Where to lend or borrow" in the plugins leaves out: a rate in an almost empty market or vault is of no use to anyone. */
export interface MarketSearchConfig { /** Per lender and network, the vaults that hold the most of a coin. */ largestVaults: number; minimumVaultUsd: number; minimumAvailableUsd: number }
export const defaultMarketSearch: MarketSearchConfig = { largestVaults: 12, minimumVaultUsd: 100_000, minimumAvailableUsd: 10_000 };
function parseMarketSearch(value: unknown): MarketSearchConfig {
  const search = (value as { marketSearch?: Record<string, unknown> } | null)?.marketSearch;
  if (search === undefined) return defaultMarketSearch;
  const { largestVaults, minimumVaultUsd, minimumAvailableUsd } = search ?? {};
  if (typeof largestVaults !== 'number' || !Number.isSafeInteger(largestVaults) || largestVaults < 1 || largestVaults > 50) throw new Error('config/config.json: marketSearch.largestVaults must be a whole number from 1 to 50.');
  const usd = (key: string, amount: unknown) => { if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) throw new Error(`config/config.json: marketSearch.${key} must be a finite, non-negative amount in USD.`); return amount; };
  return { largestVaults, minimumVaultUsd: usd('minimumVaultUsd', minimumVaultUsd), minimumAvailableUsd: usd('minimumAvailableUsd', minimumAvailableUsd) };
}

/** The rate after a loan (src/loan-rate.ts). */
export interface LoanRatesConfig { /** A moving rate is also shown this many days after the loan. */ laterDays: number; /** A model is used only when it gives today's rate within the larger of these: a share of the rate, and percentage points. */ toleranceShare: number; tolerancePoints: number }
export const defaultLoanRates: LoanRatesConfig = { laterDays: 7, toleranceShare: 0.02, tolerancePoints: 0.1 };
function parseLoanRates(value: unknown): LoanRatesConfig {
  const rates = (value as { loanRates?: Record<string, unknown> } | null)?.loanRates;
  if (rates === undefined) return defaultLoanRates;
  const { laterDays, toleranceShare, tolerancePoints } = rates ?? {};
  if (typeof laterDays !== 'number' || !Number.isSafeInteger(laterDays) || laterDays < 1 || laterDays > 365) throw new Error('config/config.json: loanRates.laterDays must be a whole number of days from 1 to 365.');
  if (typeof toleranceShare !== 'number' || !(toleranceShare >= 0 && toleranceShare <= 0.2)) throw new Error('config/config.json: loanRates.toleranceShare must be a share from 0 to 0.2.');
  if (typeof tolerancePoints !== 'number' || !(tolerancePoints >= 0 && tolerancePoints <= 1)) throw new Error('config/config.json: loanRates.tolerancePoints must be percentage points from 0 to 1.');
  return { laterDays, toleranceShare, tolerancePoints };
}

/** Which places to lend are never suggested (src/lending-quality.ts, DeFiMon Manifest rules 48 to 53). */
export interface LendingLimits {
  highestSupplyAprPercent: number; /** With less than this part of its money free, a market counts as full. */ fullBelowPercent: number; minimumLentUsd: number; minimumFreeUsd: number;
  /** Places with less than this are not read at all, so they are not listed as left out either. */ ignoreBelowUsd: number;
  /** The sale of the collateral is tested with all loans of the market, but with no more than this. */ testSaleUsd: number;
  uncoveredPercent: number; brokenVaultPercent: number; /** A market that holds more of a vault than this is tested like a direct loan. */ vaultMarketPercent: number;
  /** The highest rates are tested first, until this many places on one network passed for one coin. */ mostSuggestions: number; saleCacheMinutes: number;
}
export const defaultLendingLimits: LendingLimits = { highestSupplyAprPercent: 50, fullBelowPercent: 0.1, minimumLentUsd: 100_000, minimumFreeUsd: 10_000, ignoreBelowUsd: 1_000, testSaleUsd: 100_000, uncoveredPercent: 1, brokenVaultPercent: 1, vaultMarketPercent: 25, mostSuggestions: 12, saleCacheMinutes: 30 };
function parseLending(value: unknown): LendingLimits {
  const lending = (value as { lending?: Record<string, unknown> } | null)?.lending;
  if (lending === undefined) return defaultLendingLimits;
  const read = (key: keyof LendingLimits) => {
    const n = lending?.[key], whole = key === 'mostSuggestions';
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || whole && (!Number.isSafeInteger(n) || n < 1 || n > 50)) throw new Error(`config/config.json: lending.${key} must be ${whole ? 'a whole number from 1 to 50' : 'a finite, non-negative number'}.`);
    return n;
  };
  return { highestSupplyAprPercent: read('highestSupplyAprPercent'), fullBelowPercent: read('fullBelowPercent'), minimumLentUsd: read('minimumLentUsd'), minimumFreeUsd: read('minimumFreeUsd'), ignoreBelowUsd: read('ignoreBelowUsd'), testSaleUsd: read('testSaleUsd'), uncoveredPercent: read('uncoveredPercent'),
    brokenVaultPercent: read('brokenVaultPercent'), vaultMarketPercent: read('vaultMarketPercent'), mostSuggestions: read('mostSuggestions'), saleCacheMinutes: read('saleCacheMinutes') };
}

/** Liquidity pools of all exchanges (src/pools.ts). A coin in a tiny pool has a price anyone can move. */
export interface LiquidityPoolsConfig { minimumPoolUsd: number; /** Metric's pools list no owners, so its service would get every checked wallet address. Off unless the owner of this copy wants that. */ askMetric: boolean }
export const defaultLiquidityPools: LiquidityPoolsConfig = { minimumPoolUsd: 10_000, askMetric: false };
function parseLiquidityPools(value: unknown): LiquidityPoolsConfig {
  const pools = (value as { liquidityPools?: Record<string, unknown> } | null)?.liquidityPools;
  if (pools === undefined) return defaultLiquidityPools;
  const minimum = pools?.minimumPoolUsd, askMetric = pools?.askMetric ?? false;
  if (typeof minimum !== 'number' || !Number.isFinite(minimum) || minimum < 0) throw new Error('config/config.json: liquidityPools.minimumPoolUsd must be a finite, non-negative amount in USD.');
  if (typeof askMetric !== 'boolean') throw new Error('config/config.json: liquidityPools.askMetric must be true or false.');
  return { minimumPoolUsd: minimum, askMetric };
}

export function parseAppConfig(value: unknown): { cookbook: CookbookConfig; liquidityPools: LiquidityPoolsConfig; testCases: { minimumPositions: number }; riskLevels: RiskLevelsConfig; marketSearch: MarketSearchConfig; loanRates: LoanRatesConfig; lending: LendingLimits; walletHistory: { manualSaveMinimumIntervalMinutes: number } } {
  const cookbook: CookbookConfig = {
    minimumAprPercent: percentage(value, 'minimumAprPercent'),
    savingsEthMinimumAprPercent: percentage(value, 'savingsEthMinimumAprPercent'),
    savingsBtcMinimumAprPercent: percentage(value, 'savingsBtcMinimumAprPercent'),
  };
  const minimumPositions = (value as { testCases?: { minimumPositions?: unknown } }).testCases?.minimumPositions;
  if (typeof minimumPositions !== 'number' || !Number.isSafeInteger(minimumPositions) || minimumPositions < 1) {
    throw new Error('config/config.json: testCases.minimumPositions must be a positive safe integer.');
  }
  return { cookbook, liquidityPools: parseLiquidityPools(value), testCases: { minimumPositions }, riskLevels: parseRiskLevels(value), marketSearch: parseMarketSearch(value), loanRates: parseLoanRates(value), lending: parseLending(value), walletHistory: parseWalletHistoryConfig(value) };
}

export const appConfig = parseAppConfig(config);
/** Stablecoin / Savings stablecoin supply (and, for now, every other position outside the two pegged rules). */
export const cookbookMinimumAprPercent = appConfig.cookbook.minimumAprPercent;
/** Savings ETH supply with ETH-pegged borrow. */
export const cookbookSavingsEthMinimumAprPercent = appConfig.cookbook.savingsEthMinimumAprPercent;
/** Savings BTC supply with BTC-pegged borrow. */
export const cookbookSavingsBtcMinimumAprPercent = appConfig.cookbook.savingsBtcMinimumAprPercent;

/** The smallest pool DeFiMon counts on every exchange except Uniswap, in USD. */
export const minimumPoolUsd = appConfig.liquidityPools.minimumPoolUsd;
/** Whether Metric's own service is asked for a wallet's positions. */
export const askMetric = appConfig.liquidityPools.askMetric;

export const lendingLimits = appConfig.lending;

export const testCasesMinimumPositions = appConfig.testCases.minimumPositions;
export const qualifiesForTestCases = (positionCount: number): boolean => positionCount >= testCasesMinimumPositions;

export const riskLevelBands = appConfig.riskLevels;

/** Extra history saves from Check wallet / Refresh: at most one per this many minutes per wallet. */
export const manualSaveMinimumIntervalMinutes = appConfig.walletHistory.manualSaveMinimumIntervalMinutes;

export const marketSearch = appConfig.marketSearch;
export const loanRates = appConfig.loanRates;
