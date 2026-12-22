import config from '../../config/config.json' with { type: 'json' };
/** A yearly interest rate above this is not believed: the amount is shown as Not classified (Manifest rule 12). */
export const MAX_INTEREST_APR = config.manifest.maxInterestAprPercent / 100;
