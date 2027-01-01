import type { Section } from './components/institutional/AppShell';
import { checkSources, type CheckSource, type FirstSource } from './wallet-history';
/**
 * How much DeFiMon is used, as the admin page shows it (docs/website/admin.md). Only counts for each day (GMT): never an address, a
 * device or anything else about one person. Our own tests and jobs are left out, except in `checks` and `wallets`, where they have names of their own.
 */
export type Counts = Record<string, number>;
/** How often, seconds altogether, and the slowest one in seconds. */
export type Times = Record<string, [count: number, seconds: number, slowest: number]>;
export interface UsageDay {
  /** Wallet checks, different wallets, and wallets that had been checked on an earlier day, each by where the check came from. */
  checks: Counts; wallets: Counts; back: Counts;
  /** Page loads of the website, the website that led there, and the pages that were opened. */
  visits: number; from: Counts; pages: Counts;
  /** What people asked the server for (FEATURES): answered, refused because it was busy, not answered, and left before the answer came. */
  used: Counts; busy: Counts; failed: Counts; left: Counts; time: Times;
  /** Wallets with something in a protocol, and checks in which a protocol could not be read in full, by "Protocol · Network". */
  found: Counts; gaps: Counts;
}
export type UsageCounter = Exclude<keyof UsageDay, 'visits' | 'time'>;
export interface UsageFile { version: 1; days: Record<string, UsageDay> }
export const usageCounters = ['checks', 'wallets', 'back', 'from', 'pages', 'used', 'busy', 'failed', 'left', 'found', 'gaps'] as const satisfies readonly UsageCounter[];
export const emptyDay = (): UsageDay => ({ checks: {}, wallets: {}, back: {}, visits: 0, from: {}, pages: {}, used: {}, busy: {}, failed: {}, left: {}, time: {}, found: {}, gaps: {} });
const MOST_NAMES = 300;
const add = (to: Counts, from: Counts) => { for (const [name, n] of Object.entries(from)) { const key = Object.hasOwn(to, name) || Object.keys(to).length < MOST_NAMES ? name : 'others'; to[key] = (to[key] ?? 0) + n; } };
export function addDay(to: UsageDay, from: UsageDay): UsageDay {
  for (const name of usageCounters) add(to[name], from[name]);
  for (const [name, [n, seconds, slowest]] of Object.entries(from.time)) { const old = to.time[name] ?? [0, 0, 0]; to.time[name] = [old[0] + n, Math.round((old[1] + seconds) * 10) / 10, Math.max(old[2], slowest)]; }
  to.visits += from.visits; return to;
}
/** Refuses a file it does not understand, so that it is never replaced by an empty one. */
export function parseUsage(value: unknown): UsageFile {
  const file = value as UsageFile, number = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0, record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!record(file) || file.version !== 1 || !record(file.days)) throw new Error('Not a usage file.');
  for (const [day, d] of Object.entries(file.days)) if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !record(d) || !number(d.visits) || usageCounters.some(c => !record(d[c]) || !Object.values(d[c]).every(number)) || !record(d.time) || !Object.values(d.time).every(t => Array.isArray(t) && t.length === 3 && t.every(number))) throw new Error('Not a usage file.');
  return file;
}
export const gmtDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Pages of the website that are counted, by the name the page sends. */
export const usagePages = {
  simple: 'Simple view', overview: 'Wallet overview', history: 'History', alerts: 'Alerts', 'net-position': 'Net position', recommendations: 'Recommendations', cookbook: 'Cookbook', discovery: 'Market discovery', savings: 'Savings stablecoins', pegged: 'Pegged assets', 'prediction-markets': 'Prediction markets', risk: 'Risk assessment',
  vault: 'Morpho vault page', marketoutlook: '2027 report page', options: 'Options',
} as const satisfies Record<Section, string> & Record<string, string>;
export type UsagePage = keyof typeof usagePages;
/** What people ask the server for. The first rule that fits "METHOD /path" counts; anything else is not counted. */
export const FEATURES: readonly (readonly [RegExp, string])[] = [
  [/^GET \/api\/portfolio\//, 'Wallet check'], [/^GET \/api\/rewards\//, 'Merkl rewards'], [/^GET \/api\/ens\//, 'Wallet name'],
  [/^POST \/api\/recommendations$/, 'Recommendations'], [/^POST \/api\/market-discovery$/, 'Market discovery'], [/^POST \/api\/leveraged-strategies$/, 'Leveraged strategies'], [/^POST \/api\/strategy-borrowers$/, 'Borrowers of a market'],
  [/^POST \/api\/(btc|eth)-markets$/, 'Pegged assets markets'], [/^GET \/api\/(savings-stablecoins|pegged-assets)\//, 'Savings coin rates'], [/^POST \/api\/exits$/, 'Can you get out today?'],
  [/^GET \/api\/morpho-vaults\//, 'Morpho vault'], [/^POST \/api\/morpho-vaults\//, 'Vault deposit or withdrawal quote'],
  [/^GET \/api\/wallet-history\/[^/]+\/months$/, 'History'], [/^POST \/api\/wallet-history\/[^/]+\/(rebuild|extend-history)$/, 'History rebuild started'],
  [/^POST \/api\/wallet-history\/[^/]+\/(alerts|limit-alerts|loan-alerts|room-alerts)$/, 'Alert changed'], [/^POST \/api\/wallet-history\/[^/]+\/answers(\/change)?$/, 'Payment answers saved'], [/^POST \/api\/wallet-history\/[^/]+\/liquidation-prices$/, 'Liquidation price worked out'],
  [/^POST \/api\/auth\/session$/, 'Sign-in with a wallet'], [/^GET \/api\/market-report\//, '2027 report'], [/^GET \/api\/prediction-markets/, 'Prediction markets'],
];
/** The tools of the Claude and ChatGPT plugins. */
export const pluginTools: Record<string, string> = { get_portfolio: 'Plugin: wallet', get_rewards: 'Plugin: rewards', get_better_rates: 'Plugin: better rates', find_markets: 'Plugin: where to lend or borrow', get_best_positions: 'Plugin: best positions', get_safety_score: 'Plugin: safety score', try_step: 'Plugin: try a step' };
export const featureOf = (method: string, path: string) => FEATURES.find(([rule]) => rule.test(`${method} ${path}`))?.[1] ?? null;

/** Names of the sources for people. */
export const sourceNames: Record<FirstSource, string> = { web: 'Website', marketoutlook: '2027 report page', claude: 'Claude', chatgpt: 'ChatGPT', admin: 'You', other: 'Did not say', 'claude-test-script': 'Our tests (Claude)', 'chatgpt-test-script': 'Our tests (ChatGPT)', borrowers: 'Lists of borrowers' };
/** Sources that our own work makes. All others can be a visitor, or the owner of DeFiMon in a browser that never opened /admin. */
export const ownWork: ReadonlySet<string> = new Set<FirstSource>(['admin', 'claude-test-script', 'chatgpt-test-script', 'borrowers']);
export const peopleSources = checkSources.filter((s): s is CheckSource => !ownWork.has(s));
