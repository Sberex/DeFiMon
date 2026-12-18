import { UniswapFeeApr } from './UniswapFeeApr';
import type { UniswapResult, UniswapToken } from "./uniswap";
import { uniswapTotals } from "./uniswap";
import { AssetName } from "./SafetyScore";
import type { ChainName } from "./types";
import { networkOrder } from "./networks";
const money = (v: number | null) =>
  v === null
    ? "Unavailable"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 2,
      }).format(v);
const amount = (v: number | null) =>
  v === null
    ? "Unavailable"
    : new Intl.NumberFormat("en-US", { maximumSignificantDigits: 9 }).format(v);
function TokenAmounts({
  tokens,
  chain,
  fees = false,
}: {
  tokens: UniswapToken[];
  chain: ChainName;
  fees?: boolean;
}) {
  return (
    <div className="uniswap-token-amounts">
      {tokens.map((t) => (
        <div key={t.address}>
          <span>
            {amount(fees ? t.fees : t.balance)}{" "}
            <AssetName symbol={t.symbol} address={t.address} chain={chain} />
          </span>
          <small>{money(fees ? t.feesUsd : t.valueUsd)}</small>
        </div>
      ))}
    </div>
  );
}
export function UniswapView({ results = [], wallet }: { results?: UniswapResult[]; wallet?: string }) {
  if (!results.length) return null;
  const active = results
      .filter((r) => r.positions.length)
      .sort(
        (a, b) =>
          a.version - b.version ||
          networkOrder.indexOf(a.network) - networkOrder.indexOf(b.network),
      ),
    failed = results.filter((r) => !r.positions.length && r.status !== "ok"),
    other = results.filter((r) => !r.positions.length && r.status === "ok");
  const card = (r: UniswapResult) => (
    <article
      className={`protocol uniswap uniswap-v${r.version}`}
      key={`${r.network}:${r.version}`}
      data-chain={r.chain}
    >
      <div className="protocol-heading">
        <div className="protocol-name">
          <span className="protocol-logo" aria-hidden="true">
            U
          </span>
          <div>
            <h2>
              {r.network === 'plasma' && 'Oku · '}Uniswap v{r.version} · {r.chain}
            </h2>
            <p>
              Liquidity pools ·{" "}
              {r.blockNumber ? `Block ${r.blockNumber}` : "Block unavailable"}
            </p>
          </div>
        </div>
        <span className={`status ${r.status}`}>
          {r.status === "ok"
            ? "Checked"
            : r.status === "partial"
              ? "Partially checked"
              : "Unavailable"}
        </span>
      </div>
      <section className="protocol-interest uniswap-summary" aria-label={`Uniswap v${r.version} ${r.chain} summary`}>
        <div className="protocol-interest-totals">
          <p className="protocol-net-value">
            Net value:{" "}
            {r.status === "error" && !r.positions.length
              ? "Unavailable"
              : money(
                  r.positions.length && !uniswapTotals([r]).hasKnown
                    ? null
                    : uniswapTotals([r]).valueUsd,
                )}
          </p>
        </div>
        <small>Liquidity balances + unclaimed pool fees.{uniswapTotals([r]).partial && ' Coverage is partial; unchecked values are excluded.'}</small>
      </section>
      {r.message && <p className="notice protocol-warning">{r.message}</p>}
      {r.positions.length > 0 ? (
        <div className="table-wrap">
          <table className="uniswap-table">
            <caption className="sr-only">
              Uniswap v{r.version} liquidity positions on {r.chain}
            </caption>
            <thead>
              <tr>
                <th>Position</th>
                <th>Pool</th>
                <th>Balance</th>
                <th>Rewards · unclaimed fees</th>
                <th>Net value (USD)</th>
                <th title="Trading fee income relative to deployed capital over the last 30 days, annualized">Fee APR</th>
              </tr>
            </thead>
            <tbody>
              {r.positions.map((p) => (
                <tr key={p.id}>
                  <td>
                    <a href={p.url} target="_blank" rel="noreferrer">
                      {p.tokenId
                        ? `#${p.tokenId}`
                        : `${p.id.slice(0, 8)}…${p.id.slice(-6)}`}{" "}
                      <svg
                        className="arrow-icon"
                        width="13"
                        height="13"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M4 12 12 4M4 4h8v8"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </a>
                    <small>
                      {p.version === 2
                        ? "LP tokens"
                        : p.inRange
                          ? "In range"
                          : "Out of range"}
                    </small>
                    <details>
                      <summary>Position details</summary>
                      <p>
                        Pool: <code>{p.pool}</code>
                      </p>
                      <p>Swap fee: {(p.feeTier / 10000).toLocaleString()}%</p>
                      {p.tickLower !== undefined && (
                        <p>
                          Tick range: {p.tickLower} – {p.tickUpper}
                        </p>
                      )}
                      {p.hooks &&
                        p.hooks !==
                          "0x0000000000000000000000000000000000000000" && (
                          <p>
                            Hooks: <code>{p.hooks}</code>
                          </p>
                        )}
                      {p.notes.map((note) => (
                        <p key={note}>{note}</p>
                      ))}
                    </details>
                  </td>
                  <td>
                    <strong>
                      {p.tokens.map((t, i) => (
                        <span key={t.address}>
                          {i > 0 ? " / " : ""}
                          <AssetName
                            symbol={t.symbol}
                            address={t.address}
                            chain={r.chain}
                          />
                        </span>
                      ))}
                    </strong>
                  </td>
                  <td>
                    <TokenAmounts tokens={p.tokens} chain={r.chain} />
                  </td>
                  <td>
                    {p.version === 2 ? (
                      <>
                        <span>Included in pool balance</span>
                        <small>V2 fees accrue to LP reserves</small>
                      </>
                    ) : (
                      <TokenAmounts tokens={p.tokens} chain={r.chain} fees />
                    )}
                  </td>
                  <td>
                    <strong>{money(p.netValueUsd)}</strong>
                    <small>Liquidity: {money(p.liquidityUsd)}</small>
                    <small>Unclaimed fees: {money(p.feesUsd)}</small>
                  </td>
                  <td><UniswapFeeApr position={p} result={r} wallet={wallet} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="protocol-empty">
          {r.status === "ok"
            ? "No directly held positions found."
            : "Position discovery could not be completed."}
        </p>
      )}
      <p className="wallet-coverage">{r.coverage}</p>
    </article>
  );
  return (
    <section className="uniswap-section" aria-label="Uniswap positions">
      <div className="section-label">
        <h2>Uniswap</h2>
        <span>v2 · v3 · v4</span>
      </div>
      <p className="pendle-intro">
        Liquidity balances and unclaimed pool fees are included once in wallet
        Net value. Accrued fees are balances, not monthly income or a forecast
        APR. Open a position to manage liquidity on Uniswap or Oku.
      </p>
      {failed.map((r) => (
        <div
          className="notice uniswap-failed-check"
          role="status"
          key={`${r.network}:${r.version}`}
        >
          <strong>
            {r.network === 'plasma' && 'Oku · '}Uniswap v{r.version} · {r.chain}: positions could not be checked
          </strong>
          <p>
            {r.message ??
              "This check is incomplete; positions and their value are unknown."}
          </p>
          <p>These holdings are excluded from Net value. Refresh to retry.</p>
        </div>
      ))}
      {active.map(card)}
      {other.length > 0 && (
        <details className="uniswap-inactive">
          <summary>Other Uniswap checks ({other.length})</summary>
          {other.map(card)}
        </details>
      )}
    </section>
  );
}
