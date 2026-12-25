import { exchangeNames, type ExchangeResult } from '../../src/exchanges.js';
import type { WalletBalances } from '../../src/types.js';

/**
 * A pool share of an exchange can be an ordinary coin in the wallet, and the coin list can know it too. The exchange's card says more about
 * it, so it is counted there. The wallet table still names the coin and says where it is counted. A share without a value leaves the coin alone.
 */
export function countSharesOnce(wallets: WalletBalances[], exchanges: readonly ExchangeResult[] = []): WalletBalances[] {
  const key = (chain: string, address: string) => `${chain}:${address.toLowerCase()}`, shown = new Map<string, string>();
  for (const e of exchanges) for (const s of e.shares) if (s.token && s.valueUsd !== null) shown.set(key(s.token.chain, s.token.address), exchangeNames[e.exchange]);
  if (!shown.size) return wallets;
  return wallets.map(w => {
    if (!w.tokens.some(t => !t.excludedReason && shown.has(key(w.chain, t.address)))) return w;
    const tokens = w.tokens.map(t => { const where = shown.get(key(w.chain, t.address)); return where && !t.excludedReason ? { ...t, excludedReason: `Counted under ${where}, so it isn’t added here.` } : t; });
    const counted = tokens.filter(t => !t.excludedReason), known = counted.filter(t => t.valueUsd !== null);
    return { ...w, tokens, pricedValueUsd: known.length ? known.reduce((s, t) => s + t.valueUsd!, 0) : w.status === 'ok' && !counted.length ? 0 : null, unpricedCount: counted.length - known.length };
  });
}
