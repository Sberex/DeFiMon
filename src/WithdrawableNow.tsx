import { useEffect, useState } from 'react';
import { apiUrl } from './api';
import type { NetworkId, Position } from './types';
import { summarizeWithdrawable, withdrawableTokens, type WithdrawableResult } from './withdrawable';

// At most two position checks in flight from this page; the rest wait their turn.
let active = 0; const waiting: (() => void)[] = [];
async function queued<T>(run: () => Promise<T>): Promise<T> {
  if (active >= 2) await new Promise<void>(resolve => waiting.push(resolve));
  active++;
  try { return await run(); } finally { active--; waiting.shift()?.(); }
}
const usd = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(v);
const amount = (v: number) => new Intl.NumberFormat('en-US', { maximumSignificantDigits: 7 }).format(v);

/** "Withdrawable now": min(your supplied balance, what the market can pay out right now). Read-only; never shown as zero when unknown. */
export function WithdrawableNow({ position, protocol, network, wallet }: { position: Position; protocol: string; network: NetworkId; wallet?: string }) {
  const tokens = withdrawableTokens(position);
  const key = JSON.stringify([wallet, network, protocol, position.id, tokens]);
  const [state, setState] = useState<{ key: string; result?: WithdrawableResult; error?: string }>({ key });
  const [retry, setRetry] = useState(0);
  const current = state.key === key ? state : { key };
  useEffect(() => {
    if (!wallet || !tokens.length) return;
    const request = new AbortController();
    void queued(async () => {
      if (request.signal.aborted) return;
      try {
        const response = await fetch(apiUrl('/api/withdrawable'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal: AbortSignal.any([request.signal, AbortSignal.timeout(60000)]), body: JSON.stringify({ address: wallet, network, protocol, positionId: position.id, tokens }) });
        if (!response.ok) throw Error(response.status === 429 ? 'Withdrawal checks are busy. Retry shortly.' : 'Withdrawal liquidity could not be checked.');
        const result = await response.json() as WithdrawableResult;
        if (result.positionId !== position.id || !Array.isArray(result.assets)) throw Error('Withdrawal liquidity response could not be verified.');
        if (!request.signal.aborted) setState({ key, result });
      } catch (error) { if (!request.signal.aborted) setState({ key, error: error instanceof Error && error.name !== 'TimeoutError' ? error.message : 'Withdrawal liquidity could not be checked.' }); }
    });
    return () => request.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, retry]);
  if (!wallet || !tokens.length || position.riskAssessment) return null;
  if (!current.result) return <section className="withdrawable-now" aria-label="Withdrawable now" aria-live="polite"><span className="withdrawable-label">Withdrawable now</span>{current.error ? <><strong className="muted">Unavailable</strong><small>{current.error} <button type="button" className="text-button" onClick={() => { setState({ key }); setRetry(r => r + 1); }}>Retry</button></small></> : <small>Checking market liquidity…</small>}</section>;
  const s = summarizeWithdrawable(position, current.result);
  const share = s.withdrawableUsd !== null && s.suppliedUsd ? Math.min(1, s.withdrawableUsd / s.suppliedUsd) : null;
  const tone = s.limited ? share !== null && share < 0.5 ? 'negative' : 'warning' : 'normal';
  return <section className={`withdrawable-now ${tone}`} aria-label="Withdrawable now">
    <span className="withdrawable-label" title="The most you could withdraw right now: your supplied balance, capped by the unborrowed cash in the market.">Withdrawable now ⓘ</span>
    <strong>{s.withdrawableUsd === null ? 'Unavailable' : `≈ ${usd(s.withdrawableUsd)}`}{s.partial && s.withdrawableUsd !== null && <span className="partial-tag"> Partial</span>}</strong>
    <small>{share !== null && !s.partial ? s.limited ? `Only ${(share * 100).toFixed(1)}% of your ${usd(s.suppliedUsd!)} supplied can leave the market right now.` : `All of your ${usd(s.suppliedUsd!)} supplied can be withdrawn now.` : s.partial ? 'Some supplied assets could not be checked; their amounts are not counted.' : ''}{s.healthFactorLimit && ' With open debt, the health factor also limits collateral withdrawals; that limit is not included.'}</small>
    <details><summary>Withdrawable by asset</summary><ul>{s.rows.map(r => <li key={r.token}><strong>{r.symbol}</strong>: {r.withdrawable === null ? 'Unavailable' : `${amount(r.withdrawable)} of ${amount(r.supplied)}`}{r.withdrawableUsd !== null && ` (≈ ${usd(r.withdrawableUsd)})`}<small>{r.note}</small></li>)}</ul><p>Checked at block {current.result.blockNumber ?? 'unavailable'}, {new Date(current.result.checkedAt).toLocaleString()}. Liquidity changes block by block, and other suppliers can withdraw first. This is not a transaction quote.</p></details>
  </section>;
}
