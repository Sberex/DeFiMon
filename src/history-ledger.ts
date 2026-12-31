import { useCallback, useState } from 'react';
import { walletFetch } from './sign-in';
import type { LedgerFileRow } from './wallet-months';
/** The wallet's saved transactions: read once, when a position or the list is first opened, and shared by both. */
export interface Ledger { rows: LedgerFileRow[] | null; error: string | null; loading: boolean; open: () => void }
export function useLedger(address: string): Ledger {
  const [state, setState] = useState<{ rows: LedgerFileRow[] | null; error: string | null; loading: boolean }>({ rows: null, error: null, loading: false });
  const open = useCallback(() => {
    setState(s => ({ ...s, error: null, loading: true }));
    walletFetch(address, `/api/wallet-history/${address}/ledger`, { cache: 'no-store' })
      .then(async r => { const body = await r.json().catch(() => null); if (!r.ok || !Array.isArray(body?.rows)) throw new Error(body?.error || 'Transactions could not be read right now.'); setState({ rows: body.rows as LedgerFileRow[], error: null, loading: false }); })
      .catch(e => setState({ rows: null, error: e instanceof Error ? e.message : 'Transactions could not be read right now.', loading: false }));
  }, [address]);
  return { ...state, open };
}
