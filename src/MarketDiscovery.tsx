import { activePendlePtAssets, isPendlePtStrategyAsset, type PendlePtStrategyAsset } from './pendle-strategy-assets';
import { MorphoVaultLink } from './MorphoVaultLink';
import { BorrowerLoadButton, BorrowerResults, borrowerKey, useStrategyBorrowers, type BorrowerPositionRenderer } from './StrategyBorrowers';
import { AssetName } from './SafetyScore';
import {
  strategySupplyChoices,
  strategyBorrowChoices,
  groupedStrategyMarkets,
  STRATEGY_HEALTH_FACTOR,
} from './leveraged-strategies';
import { btcPegged, ethPegged, type PeggedMarketsFamily, type PeggedMarketsQuery } from './pegged-markets';
import React, { useEffect, useId, useRef, useState } from 'react';
import { apiUrl } from './api';
import {
  discoveryTokenChoices,
  groupedDiscoveryMarkets,
  loanUnknown,
  withLoan,
  type DiscoveryAsset,
  type DiscoveryMarket,
  type DiscoveryResult,
} from './market-discovery';
import { LoanRateHow, RateAfterLoan } from './LoanRate';
import { networkNames, networkExplorers } from './networks';
import type { NetworkId } from './types';
const queryLabel = (value: string | string[] | null, pegged?: PeggedMarketsFamily) =>
  Array.isArray(value)
    ? value.length ? value.join(', ') : pegged ? `Any ${pegged.family} or Savings ${pegged.family} asset` : 'Any asset'
    : (value ?? 'Any asset');
const percent = (value: number | null | undefined) =>
  value == null ? 'Unavailable' : `${(value * 100).toFixed(2)}%`;
const quantity = (value: number) =>
  new Intl.NumberFormat('en-US', { maximumSignificantDigits: 7 }).format(value);
const money = (value: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(value);
/** A size in dollars as people type it: 250000, 250,000 or $250,000. Null when the field is empty or can't be read. */
export function loanSize(text: string): number | null {
  const plain = text.replace(/[\s,$]/g, '');
  return /^\d+(\.\d*)?$/.test(plain) && Number(plain) > 0 && Number(plain) <= 1e12 ? Number(plain) : null;
}
/** Several assets per field: chosen assets show as removable chips; an empty field means Any asset. */
function AssetPicker({
  label,
  choices = discoveryTokenChoices,
  selected,
  onSelect,
  anyHelp,
}: {
  choices?: { id: string; category: string; label?: string; symbol?: string; expiry?: string }[];
  label: string;
  selected: string[];
  onSelect: (ids: string[]) => void;
  anyHelp: string;
}) {
  const id = useId(),
    [text, setText] = useState(''),
    [open, setOpen] = useState(false),
    [active, setActive] = useState(0);
  const choicesFor = (text: string) =>
    choices.filter((t) =>
      !selected.includes(t.id) && (!t.expiry || Date.parse(t.expiry)>Date.now()) && [t.label ?? t.id,t.symbol ?? '',t.id].some(s=>s.toLowerCase().startsWith(text.trim().toLowerCase())),
    );
  const matches = choicesFor(text.toLowerCase() === 'any asset' ? '' : text),
    visible = matches.slice(0, 50);
  const options = [
    { id: null as string | null, category: 'All assets', label:'Any asset' },
    ...visible,
  ];
  const exact = (next: string) =>
    choices.find(
      (t) => (!t.expiry || Date.parse(t.expiry)>Date.now()) && [t.id,t.label].some(s=>s?.toLowerCase()===next.trim().toLowerCase()),
    )?.id;
  function choose(id: string | null) {
    setText('');
    onSelect(id === null ? [] : selected.includes(id) ? selected : [...selected, id]);
    setOpen(false);
    setActive(0);
  }
  return (
    <div className="discovery-asset-picker">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={
          open
            ? `${id}-option-${Math.min(active, options.length - 1)}`
            : undefined
        }
        value={text}
        autoComplete="off"
        placeholder={selected.length ? 'Add another asset' : 'Any asset'}
        onFocus={(e) => {
          e.currentTarget.select();
          setOpen(true);
          setActive(0);
        }}
        onBlur={() => {
          setOpen(false);
          const typed = exact(text);
          if (typed && !selected.includes(typed)) onSelect([...selected, typed]);
          setText('');
        }}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          setOpen(true);
          setActive(choicesFor(next).length ? 1 : 0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Backspace' && !text && selected.length) {
            onSelect(selected.slice(0, -1));
            return;
          }
          if (e.key === 'Escape') {
            setOpen(false);
            return;
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            setActive((i) =>
              Math.max(
                0,
                Math.min(
                  options.length - 1,
                  i + (e.key === 'ArrowDown' ? 1 : -1),
                ),
              ),
            );
          }
          if (e.key === 'Enter' && open) {
            e.preventDefault();
            choose(options[Math.min(active, options.length - 1)].id);
          }
        }}
      />
      {open && (
        <div className="discovery-suggestions">
          <ul
            id={`${id}-options`}
            role="listbox"
            aria-label={`${label} suggestions`}
          >
            {options.map((option, i) => (
              <li
                id={`${id}-option-${i}`}
                key={option.id ?? 'any'}
                role="option"
                aria-selected={active === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(option.id)}
              >
                <strong>{option.label ?? option.id ?? 'Any asset'}</strong>
                <small>{option.category}</small>
              </li>
            ))}
          </ul>
          {matches.length > 50 && (
            <p>Type more letters to narrow {matches.length} matching assets.</p>
          )}
          {!visible.length && (
            <p>No configured token starts with these letters.</p>
          )}
        </div>
      )}
      {selected.length > 0 && (
        <ul className="discovery-picked" aria-label={`${label} chosen assets`}>
          {selected.map((asset) => (
            <li key={asset}>
              {choices.find((t) => t.id === asset)?.label ?? asset}
              <button
                type="button"
                aria-label={`Remove ${asset}`}
                onClick={() => onSelect(selected.filter((a) => a !== asset))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {!selected.length && (
        <small className="discovery-picker-help discovery-picker-note">{anyHelp}</small>
      )}
    </div>
  );
}
function AssetCell({
  asset,
  network,
  required = [],
}: {
  asset: DiscoveryAsset | null;
  network: NetworkId;
  required?: DiscoveryAsset[];
}) {
  if (!asset) return <span className="muted">No borrowing</span>;
  return (
    <>
      <strong><AssetName symbol={asset.name} address={asset.address} chain={networkNames[network]} category={asset.category} /></strong>
      <small>{asset.category}</small>
      <a
        className="discovery-contract"
        href={`${networkExplorers[networkNames[network]]}/token/${asset.address}`}
        target="_blank"
        rel="noreferrer"
      >
        <code>{asset.address}</code> ↗
      </a>
      {required
        .filter((a) => a.address !== asset.address)
        .map((a) => (
          <div className="discovery-required-asset" key={a.address}>
            <small>Also required in this pool</small>
            <AssetCell asset={a} network={network} />
          </div>
        ))}
    </>
  );
}
function DiscoverySearch({ strategy = false, pegged, renderPosition }: { strategy?: boolean; pegged?: PeggedMarketsFamily; renderPosition?: BorrowerPositionRenderer }) {
  const borrowers = useStrategyBorrowers();
  const peggedHelp = pegged && `Any asset includes every ${pegged.family} and Savings ${pegged.family} asset. Add one or more assets to narrow the search.`;
  const anyHelp = peggedHelp
    ? { supply: peggedHelp, borrow: peggedHelp }
    : strategy
      ? { supply: 'Any asset includes every eligible Stablecoin, Savings stablecoin and active Pendle PT. Add one or more assets to narrow the search.', borrow: 'Any asset includes every Stablecoin. Add one or more assets to narrow the search.' }
      : { supply: 'Any asset includes every configured token. Add one or more assets to narrow the search.', borrow: 'Any asset includes every configured token and deposit-only markets. Add one or more assets to narrow the search.' };
  const title = pegged ? pegged.title : strategy ? 'Leveraged borrowing strategy search' : 'Market discovery';
  const [loanText, setLoanText] = useState(''),
    loan = loanSize(loanText),
    loanId = useId();
  const [supply, setSupply] = useState<string[]>([]),
    [borrow, setBorrow] = useState<string[]>([]),
    [result, setResult] = useState<(Omit<DiscoveryResult, 'query'> & { query: DiscoveryResult['query'] | PeggedMarketsQuery }) | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>(
    {},
  );
  const [pendleAssets,setPendleAssets]=useState<PendlePtStrategyAsset[]>([]),[pendleChoicesError,setPendleChoicesError]=useState('');
  useEffect(()=>{
    if(!strategy)return;
    const controller=new AbortController();
    void fetch(apiUrl('/api/leveraged-strategies/assets'),{signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error();const body=await response.json();
      if(!Array.isArray(body.assets)||body.assets.length>20000||!body.assets.every(isPendlePtStrategyAsset))throw Error();
      setPendleAssets(body.assets);setPendleChoicesError('');
    }).catch(()=>{if(!controller.signal.aborted)setPendleChoicesError('Pendle PT choices could not be loaded. Refresh to retry.');});
    return()=>controller.abort();
  },[strategy]);
  const supplyChoices = pegged ? pegged.choices : strategy ? [...strategySupplyChoices,...activePendlePtAssets(pendleAssets)] : discoveryTokenChoices,
    borrowChoices = pegged ? pegged.choices : strategy ? strategyBorrowChoices : discoveryTokenChoices;
  const labelsOf = (ids: string | string[] | null, choices: { id: string; label?: string }[]) =>
    Array.isArray(ids) ? ids.map((id) => choices.find((c) => c.id === id)?.label ?? id) : ids;
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function search(e: React.FormEvent) {
    e.preventDefault();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setResult(null);
    setVisibleCounts({});
    borrowers.reset();
    try {
      const response = await fetch(
        apiUrl(
          pegged ? pegged.endpoint : strategy ? '/api/leveraged-strategies' : '/api/market-discovery',
        ),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ supply, borrow }),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw Error(
          typeof body.error === 'string'
            ? body.error
            : 'Market discovery could not complete. Please retry.',
        );
      }
      const data = await response.json();
      if (
        !Array.isArray(data.markets) ||
        !Array.isArray(data.coverage) ||
        !data.query
      )
        throw Error(
          'Market discovery returned an invalid response. Please retry.',
        );
      if (!controller.signal.aborted) setResult(data);
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : 'Market discovery could not complete. Please retry.',
        );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const found = withLoan(result?.markets ?? [], loan),
    allGroups = strategy
    ? groupedStrategyMarkets(found,pendleAssets)
    : groupedDiscoveryMarkets(found);
  const count = allGroups.reduce((n, group) => n + group.markets.length, 0);
  const belowCent = (market: DiscoveryMarket) =>
    strategy &&
    typeof market.liquidityUsd === 'number' &&
    Number.isFinite(market.liquidityUsd) &&
    market.liquidityUsd >= 0 &&
    market.liquidityUsd < 0.01;
  const short = (market: DiscoveryMarket) => market.loan?.enough === false;
  const only = (keep: (market: DiscoveryMarket) => boolean) =>
    allGroups
      .map((g) => ({ ...g, markets: g.markets.filter(keep) }))
      .filter((g) => g.markets.length);
  const size = (list: typeof allGroups) =>
    list.reduce((n, g) => n + g.markets.length, 0);
  const groups = only((m) => !belowCent(m) && !short(m));
  const shortGroups = only(short),
    shortCount = size(shortGroups);
  const smallGroups = only((m) => belowCent(m) && !short(m)),
    smallCount = size(smallGroups);
  const renderGroups = (
    rows: ReturnType<typeof groupedDiscoveryMarkets>,
    prefix = '',
  ) =>
    rows.map(({ network, markets }) => (
      <section
        key={network}
        aria-label={`Discovered markets on ${networkNames[network]}`}
        className="discovery-chain"
      >
        <h3>
          {networkNames[network]} <small>({markets.length})</small>
        </h3>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">
              Discovered markets on {networkNames[network]}, highest{' '}
              {strategy ? 'modelled APR' : 'available liquidity'} first
            </caption>
            <thead>
              <tr>
                <th>Market</th>
                <th>Supply asset</th>
                <th>Supply APR</th>
                <th>Borrow asset</th>
                <th>
                  {loan !== null && prefix !== 'short:'
                    ? 'Borrow APR with your loan'
                    : 'Borrow APR'}
                </th>
                <th aria-sort={strategy ? undefined : 'descending'}>
                  Available liquidity{!strategy && ' ↓'}
                </th>
                <th>LLTV</th>
                {strategy && <th aria-sort="descending">APR ↓</th>}
              </tr>
            </thead>
            <tbody>
              {markets
                .slice(0, visibleCounts[prefix + network] ?? 50)
                .map((market, index) => (
                  <React.Fragment key={`${market.protocol}:${market.market}:${market.route ?? ''}:${index}`}><tr>
                    <td>
                      <a href={market.url} target="_blank" rel="noreferrer">
                        {market.protocol} · <AssetName symbol={market.supplyAsset.name} address={market.supplyAsset.address} chain={networkNames[network]} category={market.supplyAsset.category} />
                        {market.borrowAsset
                          ? <> / <AssetName symbol={market.borrowAsset.name} address={market.borrowAsset.address} chain={networkNames[network]} category={market.borrowAsset.category} /></>
                          : ' deposit'}{' '}
                        · {market.market.slice(0, 10)}…
                        {!strategy &&
                          market.borrowingMode &&
                          (market.borrowingMode.id
                            ? ` · eMode ${market.borrowingMode.id}`
                            : ' · Standard')}{' '}
                        ↗
                      </a>
                      {market.protocol === 'Morpho' && market.borrowApr === null && <MorphoVaultLink network={network} vault={market.market}/>}
                      {strategy && <BorrowerLoadButton market={market} state={borrowers.states[borrowerKey(market)]} load={() => void borrowers.load(market)} />}
                      <details>
                        <summary>Market details</summary>
                        <p>{market.label}</p>
                        <code className="discovery-contract">
                          {market.market}
                        </code>
                        {market.collateralVault && (
                          <a
                            href={market.collateralVault.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Collateral vault: {market.collateralVault.label} ↗
                          </a>
                        )}
                        <p>{market.note}</p>
                        {market.borrowAsset && (
                          <LoanRateHow
                            protocol={market.protocol}
                            model={market.loanRate}
                          />
                        )}
                        <p>Snapshot block: {market.block}</p>
                      </details>
                    </td>
                    <td>
                      <AssetCell
                        asset={market.supplyAsset}
                        network={network}
                        required={market.requiredSupplyAssets}
                      />
                    </td>
                    <td>
                      <strong>{percent(market.totalSupplyApr)}</strong>
                      {market.supplyRateNote && (
                        <details>
                          <summary>Supply rate details</summary>
                          <p>{market.supplyRateNote}</p>
                        </details>
                      )}
                      {(market.supplyAsset.intrinsicApr !== 0 || !!market.merklSupplyApr) && (
                        <small>
                          Protocol: {percent(market.supplyApr)}
                          <br />
                          {market.supplyAsset.pendlePt ? 'Pendle PT growth' : 'Intrinsic'}: {percent(market.supplyAsset.intrinsicApr)}{market.supplyAsset.intrinsicRate?.impliedApy !== undefined && ` (Implied APY ${percent(market.supplyAsset.intrinsicRate.impliedApy)})`}
                        </small>
                      )}
                      {!!market.merklSupplyApr && (
                        <small>
                          Merkl supply incentive: +
                          {percent(market.merklSupplyApr)}
                        </small>
                      )}
                      {market.merklPrograms
                        ?.filter((p) => p.side === 'supply')
                        .map((p) => (
                          <details key={p.id}>
                            <summary>Merkl reward details</summary>
                            <a href={p.url} target="_blank" rel="noreferrer">
                              {p.name} ↗
                            </a>
                            <p>{p.note}</p>
                            <p>
                              Ends:{' '}
                              {new Date(p.endAt).toLocaleString(undefined, {
                                timeZone: 'UTC',
                              })}{' '}
                              GMT
                            </p>
                          </details>
                        ))}
                    </td>
                    <td>
                      <AssetCell
                        asset={market.borrowAsset}
                        network={network}
                        required={market.requiredBorrowAssets}
                      />
                    </td>
                    <td>
                      {!market.borrowAsset ? (
                        '—'
                      ) : market.loan?.cost ? (
                        <RateAfterLoan cost={market.loan.cost} />
                      ) : (
                        <>
                          {percent(market.borrowApr)}
                          {market.loan && market.loan.enough === null && (
                            <small>
                              Before a loan: what can be borrowed here is not
                              known in dollars
                            </small>
                          )}
                        </>
                      )}
                      {market.protocolBorrowApr != null && (
                        <small>
                          Protocol APR: {percent(market.protocolBorrowApr)}
                          <br />
                          Merkl incentive: −
                          {percent(market.merklBorrowApr ?? 0)}
                        </small>
                      )}
                      {market.merklPrograms
                        ?.filter((p) => p.side === 'borrow')
                        .map((p) => (
                          <details key={p.id}>
                            <summary>Merkl reward details</summary>
                            <a href={p.url} target="_blank" rel="noreferrer">
                              {p.name} ↗
                            </a>
                            <p>{p.note}</p>
                            <p>
                              Ends:{' '}
                              {new Date(p.endAt).toLocaleString(undefined, {
                                timeZone: 'UTC',
                              })}{' '}
                              GMT
                            </p>
                            {market.protocolBorrowApy !== undefined && (
                              <p>
                                Protocol APY{market.loan?.cost && ' before your loan'}:{' '}
                                {percent(market.protocolBorrowApy)}
                              </p>
                            )}
                          </details>
                        ))}
                      {market.borrowApy != null && (
                        <small>
                          Borrow APY{market.loan?.cost && ' before your loan'}:{' '}
                          {percent(market.borrowApy)}
                        </small>
                      )}
                    </td>
                    <td>
                      {market.liquidity ? (
                        <>
                          <strong>
                            {quantity(market.liquidity.amount)}{' '}
                            {market.liquidity.symbol}
                          </strong>
                          {market.liquidityUsd !== null && (
                            <small>{money(market.liquidityUsd)}</small>
                          )}
                          <details>
                            <summary>Liquidity details</summary>
                            <p>{market.liquidity.note}</p>
                          </details>
                        </>
                      ) : (
                        <span className="muted">Unavailable</span>
                      )}
                    </td>
                    <td>
                      {market.lltv === null ? '—' : percent(market.lltv)}
                      {!strategy && market.borrowingMode && (
                        <small>
                          {market.borrowingMode.id
                            ? `eMode ${market.borrowingMode.id} · ${market.borrowingMode.label}`
                            : 'Standard collateral'}
                          <br />
                          Max LTV: {percent(market.borrowingMode.ltv)}
                        </small>
                      )}
                      {strategy && market.modelledMode && (
                        <small>
                          {market.modelledMode.id
                            ? `eMode ${market.modelledMode.id} · ${market.modelledMode.label}`
                            : 'Standard collateral'}
                          <br />
                          {market.modelledEntryLtv !== undefined && (
                            <>Max LTV: {percent(market.modelledEntryLtv)}</>
                          )}
                        </small>
                      )}
                    </td>
                    {strategy && (
                      <td>
                        <strong>{percent(market.modelledApr)}</strong>
                        {loanUnknown(market) && <small>Before your loan</small>}
                        <small>
                          Health factor:{' '}
                          {(market.modelledHealthFactor ?? STRATEGY_HEALTH_FACTOR).toFixed(4)}
                        </small>
                        {market.modelledLtvLimited && (
                          <small>Limited by maximum entry LTV</small>
                        )}
                        <small>
                          Debt / collateral: {percent(market.modelledDebtRatio)}
                        </small>
                      </td>
                    )}
                  </tr>{strategy && borrowers.states[borrowerKey(market)]?.page && <tr className="strategy-borrower-row"><td colSpan={8}><BorrowerResults market={market} state={borrowers.states[borrowerKey(market)]} renderPosition={renderPosition} /></td></tr>}</React.Fragment>
                ))}
            </tbody>
          </table>
        </div>
        {markets.length > (visibleCounts[prefix + network] ?? 50) && (
          <button
            type="button"
            className="secondary discovery-show-more"
            onClick={() =>
              setVisibleCounts((old) => ({
                ...old,
                [prefix + network]: (old[prefix + network] ?? 50) + 50,
              }))
            }
          >
            Show more markets (
            {Math.min(visibleCounts[prefix + network] ?? 50, markets.length)} of{' '}
            {markets.length} shown)
          </button>
        )}
      </section>
    ));
  return (
    <section
      className="market-discovery"
      aria-label={title}
    >
      <div className="section-label">
        <h2>{title}</h2>
        <span>Ethereum · Plasma · Arbitrum · Base · Binance Smart Chain · Arc · Monad · Avalanche · HyperEVM · Robinhood Chain · Polygon · Optimism</span>
      </div>
      <p className="recommendations-intro">
        {pegged ? (
          <>
            Find lending markets where both the supplied and the borrowed asset are pegged to{' '}
            {pegged.family}. Both fields accept only assets tagged {pegged.family}{' '}
            {pegged.family === 'BTC'
              ? '(wrapped, bridged or staked BTC that redeems 1:1) or Savings BTC (yield-bearing BTC vault shares)'
              : '(wrapped, bridged or rebasing ETH that redeems 1:1) or Savings ETH (liquid staking, restaking and yield-bearing ETH tokens whose value rises against ETH)'}{' '}
            in the token configuration. Add one or more assets to each field: a market is shown when it
            supplies one of the chosen supply assets and borrows one of the chosen borrow assets. Any
            asset includes every {pegged.family} and Savings {pegged.family} asset on that side. Assets
            are matched by contract on each network; the peg tag never sets a price, so values still
            come from verified oracles.
          </>
        ) : strategy ? (
          <>
            Find Stablecoin, Savings stablecoin or active Pendle PT collateral with verified total
            supply APR above effective Stablecoin borrow APR. Add one or more assets to each field,
            or leave Any asset to include every eligible asset on that side. Target health factor: {STRATEGY_HEALTH_FACTOR} or higher.
            Verified eligible Aave eMode is selected when it improves APR. Debt
            / collateral = min(LLTV / {STRATEGY_HEALTH_FACTOR}, maximum entry LTV); APR = (Supply
            APR − Borrow APR × debt ratio) / (1 − debt ratio). Supply APR
            includes protocol interest, intrinsic yield (for a Pendle PT its live Implied APY as a simple yearly rate), and verified Merkl
            incentives. Assumes constant prices and rates, excluding unverified
            rewards and fees. This is a model, not an execution quote.
          </>
        ) : (
          <>
            Find lending markets by supplied collateral and borrowed asset,
            without checking a wallet. Add one or more assets to each field: a
            market is shown when it supplies one of the chosen supply assets and
            borrows one of the chosen borrow assets. Leave a field on Any asset
            to leave that side unrestricted. When Borrow asset is Any asset,
            deposit-only markets are included too. Verified Aave standard and eligible eMode
            configurations appear as separate rows. Enable the indicated eMode
            to use its limits; variants share the same pool liquidity.
          </>
        )}
      </p>
      {strategy && pendleChoicesError && <p className="notice">{pendleChoicesError}</p>}
      <form className="market-discovery-search" onSubmit={search}>
        <AssetPicker
          label="Supply asset"
          selected={supply}
          onSelect={setSupply}
          anyHelp={anyHelp.supply}
          choices={supplyChoices}
        />
        <AssetPicker
          label="Borrow asset"
          selected={borrow}
          onSelect={setBorrow}
          anyHelp={anyHelp.borrow}
          choices={borrowChoices}
        />
        <div className="discovery-asset-picker discovery-loan">
          <label htmlFor={loanId}>Loan size in USD</label>
          <input
            id={loanId}
            inputMode="decimal"
            autoComplete="off"
            maxLength={20}
            placeholder="Optional"
            value={loanText}
            aria-invalid={!!loanText.trim() && loan === null}
            aria-describedby={`${loanId}-help`}
            onChange={(e) => setLoanText(e.target.value)}
          />
          <small
            id={`${loanId}-help`}
            className="discovery-picker-help discovery-picker-note"
          >
            {loanText.trim() && loan === null
              ? 'Enter an amount above zero, such as 250,000.'
              : 'A loan raises the rate of its market. Enter its size to see the rate with your loan in it.'}
          </small>
        </div>
        <button
          type="submit"
          disabled={busy}
        >
          {busy ? 'Searching…' : 'Search'}
        </button>
      </form>
      {busy && (
        <p role="status">
          Checking supported market sources across all supported chains… Broad
          searches can take a few minutes. Markets with unavailable rates or
          prices are labeled or omitted with coverage details.
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {result && (
        <>
          <div className="discovery-results-summary">
            <h3>{count} markets found</h3>
            <p>
              Supply: {queryLabel(labelsOf(result.query.supply, supplyChoices), pegged)} · Borrow:{' '}
              {queryLabel(labelsOf(result.query.borrow, borrowChoices), pegged)}
            </p>
            <p>
              Snapshot: {new Date(result.checkedAt).toLocaleString()} · Sorted{' '}
              {strategy
                ? `by modelled APR at health factor ${STRATEGY_HEALTH_FACTOR}, highest first.`
                : 'by available liquidity in USD, highest first. Unpriced liquidity is placed last; same-token amounts remain comparable.'}
            </p>
            <p>
              {loan === null
                ? 'Borrow rates are from before a loan. Enter a loan size to see them with your loan.'
                : `Borrow rates include a loan of ${money(loan)}, worked out with each lender’s own rate model. Rewards are taken as they are now.`}
            </p>
          </div>
          {result.messages?.map((message) => (
            <p className="notice" key={message}>
              {message}
            </p>
          ))}
          {result.coverage.some(
            (c) => c.status === 'partial' || c.status === 'error',
          ) && (
            <p className="notice">
              Some sources could not be fully checked. These results cover the
              markets verified below; additional markets may exist.
            </p>
          )}
          {!count && (
            <p className="recommendations-empty">
              No matching markets were verified. Check source coverage below
              before assuming no market exists.
            </p>
          )}
          {renderGroups(groups)}
          {shortCount > 0 && (
            <details className="strategy-small-liquidity">
              <summary>
                Not enough to borrow for your loan ({shortCount})
              </summary>
              <p>
                Less than {money(loan!)} can be borrowed in each of these
                markets. Their rates are from before a loan.
              </p>
              {renderGroups(shortGroups, 'short:')}
            </details>
          )}
          {smallCount > 0 && (
            <details className="strategy-small-liquidity">
              <summary>
                Markets with available liquidity below $0.01 ({smallCount})
              </summary>
              {renderGroups(smallGroups, 'small:')}
            </details>
          )}
          <details className="discovery-coverage">
            <summary>
              Market discovery coverage ·{' '}
              {result.coverage.filter((c) => c.status === 'ok').length} sources
              completed
            </summary>
            <p>
              Rates include verified Merkl incentives for the displayed pair.
              Other wallet supplies or debts may change eligibility; unverified
              programs are excluded. Supply APR includes verified savings-token
              intrinsic yield where applicable. Caps, collateral eligibility,
              LLAMMA bands and access rules can affect entry; available
              liquidity is a market snapshot.
            </p>
            <ul>
              {result.coverage.map((c, index) => (
                <li key={`${c.protocol}:${c.network}:${index}`}>
                  {c.protocol} · {networkNames[c.network]}:{' '}
                  {c.status === 'ok'
                    ? 'Checked'
                    : c.status === 'partial'
                      ? 'Partially checked'
                      : c.status === 'unsupported'
                        ? 'Not supported'
                        : 'Unavailable'}
                  {c.message && ` · ${c.message}`}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}

export function MarketDiscovery({renderPosition}: {renderPosition?: BorrowerPositionRenderer}) {
  return (
    <>
      <DiscoverySearch />
      <DiscoverySearch strategy renderPosition={renderPosition} />
      <DiscoverySearch pegged={btcPegged} />
      <DiscoverySearch pegged={ethPegged} />
    </>
  );
}
