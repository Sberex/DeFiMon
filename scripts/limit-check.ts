import type { DataFiles } from '../server/data-files.js';
import { LIMIT_ALERTS_PATH, advanceLimitAlerts, emptyLimitAlerts, parseLimitAlerts } from '../server/limit-alerts.js';
import { exitCoins, exitSummary, readExit, type ExitReading, type ExitSummary } from '../src/exits.js';
import { crossings } from '../src/limits.js';
import { overviewProtocols } from '../src/risk-assessment.js';
import type { Portfolio } from '../src/types.js';
import { DEFAULT_API_ORIGINS, apiOrigins } from './api-origin.js';

/** The ways out of the wallet's larger coins, tested through the public API as the website does. Null when no server answered. */
export async function testExits(portfolio: Portfolio, fetcher: typeof fetch = fetch, origins = apiOrigins(process.env.WALLET_HISTORY_API_BASE_URL, DEFAULT_API_ORIGINS)): Promise<ExitSummary | null> {
  const coins = exitCoins(portfolio); if (!coins.length) return exitSummary([]);
  for (const origin of origins) try {
    const r = await fetcher(new URL('/api/exits', origin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(180_000), body: JSON.stringify({ coins: coins.map(({ network, token, amount, inVault, holders }) => ({ network, token, amount, inVault, holders })) }) });
    const readings = r.ok ? (await r.json() as { exits?: ExitReading[] }).exits : null;
    if (readings?.length === coins.length) return exitSummary(coins.map((c, i) => readExit(c, readings[i] ?? null)));
  } catch { /* the next server */ }
  return null;
}
/**
 * After a rebuild: what is over a limit now, compared with what was told before (server/limit-alerts.ts). Returns the number
 * of new warnings. The message itself is sent by the alert monitor, which also checks that the switch is still on.
 */
export async function checkLimits(files: DataFiles, wallet: { address: string; since: string }, portfolio: Portfolio, netValue: number, at = new Date().toISOString(), exits: (p: Portfolio) => Promise<ExitSummary | null> = testExits): Promise<number> {
  const found = crossings({ ...portfolio, protocols: overviewProtocols(portfolio.protocols) }, netValue, await exits(portfolio));
  for (let attempt = 0; attempt < 5; attempt++) {
    const saved = await files.read(LIMIT_ALERTS_PATH), next = advanceLimitAlerts(saved ? parseLimitAlerts(saved.data) : emptyLimitAlerts(), wallet, found, at);
    if (await files.write(LIMIT_ALERTS_PATH, next.file, saved?.version ?? null) === 'ok') return next.told;
  }
  throw new Error('The limit alerts changed repeatedly');
}
