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
/** The kinds of loans with limits of their own (docs/risk/risk-thresholds-study.md). `peggedCoins`: staked and wrapped forms of the coins in `alsoPegged`. `trading`: accounts on exchanges, by the price move that closes them. */
export type RiskGroup = 'standard' | 'pegged' | 'peggedCoins' | 'currencies' | 'gold' | 'bitcoin' | 'ether' | 'bitcoinEther' | 'coinPairs' | 'trading';
export type RiskLevelsConfig = Record<RiskGroup, RiskBands>;
export const defaultRiskLevels: RiskLevelsConfig = { standard: { highBelow: 1.2, watchBelow: 1.5 }, pegged: { highBelow: 1.01, watchBelow: 1.02 }, peggedCoins: { highBelow: 1.01, watchBelow: 1.03 }, currencies: { highBelow: 1.02, watchBelow: 1.05 }, gold: { highBelow: 1.05, watchBelow: 1.12 },
  bitcoin: { highBelow: 1.13, watchBelow: 1.35 }, ether: { highBelow: 1.18, watchBelow: 1.4 }, bitcoinEther: { highBelow: 1.1, watchBelow: 1.22 }, coinPairs: { highBelow: 1.15, watchBelow: 1.4 }, trading: { highBelow: 1.1, watchBelow: 1.3 } };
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
  return Object.fromEntries((Object.keys(defaultRiskLevels) as RiskGroup[]).map(key => [key, bands(key)])) as RiskLevelsConfig;
}

/** Coins whose staked and wrapped forms get the pegged bands too, but only while past prices can make the label stricter (server/risk-outlook.ts). */
function parseAlsoPegged(value: unknown): string[] {
  const coins = (value as { riskLevels?: { alsoPegged?: unknown } } | null)?.riskLevels?.alsoPegged ?? [];
  if (!Array.isArray(coins) || coins.some(coin => typeof coin !== 'string' || !/^[A-Z][A-Z0-9]{0,11}$/.test(coin))) throw new Error('config/config.json: riskLevels.alsoPegged must be a list of coin names, such as ["BNB"], as `_follows` in token-matches.json has them.');
  return coins as string[];
}
/** Which coins, with their staked and wrapped forms, belong to the groups `gold`, `bitcoin` and `ether`. */
export type CoinGroups = Record<'gold' | 'bitcoin' | 'ether', string[]>;
export const defaultCoinGroups: CoinGroups = { gold: ['GOLD'], bitcoin: ['BTC'], ether: ['ETH', 'BNB'] };
function parseCoinGroups(value: unknown): CoinGroups {
  const groups = (value as { riskLevels?: { coinGroups?: Record<string, unknown> } } | null)?.riskLevels?.coinGroups; if (groups === undefined) return defaultCoinGroups;
  const seen = new Set<string>(), coins = (key: keyof CoinGroups) => {
    const list = groups?.[key]; if (!Array.isArray(list) || list.some(coin => typeof coin !== 'string' || !/^[A-Z][A-Z0-9]{0,11}$/.test(coin) || seen.has(coin))) throw new Error(`config/config.json: riskLevels.coinGroups.${key} must be a list of coin names, such as ["BTC"], and no coin can be in two groups.`);
    for (const coin of list as string[]) seen.add(coin); return list as string[];
  };
  return { gold: coins('gold'), bitcoin: coins('bitcoin'), ether: coins('ether') };
}

/** When interest or past prices make a label stricter than the bands (src/risk-outlook.ts). */
export interface RiskLimits { watchInterestDays: number; highPastWeeksPercent: number; watchPastWeeksPercent: number; pastDays: number; leastPastDays: number; pastSeconds: number; /** Prices of one moment a day miss the lowest ones in between. */ betweenDaysPercent: number; dollarMovesPercent: number }
export const defaultRiskLimits: RiskLimits = { watchInterestDays: 30, highPastWeeksPercent: 10, watchPastWeeksPercent: 1, pastDays: 730, leastPastDays: 180, pastSeconds: 6, betweenDaysPercent: 20, dollarMovesPercent: 10 };
function parseRiskLimits(value: unknown): RiskLimits {
  const limits = (value as { riskLevels?: { stricter?: Record<string, unknown> } } | null)?.riskLevels?.stricter; if (limits === undefined) return defaultRiskLimits;
  const number = (key: keyof RiskLimits, most: number) => { const n = limits?.[key]; if (typeof n !== 'number' || !(n > 0 && n <= most)) throw new Error(`config/config.json: riskLevels.stricter.${key} must be a number above 0, up to ${most}.`); return n; };
  const found = { watchInterestDays: number('watchInterestDays', 365), highPastWeeksPercent: number('highPastWeeksPercent', 100), watchPastWeeksPercent: number('watchPastWeeksPercent', 100), pastDays: number('pastDays', 1_825), leastPastDays: number('leastPastDays', 1_825), pastSeconds: number('pastSeconds', 60), betweenDaysPercent: number('betweenDaysPercent', 100), dollarMovesPercent: number('dollarMovesPercent', 100) };
  if (found.watchPastWeeksPercent > found.highPastWeeksPercent) throw new Error('config/config.json: riskLevels.stricter.watchPastWeeksPercent must be at or below highPastWeeksPercent.');
  return found;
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
export interface MarketSearchConfig { /** Per lender and network, the vaults that hold the most of a coin. */ largestVaults: number; minimumVaultUsd: number; minimumAvailableUsd: number; /** Suggestions for a coin or pair are read again only after this long. */ reuseMinutes: number; /** Where a supply cap leaves room for a part of a loan or deposit: the smallest part that is suggested. */ minimumPartialMoveUsd: number }
export const defaultMarketSearch: MarketSearchConfig = { largestVaults: 12, minimumVaultUsd: 100_000, minimumAvailableUsd: 10_000, reuseMinutes: 10, minimumPartialMoveUsd: 100 };
function parseMarketSearch(value: unknown): MarketSearchConfig {
  const search = (value as { marketSearch?: Record<string, unknown> } | null)?.marketSearch;
  if (search === undefined) return defaultMarketSearch;
  const { largestVaults, minimumVaultUsd, minimumAvailableUsd, reuseMinutes = defaultMarketSearch.reuseMinutes, minimumPartialMoveUsd = defaultMarketSearch.minimumPartialMoveUsd } = search ?? {};
  if (typeof largestVaults !== 'number' || !Number.isSafeInteger(largestVaults) || largestVaults < 1 || largestVaults > 50) throw new Error('config/config.json: marketSearch.largestVaults must be a whole number from 1 to 50.');
  const usd = (key: string, amount: unknown) => { if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) throw new Error(`config/config.json: marketSearch.${key} must be a finite, non-negative amount in USD.`); return amount; };
  if (typeof reuseMinutes !== 'number' || !Number.isFinite(reuseMinutes) || reuseMinutes < 0 || reuseMinutes > 60) throw new Error('config/config.json: marketSearch.reuseMinutes must be a number of minutes from 0 to 60.');
  return { largestVaults, minimumVaultUsd: usd('minimumVaultUsd', minimumVaultUsd), minimumAvailableUsd: usd('minimumAvailableUsd', minimumAvailableUsd), reuseMinutes, minimumPartialMoveUsd: usd('minimumPartialMoveUsd', minimumPartialMoveUsd) };
}

/** When a provider of blockchain data that refused is asked again (server/nodes.ts). */
export interface NodeSettings { /** After Alchemy said that a key's month is used up, or that the key is not valid. */ alchemyAgainMinutes: number; /** After a node gave no answer in time, or failed three times in a row. */ unreachableMinutes: number }
export const defaultNodeSettings: NodeSettings = { alchemyAgainMinutes: 10, unreachableMinutes: 2 };
function parseNodes(value: unknown): NodeSettings {
  const nodes = (value as { nodes?: Record<string, unknown> } | null)?.nodes;
  if (nodes === undefined) return defaultNodeSettings;
  const minutes = (key: keyof NodeSettings) => { const n = nodes?.[key]; if (typeof n !== 'number' || !(n > 0 && n <= 1_440)) throw new Error(`config/config.json: nodes.${key} must be a number of minutes above 0, up to 1440.`); return n; };
  return { alchemyAgainMinutes: minutes('alchemyAgainMinutes'), unreachableMinutes: minutes('unreachableMinutes') };
}

/** The rate after a loan (src/loan-rate.ts). */
export interface LoanRatesConfig { /** A moving rate is also shown this many days after the loan. */ laterDays: number; /** A model is used only when it gives today's rate within the larger of these: a share of the rate, and percentage points. */ toleranceShare: number; tolerancePoints: number; /** The figure of the last 30 days for a whole wallet needs known rates for at least this percent of its net value. */ monthFigureKnownPercent: number }
export const defaultLoanRates: LoanRatesConfig = { laterDays: 7, toleranceShare: 0.02, tolerancePoints: 0.1, monthFigureKnownPercent: 50 };
function parseLoanRates(value: unknown): LoanRatesConfig {
  const rates = (value as { loanRates?: Record<string, unknown> } | null)?.loanRates;
  if (rates === undefined) return defaultLoanRates;
  const { laterDays, toleranceShare, tolerancePoints, monthFigureKnownPercent = defaultLoanRates.monthFigureKnownPercent } = rates ?? {};
  if (typeof laterDays !== 'number' || !Number.isSafeInteger(laterDays) || laterDays < 1 || laterDays > 365) throw new Error('config/config.json: loanRates.laterDays must be a whole number of days from 1 to 365.');
  if (typeof toleranceShare !== 'number' || !(toleranceShare >= 0 && toleranceShare <= 0.2)) throw new Error('config/config.json: loanRates.toleranceShare must be a share from 0 to 0.2.');
  if (typeof tolerancePoints !== 'number' || !(tolerancePoints >= 0 && tolerancePoints <= 1)) throw new Error('config/config.json: loanRates.tolerancePoints must be percentage points from 0 to 1.');
  if (typeof monthFigureKnownPercent !== 'number' || !(monthFigureKnownPercent > 0 && monthFigureKnownPercent <= 100)) throw new Error('config/config.json: loanRates.monthFigureKnownPercent must be a percentage above 0, up to 100.');
  return { laterDays, toleranceShare, tolerancePoints, monthFigureKnownPercent };
}

/** Which places to lend are never suggested (src/lending-quality.ts, DeFiMon Manifest rules 48 to 53). */
export interface LendingLimits {
  highestSupplyAprPercent: number; /** With less than this part of its money free, a market counts as full. */ fullBelowPercent: number; /** A deposit counts in full when its borrowers can pay back at least this much of it. */ paidBackFromPercent: number; /** With less own money than this part of what is supplied, a yearly rate says nothing. */ leastOwnPercent: number; minimumLentUsd: number; minimumFreeUsd: number;
  /** Places with less than this are not read at all, so they are not listed as left out either. */ ignoreBelowUsd: number;
  /** The sale of the collateral is tested with all loans of the market, but with no more than this. */ testSaleUsd: number;
  uncoveredPercent: number; brokenVaultPercent: number; /** A market that holds more of a vault than this is tested like a direct loan. */ vaultMarketPercent: number;
  /** The highest rates are tested first, until this many places on one network passed for one coin. */ mostSuggestions: number; saleCacheMinutes: number;
}
export const defaultLendingLimits: LendingLimits = { highestSupplyAprPercent: 120, fullBelowPercent: 0.1, paidBackFromPercent: 99, leastOwnPercent: 1, minimumLentUsd: 10_000, minimumFreeUsd: 1_000, ignoreBelowUsd: 1_000, testSaleUsd: 100_000, uncoveredPercent: 1, brokenVaultPercent: 1, vaultMarketPercent: 25, mostSuggestions: 12, saleCacheMinutes: 30 };
function parseLending(value: unknown): LendingLimits {
  const lending = (value as { lending?: Record<string, unknown> } | null)?.lending;
  if (lending === undefined) return defaultLendingLimits;
  const read = (key: keyof LendingLimits) => {
    const n = lending?.[key], whole = key === 'mostSuggestions';
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || whole && (!Number.isSafeInteger(n) || n < 1 || n > 50)) throw new Error(`config/config.json: lending.${key} must be ${whole ? 'a whole number from 1 to 50' : 'a finite, non-negative number'}.`);
    return n;
  };
  return { highestSupplyAprPercent: read('highestSupplyAprPercent'), fullBelowPercent: read('fullBelowPercent'), paidBackFromPercent: read('paidBackFromPercent'), leastOwnPercent: read('leastOwnPercent'), minimumLentUsd: read('minimumLentUsd'), minimumFreeUsd: read('minimumFreeUsd'), ignoreBelowUsd: read('ignoreBelowUsd'), testSaleUsd: read('testSaleUsd'), uncoveredPercent: read('uncoveredPercent'),
    brokenVaultPercent: read('brokenVaultPercent'), vaultMarketPercent: read('vaultMarketPercent'), mostSuggestions: read('mostSuggestions'), saleCacheMinutes: read('saleCacheMinutes') };
}

/** Liquidity pools of all exchanges (src/pools.ts). A coin in a tiny pool has a price anyone can move. */
export interface LiquidityPoolsConfig { minimumPoolUsd: number }
export const defaultLiquidityPools: LiquidityPoolsConfig = { minimumPoolUsd: 10_000 };
function parseLiquidityPools(value: unknown): LiquidityPoolsConfig {
  const pools = (value as { liquidityPools?: Record<string, unknown> } | null)?.liquidityPools;
  if (pools === undefined) return defaultLiquidityPools;
  const minimum = pools?.minimumPoolUsd;
  if (typeof minimum !== 'number' || !Number.isFinite(minimum) || minimum < 0) throw new Error('config/config.json: liquidityPools.minimumPoolUsd must be a finite, non-negative amount in USD.');
  return { minimumPoolUsd: minimum };
}

export function parseAppConfig(value: unknown): { cookbook: CookbookConfig; liquidityPools: LiquidityPoolsConfig; testCases: { minimumPositions: number }; riskLevels: RiskLevelsConfig; alsoPegged: string[]; coinGroups: CoinGroups; riskLimits: RiskLimits; marketSearch: MarketSearchConfig; loanRates: LoanRatesConfig; lending: LendingLimits; walletHistory: { manualSaveMinimumIntervalMinutes: number }; nodes: NodeSettings } {
  const cookbook: CookbookConfig = {
    minimumAprPercent: percentage(value, 'minimumAprPercent'),
    savingsEthMinimumAprPercent: percentage(value, 'savingsEthMinimumAprPercent'),
    savingsBtcMinimumAprPercent: percentage(value, 'savingsBtcMinimumAprPercent'),
  };
  const minimumPositions = (value as { testCases?: { minimumPositions?: unknown } }).testCases?.minimumPositions;
  if (typeof minimumPositions !== 'number' || !Number.isSafeInteger(minimumPositions) || minimumPositions < 1) {
    throw new Error('config/config.json: testCases.minimumPositions must be a positive safe integer.');
  }
  return { cookbook, liquidityPools: parseLiquidityPools(value), testCases: { minimumPositions }, riskLevels: parseRiskLevels(value), alsoPegged: parseAlsoPegged(value), coinGroups: parseCoinGroups(value), riskLimits: parseRiskLimits(value), marketSearch: parseMarketSearch(value), loanRates: parseLoanRates(value), lending: parseLending(value), walletHistory: parseWalletHistoryConfig(value), nodes: parseNodes(value) };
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

export const lendingLimits = appConfig.lending;

export const testCasesMinimumPositions = appConfig.testCases.minimumPositions;
export const qualifiesForTestCases = (positionCount: number): boolean => positionCount >= testCasesMinimumPositions;

export const riskLevelBands = appConfig.riskLevels;
export const alsoPegged: ReadonlySet<string> = new Set(appConfig.alsoPegged);
export const coinGroups = appConfig.coinGroups;

/** Extra history saves from Check wallet / Refresh: at most one per this many minutes per wallet. */
export const manualSaveMinimumIntervalMinutes = appConfig.walletHistory.manualSaveMinimumIntervalMinutes;

export const marketSearch = appConfig.marketSearch;
export const loanRates = appConfig.loanRates;
export const riskLimits = appConfig.riskLimits;
export const nodeSettings = appConfig.nodes;
