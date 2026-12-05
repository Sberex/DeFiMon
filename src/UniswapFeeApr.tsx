import { useEffect, useState } from 'react';
import type { UniswapPosition, UniswapResult } from './uniswap';
import type { FeeAprResponse } from './uniswap-fee-apr';
import { FEE_APR_METHODOLOGY } from './uniswap-fee-apr';
import { apiUrl } from './api';
const money = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(n);
export function UniswapFeeApr({ position, result, wallet }: { position: UniswapPosition; result: UniswapResult; wallet?: string }) {
  const [state, setState] = useState<FeeAprResponse | null>(null), [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    setState(null); setError('');
    if (position.feeApr30d || !wallet || !result.blockNumber) return;
    let cancelled = false, timer: ReturnType<typeof setTimeout> | undefined; const abort = new AbortController();
    const query = new URLSearchParams({ network: result.network, version: String(position.version), pool: position.pool, id: position.id, wallet, block: result.blockNumber });
    if (retry) query.set('retry', '1');
    const poll = async () => {
      try {
        const response = await fetch(apiUrl(`/api/uniswap/fee-apr?${query}`), { signal: abort.signal });
        if (!response.ok) throw Error();
        const value = await response.json() as FeeAprResponse;
        query.delete('retry');
        if (!['queued', 'running', 'complete'].includes(value.status) || (value.status === 'complete' && !value.quote)) throw Error();
        if (cancelled) return; setState(value);
        if (value.status !== 'complete') timer = setTimeout(poll, 5000);
      } catch { if (!cancelled) setError('The historical Fee APR service is temporarily unavailable. Retry to check again.'); }
    };
    void poll(); return () => { cancelled = true; abort.abort(); clearTimeout(timer); };
  }, [position.id, position.pool, position.version, position.feeApr30d, result.network, result.blockNumber, wallet, retry]);
  const quote = position.feeApr30d ?? state?.quote;
  const pending = wallet && !quote && !error;
  return <div className="uniswap-fee-apr">
    {quote?.apr != null && Number.isFinite(quote.apr)
      ? <strong>{quote.estimated ? '≈ ' : ''}{(quote.apr * 100).toFixed(2)}%</strong>
      : <span className="muted">{pending ? 'Calculating…' : 'Unavailable'}</span>}
    <small>{quote?.observedDays != null && quote.observedDays < 29.99 ? `${quote.observedDays.toFixed(1)} days observed` : 'Last 30 days'}</small>
    {state?.status && state.status !== 'complete' && <small role="status">{state.progress}</small>}
    <details className="rate-details"><summary>Fee APR details</summary>
      <p>{error || quote?.note || (pending ? 'Reconstructing historical trading fees and time-weighted deployed capital. Wallet balances and Net value are already available.' : 'The historical trading-fee income and deployed-capital observations required for a 30-day Fee APR have not been verified.')}</p>
      {quote?.feesUsd != null && <p>Trading fees earned: {money(quote.feesUsd)}.</p>}
      {quote?.averageCapitalUsd != null && <p>Time-weighted deployed capital: {money(quote.averageCapitalUsd)}.</p>}
      {quote?.startTimestamp != null && quote.endTimestamp != null && <p>Window: {new Date(quote.startTimestamp * 1000).toLocaleString()} – {new Date(quote.endTimestamp * 1000).toLocaleString()}.{quote.samples != null && ` ${quote.samples} capital observations.`}</p>}
      {quote?.endBlock && <p>As of block {quote.endBlock}. APR = trading fees × 365 × 86400 ÷ deployed-capital USD-seconds.</p>}
      <a href={FEE_APR_METHODOLOGY} target="_blank" rel="noreferrer">Fee APR methodology ↗</a>
      {(error || quote?.apr === null) && wallet && <p><button type="button" onClick={() => setRetry(n => n + 1)}>Retry Fee APR</button></p>}
    </details>
  </div>;
}
