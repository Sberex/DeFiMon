import config from '../config/config.json' with { type: 'json' };

export interface CookbookConfig { minimumAprPercent: number; savingsEthMinimumAprPercent: number; savingsBtcMinimumAprPercent: number }
const percentage = (value: unknown, key: keyof CookbookConfig): number => {
  const percent = (value as { cookbook?: Record<string, unknown> } | null)?.cookbook?.[key];
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) {
    throw new Error(`config/config.json: cookbook.${key} must be a finite, non-negative percentage.`);
  }
  return percent;
};

export function parseAppConfig(value: unknown): { cookbook: CookbookConfig; uniswap: { capitalValuationPeriodHours: number }; testCases: { minimumPositions: number } } {
  const cookbook: CookbookConfig = {
    minimumAprPercent: percentage(value, 'minimumAprPercent'),
    savingsEthMinimumAprPercent: percentage(value, 'savingsEthMinimumAprPercent'),
    savingsBtcMinimumAprPercent: percentage(value, 'savingsBtcMinimumAprPercent'),
  };
  const hours = (value as { uniswap?: { capitalValuationPeriodHours?: unknown } }).uniswap?.capitalValuationPeriodHours;
  if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 1 || hours > 720) {
    throw new Error('config/config.json: uniswap.capitalValuationPeriodHours must be an integer from 1 to 720 hours.');
  }
  const minimumPositions = (value as { testCases?: { minimumPositions?: unknown } }).testCases?.minimumPositions;
  if (typeof minimumPositions !== 'number' || !Number.isSafeInteger(minimumPositions) || minimumPositions < 1) {
    throw new Error('config/config.json: testCases.minimumPositions must be a positive safe integer.');
  }
  return { cookbook, uniswap: { capitalValuationPeriodHours: hours }, testCases: { minimumPositions } };
}

export const appConfig = parseAppConfig(config);
/** Stablecoin / Savings stablecoin supply (and, for now, every other position outside the two pegged rules). */
export const cookbookMinimumAprPercent = appConfig.cookbook.minimumAprPercent;
/** Savings ETH supply with ETH-pegged borrow. */
export const cookbookSavingsEthMinimumAprPercent = appConfig.cookbook.savingsEthMinimumAprPercent;
/** Savings BTC supply with BTC-pegged borrow. */
export const cookbookSavingsBtcMinimumAprPercent = appConfig.cookbook.savingsBtcMinimumAprPercent;

export const uniswapCapitalValuationPeriodHours = appConfig.uniswap.capitalValuationPeriodHours;

export const testCasesMinimumPositions = appConfig.testCases.minimumPositions;
export const qualifiesForTestCases = (positionCount: number): boolean => positionCount >= testCasesMinimumPositions;
