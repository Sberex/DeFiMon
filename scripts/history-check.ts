import type { MerklRewards, Portfolio } from '../src/types.js';
import { apiOrigins, DEFAULT_API_ORIGINS } from './api-origin.js';
import { jobHeaders } from '../server/sign-in.js';

export type Anchor = { savedAt: string; portfolio: Portfolio; rewards?: MerklRewards | null };

/** Try the actual read on alternate servers. Health checks alone cannot confirm a portfolio read. */
export async function freshCheck(address: string, fetcher = fetch,
  origins = apiOrigins(process.env.WALLET_HISTORY_API_BASE_URL, DEFAULT_API_ORIGINS),
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
  minimumTime = -Infinity, now = Date.now) {
  let partial: Anchor | null = null;
  for (let i = 0; i < Math.max(3, origins.length); i++) {
    if (i) await wait(2000 * i);
    const base = origins[i % origins.length];
    const read = async (path: string, timeout: number) => {
      const response = await fetcher(new URL(path,base), {headers:jobHeaders(),signal:AbortSignal.timeout(timeout),cache:'no-store'});
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    };
    try {
      const [p, r] = await Promise.all([
        read('/api/portfolio/' + address + '?chain=all&initiator=monitor',300_000),
        read('/api/rewards/' + address,90_000).catch(() => null),
      ]);
      const portfolio = p as Portfolio;
      if (portfolio?.address?.toLowerCase() !== address.toLowerCase() || !Array.isArray(portfolio.protocols) ||
          !Number.isFinite(Date.parse(portfolio.updatedAt)) || (portfolio.networks?.length && !portfolio.networks.some(n => n.status === 'ok'))) continue;
      // A cached HTTP 200 can still be older than the last published valuation.
      const at = Date.parse(portfolio.updatedAt), received = now();
      if (at < Math.max(minimumTime, received - 15 * 60_000) || at > received + 60_000) {
        console.warn(`Rejected stale or future wallet valuation on attempt ${i + 1}: ${portfolio.updatedAt}`);
        continue;
      }
      if (!portfolio.wallets?.some(w => Number.isFinite(w.pricedValueUsd)) &&
          !portfolio.protocols.some(p => p.status === 'ok' || p.status === 'partial') &&
          !portfolio.uniswap?.some(u => u.positions.length)) continue;
      const rewards = r?.address?.toLowerCase() === address.toLowerCase() && Array.isArray(r.networks) && r.status !== 'error' ? r as MerklRewards : null;
      const snapshot = {savedAt: portfolio.updatedAt, portfolio, rewards};
      if (rewards && !portfolio.networks?.some(n => n.status === 'error') &&
          !portfolio.wallets?.some(w => w.status === 'error') && !portfolio.protocols.some(p => p.status === 'error')) return snapshot;
      if (!partial || (portfolio.networks?.filter(n => n.status === 'ok').length ?? 0) + Number(!!rewards) >
          (partial.portfolio.networks?.filter(n => n.status === 'ok').length ?? 0) + Number(!!partial.rewards)) partial = snapshot;
    } catch { console.warn('Wallet read failed on attempt ' + (i+1)); }
  }
  return partial;
}
