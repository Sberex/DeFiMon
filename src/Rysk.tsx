import { ProtocolLogo } from './ProtocolLogo';
import type { WalletHistoryResponse } from './wallet-history';
import { useState } from 'react';
import { walletFetch } from './sign-in';
import { networkExplorers } from './networks';
import { usd } from './components/institutional/position-rows';
import { AssetName } from './SafetyScore';
import { ryskTotals, type Payment, type RyskPosition, type RyskResult } from './rysk';
import type { PositionAlerts } from './alert-rules';
import config from '../config/config.json' with { type: 'json' };
const date = (time: number) =>
  ['UTC', 'Europe/Kyiv']
    .map(
      (zone) =>
        new Date(time * 1000).toLocaleString('en-GB', {
          timeZone: zone,
          dateStyle: 'medium',
          timeStyle: 'short',
        }) +
        ' ' +
        (zone === 'UTC' ? 'UTC' : 'Kyiv'),
    )
    .join(' · ');
const amount = (n: number) => n.toLocaleString('en-US', { maximumSignificantDigits: 10 });
type Save = (response: WalletHistoryResponse) => void;
function Watch({
  p,
  r,
  saved,
  onSaved,
}: {
  p: RyskPosition;
  r: RyskResult;
  saved?: PositionAlerts;
  onSaved?: Save;
}) {
  const [enabled, setEnabled] = useState(saved?.rules.rysk?.enabled ?? false);
  const [near, setNear] = useState(String(saved?.rules.rysk?.proximityPercent ?? config.rysk.proximityPercent));
  const [late, setLate] = useState(String(saved?.rules.rysk?.overdueHours ?? config.rysk.overdueHours));
  const [message, setMessage] = useState('');
  async function toggle() {
    if (
      !enabled &&
      (!near.trim() ||
        !Number.isFinite(+near) ||
        +near < 0 ||
        +near > 100 ||
        !Number.isInteger(+late) ||
        +late < 1 ||
        +late > 720)
    ) {
      setMessage('Use 0–100% and 1–720 whole hours.');
      return;
    }
    setMessage('Saving…');
    try {
      const response = await walletFetch(p.owner, '/api/wallet-history/' + p.owner + '/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          protocol: 'rysk',
          network: r.network,
          positionId: p.id,
          rules: { rysk: { enabled: !enabled, proximityPercent: +near, overdueHours: +late } },
        }),
      });
      if (!response.ok) throw Error();
      const data = (await response.json()) as WalletHistoryResponse;
      if (!data.persistence?.synced || data.wallet?.address.toLowerCase() !== p.owner.toLowerCase()) throw Error();
      onSaved?.(data);
      setEnabled(!enabled);
      setMessage('Saved');
    } catch {
      setMessage('Could not confirm alert settings. Refresh and retry.');
    }
  }
  return (
    <div>
      <label>
        Strike proximity (%)
        <input
          type="number"
          min="0"
          max="100"
          disabled={enabled}
          value={near}
          onChange={(e) => setNear(e.target.value)}
        />
      </label>
      <label>
        Settlement overdue (h)
        <input
          type="number"
          min="1"
          max="720"
          disabled={enabled}
          value={late}
          onChange={(e) => setLate(e.target.value)}
        />
      </label>
      <button className="text-button" disabled={message === 'Saving…'} onClick={toggle}>
        {enabled ? 'Disable' : 'Enable'} Rysk alerts
      </button>{' '}
      <span role="status">{message}</span>
      <small>
        Scheduled checks for expiry ({config.rysk.expiryHours.join(', ')} hours), strike, settlement and data
        availability. Uses the configured Telegram channel.
      </small>
    </div>
  );
}
export function RyskView({
  results,
  risk = false,
  alerts,
  onSaved,
}: {
  results?: RyskResult[];
  risk?: boolean;
  alerts?: PositionAlerts[];
  onSaved?: Save;
}) {
  if (!results?.length) return null;
  const totals = ryskTotals(results);
  const rows = results
    .flatMap((r) => r.positions.map((p) => ({ r, p })))
    .sort((a, b) => a.p.expiry - b.p.expiry || (b.p.grossUsd ?? 0) - (a.p.grossUsd ?? 0));
  const open = rows.filter(({ p }) => p.state !== 'settled'),
    closed = rows.filter(({ p }) => p.state === 'settled');
  const empty = results.filter((r) => r.status === 'ok' && !r.positions.length);
  const next = open.find(({ p, r }) => p.expiry > r.timestamp && p.state === 'active');
  const premiums = new Map<string, { symbol: string; total: number }>();
  for (const { p } of rows)
    if (p.premium) {
      const key = p.premium.token.address.toLowerCase();
      premiums.set(key, {
        symbol: p.premium.token.symbol,
        total: (premiums.get(key)?.total ?? 0) + p.premium.amount,
      });
    }
  function table(entries: typeof rows) {
    return (
      <div className="table-wrap" style={{ overflowX: 'auto' }}>
        <table style={{ minWidth: 820 }}>
          <caption className="sr-only">Rysk V12 options</caption>
          <thead>
            <tr>
              {[
                'Strategy',
                'Locked collateral',
                'Strike',
                'Spot',
                'Expiry and state',
                'Premium received',
                'Premium APR',
                'Net value',
              ].map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map(({ p, r }) => {
              const explorer = networkExplorers[r.chain];
              const payment = (x: Payment) => (
                <a href={explorer + '/tx/' + x.tx} target="_blank" rel="noreferrer">
                  {amount(x.amount)} {x.token.symbol} ↗
                </a>
              );
              const spot = p.underlying.priceUsd;
              const distance = spot !== null && p.strikeUsd ? spot / p.strikeUsd - 1 : null;
              const standard = p.collateral.address === (p.put ? p.strikeAsset : p.underlying).address;
              return (
                <tr key={p.id}>
                  <td>
                    <strong>
                      {p.underlying.symbol} {p.put ? 'cash-secured put' : 'covered call'}
                    </strong>
                    <small>Options seller · {p.put ? 'Put' : 'Call'} · European</small>
                    <small>
                      {r.chain} · Vault {p.vault}
                    </small>
                    <details>
                      <summary>Position details</summary>
                      <p style={{ overflowWrap: 'anywhere' }}>
                        Owner {p.owner} · <a href={explorer + '/address/' + p.series}>Series {p.series} ↗</a>
                      </p>
                      <p>
                        {amount(p.quantity)} outstanding · {p.quantityRaw} raw (8 decimals) · {p.lockedRaw} raw
                        collateral ({p.collateral.decimals} decimals)
                      </p>
                      {p.opened && <p>Opened {date(p.opened)}</p>}
                      {p.premiumYield !== undefined && (
                        <p>
                          Chainlink at entry · Ethereum block {p.entryBlock} · Capital {usd(p.capitalUsd ?? null)}{' '}
                          · Premium {usd(p.premiumUsd ?? null)} · Yield {(100 * p.premiumYield).toFixed(2)}% ·
                          Simple annualization over the original term
                        </p>
                      )}
                      <p>
                        Wallet USD prices at check · Block {r.block} · {date(r.timestamp)}
                      </p>
                      <p>
                        Intrinsic estimate {usd(p.intrinsicUsd)} · Option liability {usd(p.liabilityUsd)} · Final
                        underlying oracle {usd(p.finalUsd)}
                      </p>
                      {(p.state === 'active' || p.state === 'pending') && standard && (
                        <p>
                          Full exercise would exchange {amount(p.locked)} {p.collateral.symbol} for{' '}
                          {amount(p.put ? p.quantity : p.quantity * p.strike)}{' '}
                          {p.put ? p.underlying.symbol : p.strikeAsset.symbol}. Without exercise, collateral
                          returns. Actual proceeds may vary.
                        </p>
                      )}
                      {p.state === 'settled' && !p.settlementTx && (
                        <p>The payout transaction could not be verified this time. Check the wallet again later.</p>
                      )}
                      {p.settlementTx && (
                        <p>
                          <a href={explorer + '/tx/' + p.settlementTx}>Settlement ↗</a>
                          {p.proceeds.map((x) => (
                            <span key={x.token.address}> {payment(x)}</span>
                          ))}
                        </p>
                      )}
                      {!risk &&
                        (p.state !== 'settled' ||
                          alerts?.some((a) => a.positionId === p.id && a.rules.rysk?.enabled)) && (
                          <Watch
                            key={alerts?.find((a) => a.positionId === p.id)?.updatedAt}
                            onSaved={onSaved}
                            p={p}
                            r={r}
                            saved={alerts?.find((a) => a.positionId === p.id)}
                          />
                        )}
                    </details>
                  </td>
                  <td>
                    {p.state === 'unknown' ? 'Unverified' : amount(p.locked)}{' '}
                    <AssetName symbol={p.collateral.symbol} chain={r.chain} address={p.collateral.address} />
                    <small>{usd(p.grossUsd)}</small>
                  </td>
                  <td>
                    {amount(p.strike)} {p.strikeAsset.symbol} per {p.underlying.symbol}
                    <small>
                      {amount(p.quantity * p.strike)} {p.strikeAsset.symbol} notional
                    </small>
                  </td>
                  <td>
                    {usd(spot)}
                    {distance !== null && p.state === 'active' && (
                      <small>
                        {Math.abs(distance * 100).toFixed(2)}% {distance >= 0 ? 'above' : 'below'} strike
                      </small>
                    )}
                  </td>
                  <td>
                    {p.state === 'pending'
                      ? 'Awaiting settlement'
                      : p.state === 'unknown'
                        ? 'Unresolved'
                        : p.state === 'partial'
                          ? 'Partially settled'
                          : p.state === 'active'
                            ? 'Active'
                            : 'Settled'}
                    <small>{date(p.expiry)}</small>
                    {p.state === 'active' && (
                      <small>{Math.ceil((p.expiry - r.timestamp) / 3600)} h left at check</small>
                    )}
                  </td>
                  <td>{p.premium ? payment(p.premium) : 'Unavailable'}</td>
                  <td>{p.premiumApr === undefined ? 'Unavailable' : (100 * p.premiumApr).toFixed(2) + '%'}</td>
                  <td>
                    {usd(p.netUsd)}
                    {p.netUsd !== null && p.state !== 'settled' && p.exercised != null && (
                      <small>
                        {p.exercised
                          ? `${p.put ? 'Below' : 'Above'} strike: valued as ${amount(p.put ? p.quantity : p.quantity * p.strike)} ${p.put ? p.underlying.symbol : p.strikeAsset.symbol}`
                          : `${p.put ? 'At or above' : 'At or below'} strike: valued as ${amount(p.locked)} ${p.collateral.symbol} returned`}
                      </small>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <section aria-label="Rysk Finance" className="protocol">
      <div className="protocol-heading">
        <div className="protocol-name">
          <ProtocolLogo id="rysk" name="Rysk" />
          <div>
            <h3>
              <a href="https://app.rysk.finance/" target="_blank" rel="noreferrer">
                Rysk Finance ↗
              </a>
            </h3>
            <small>
              {risk ? 'Options risk' : 'Options / volatility yield'} · Direct V12 only · Managed vaults excluded
            </small>
          </div>
        </div>
      </div>
      {!!open.length && (
        <div className="protocol-interest">
          <div className="protocol-interest-totals">
            <strong>{open.length} open or unresolved</strong>
            <span>Gross collateral {usd(totals.gross)}</span>
            <span>Intrinsic liability {usd(totals.liability)}</span>
            <span>Net value {usd(totals.missing ? null : totals.valueUsd)}</span>
            <span>
              Verified premiums received ·{' '}
              {[...premiums.values()].map((x) => amount(x.total) + ' ' + x.symbol).join(' + ') || 'Unavailable'}
            </span>
            <span>Missing valuations {totals.missing}</span>
            {next && <span>Next expiry {date(next.p.expiry)}</span>}
          </div>
          <p>
            {risk
              ? 'Collateral stays locked until settlement. Strike crossings indicate possible assignment. Consider downside, changes in option value, depegs, oracle delays and contract risk. No lending health factor or liquidation price applies.'
              : 'Net value is the intrinsic outcome at the current price: a put at or above its strike is worth the locked collateral, below it the underlying it would buy (calls mirror this). Time value is not included. Upfront premiums and settled proceeds are wallet cash flows, excluded from monthly income and never added again to net value. Premium APR = Premium ÷ Collateral × seconds in a year ÷ (Expiry − Deal time).'}
          </p>
        </div>
      )}
      {results
        .filter((r) => r.warnings.length > 0)
        .map((r) => (
          <p className="notice protocol-warning" key={r.network}>
            {r.chain} · {r.warnings.join(' ')}{' '}
            {r.unknownVaults.length ? 'Unverified vaults ' + r.unknownVaults.join(', ') : ''}
          </p>
        ))}
      {!!open.length && table(open)}
      {!!closed.length && (
        <details className="wallet-coverage">
          <summary>Settled positions ({closed.length})</summary>
          {table(closed)}
        </details>
      )}
      {!!empty.length && (
        <details className="wallet-coverage">
          <summary>Checked networks without V12 positions ({empty.length})</summary>
          {empty.map((r) => (
            <p key={r.network}>
              {r.chain} · Block {r.block}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
