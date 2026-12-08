import config from '../config/config.json' with { type: 'json' };

export function parseAppConfig(value: unknown): { cookbook: { minimumAprPercent: number }; uniswap: { capitalValuationPeriodHours: number }; testCases: { minimumPositions: number } } {
  const percent = (value as { cookbook?: { minimumAprPercent?: unknown } } | null)?.cookbook?.minimumAprPercent;
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) {
    throw new Error('config/config.json: cookbook.minimumAprPercent must be a finite, non-negative percentage.');
  }
  const hours = (value as { uniswap?: { capitalValuationPeriodHours?: unknown } }).uniswap?.capitalValuationPeriodHours;
  if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 1 || hours > 720) {
    throw new Error('config/config.json: uniswap.capitalValuationPeriodHours must be an integer from 1 to 720 hours.');
  }
  const minimumPositions = (value as { testCases?: { minimumPositions?: unknown } }).testCases?.minimumPositions;
  if (typeof minimumPositions !== 'number' || !Number.isSafeInteger(minimumPositions) || minimumPositions < 1) {
    throw new Error('config/config.json: testCases.minimumPositions must be a positive safe integer.');
  }
  return { cookbook: { minimumAprPercent: percent }, uniswap: { capitalValuationPeriodHours: hours }, testCases: { minimumPositions } };
}

export const appConfig = parseAppConfig(config);
export const cookbookMinimumAprPercent = appConfig.cookbook.minimumAprPercent;

export const uniswapCapitalValuationPeriodHours = appConfig.uniswap.capitalValuationPeriodHours;

export const testCasesMinimumPositions = appConfig.testCases.minimumPositions;
export const qualifiesForTestCases = (positionCount: number): boolean => positionCount >= testCasesMinimumPositions;
