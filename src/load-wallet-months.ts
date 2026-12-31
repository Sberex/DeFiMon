import { walletFetch } from './sign-in';
import { parseWalletMonths, type WalletMonthsReport } from './wallet-months';
/** The owner closed the history to everyone else. */
export class PrivateHistory extends Error {}
/** The wallet's rebuilt history, or null when it has none yet. */
export async function loadWalletMonths(address: string, signal: AbortSignal): Promise<WalletMonthsReport | null> {
  const r = await walletFetch(address, `/api/wallet-history/${address}/months`, { signal, cache: 'no-store' });
  if (r.status === 404) return null;
  const body = await r.json().catch(() => null);
  if (r.status === 401 || r.status === 403) throw new PrivateHistory(body?.error || 'The owner of this wallet keeps this page private.');
  if (!r.ok) throw new Error(body?.error || 'Rebuilt history could not be read right now.');
  return parseWalletMonths(body);
}
