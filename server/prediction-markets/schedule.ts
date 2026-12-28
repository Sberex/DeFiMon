import { day, hour } from '../../src/prediction-markets/shared.js';

const minute = 60000;
/**
 * What a scheduled run has to do now. The forecast counts only in the first minute after 03:00 UTC, so a run that
 * starts up to 45 minutes earlier waits for it. Later runs of the day add the real price.
 * .github/workflows/prediction-history.yml repeats these hours to skip the installation when nothing is due.
 */
export function waitForDecision(now: number): number {
  const decision = Math.floor(now / day) * day + 3 * hour;
  return now < decision && now >= decision - 45 * minute ? decision - now : 0;
}
/** Too early: the forecast of today is not due and waiting would hold the run for hours. */
export const tooEarly = (now: number) => now % day < 3 * hour - 45 * minute;
