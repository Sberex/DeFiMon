/**
 * What must hold in config/config.json: every setting has its explanation on the line above it ("// name"), no explanation is
 * left without its setting, every group stands under a category ("// ===== 1. NAME ====="), and no number can stop the program, such as a limit of zero searches at the same time.
 */
type Settings = Record<string, unknown>;
const COUNT = /^most(?!PassedOnTimes)[A-Z]|AtOnce$|PerMinute$|PerTenMinutes$|PerRun$|PerMonth$|^(separateSearches|failuresBeforeRest|requestsAtOnce|firstMonths|monthsInTable|positionsFromEachEnd|transactionsShown|maxVaults|largestVaults|minimumPositions)$/;
const TIME = /(Ms|Seconds|Minutes|Hours|Days|days)$/;
/** Zero is a choice here: search every time. */
const MAY_BE_ZERO = new Set(['reuseMinutes']);
/** Morpho blocks a server for 7 days after 834 requests in 10 minutes. */
const MORPHO_BLOCKS_AT = 834;

function numberProblem(name: string, value: number): string | null {
  if (!Number.isFinite(value) || value < 0) return 'must be a number, 0 or more';
  if (COUNT.test(name) && (!Number.isSafeInteger(value) || value < 1)) return 'must be a whole number, 1 or more';
  if (TIME.test(name) && !MAY_BE_ZERO.has(name) && value === 0) return 'must be above 0';
  if (/^healthFactor/.test(name) && !(value > 1 && value < 2)) return 'must be between 1 and 2';
  if (name === 'requestsPerTenMinutes' && value >= MORPHO_BLOCKS_AT) return `must be below ${MORPHO_BLOCKS_AT}`;
  return null;
}
const CATEGORY = /^\/\/ ===== \d+\. .+ =====$/;
/** Groups that stand above the first category of the file. */
export function withoutCategory(settings: Settings): string[] {
  const names = Object.keys(settings), first = names.findIndex(name => CATEGORY.test(name));
  return names.filter((name, i) => !name.startsWith('//') && (first < 0 || i < first));
}
export function configProblems(settings: Settings, path = ''): string[] {
  return Object.entries(settings).flatMap(([name, value]) => {
    const at = path + name;
    if (name.startsWith('//')) {
      if (typeof value !== 'string' || !value.trim()) return [`${at} must be a text that explains the setting`];
      return name === '//' || CATEGORY.test(name) || Object.hasOwn(settings, name.slice(3)) ? [] : [`${at} explains a setting that is not there`];
    }
    const missing = Object.hasOwn(settings, `// ${name}`) ? [] : [`${at} has no explanation. Add a line "// ${name}" above it`];
    if (value && typeof value === 'object' && !Array.isArray(value)) return [...missing, ...configProblems(value as Settings, `${at}.`)];
    if (Array.isArray(value) && value.length && value.every(n => typeof n === 'string' && n.trim())) return missing;
    if (/Day$/.test(name) && typeof value === 'string') return !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ? [...missing, `${at} must be a date such as 2025-10-10`] : missing;
    const numbers = Array.isArray(value) ? value : [value], problem = numbers.map(n => typeof n === 'number' ? numberProblem(name, n) : typeof n === 'boolean' ? null : 'must be a number, true or false').find(Boolean);
    return problem ? [...missing, `${at} ${problem}`] : missing;
  });
}
