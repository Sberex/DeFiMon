import { apiUrl } from './api';
import { parseWalletMonths, type WalletMonthsReport } from './wallet-months';
/** The wallet's rebuilt history, or null when it has none yet. */
export async function loadWalletMonths(address: string, signal: AbortSignal): Promise<WalletMonthsReport | null> {
  const r = await fetch(apiUrl(`/api/wallet-history/${address}/months`), { signal, cache: 'no-store' });
  if (r.status === 404) return null;
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.error || 'Rebuilt history could not be read right now.');
  return parseWalletMonths(body);
}
