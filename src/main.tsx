import { UsdPrice } from './UsdPrice';
import { rateNetworkExplorers } from './networks';
import { MorphoVaultLink } from './MorphoVaultLink';
import { HyperliquidView } from './Hyperliquid';
import { RyskView } from './Rysk';
import { UniswapView } from './Uniswap';
import { NetworksBreakdown } from './NetworksBreakdown';
import { AssetName, SafetyScoreProvider } from './SafetyScore';
import { cookbookMinimumAprPercent, cookbookSavingsBtcMinimumAprPercent, cookbookSavingsEthMinimumAprPercent } from './app-config';
import { Alerts } from './Alerts';
import { savedManualPrices, parseManualPriceInput, mergeWalletHistory, type WalletHistoryResponse } from './wallet-history';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { InterestRate, IntrinsicRate, MerklAprQuote, MerklRewards, ChainName, NetworkId, Portfolio, Position, ProtocolResult, WalletBalances } from './types';
import { assetMonthlyInterest, positionMonthlyInterest, protocolMonthlyInterest, supplyApr, borrowApr, annualizedNplApr } from './monthly-interest';
import { networkNames, networkOrder, combinedNetworkName, portfolioNetwork, networkExplorers } from './networks';
import { orderOverviewMarkets } from './overview-order';
import { badDebtReasons, overviewProtocols } from './risk-assessment';
import { isMorphoDepositPosition, recommendationPositions, type RecommendationPosition } from './recommendations';
import { betterAlternatives, groupAlternativesByLiquidity, comparisonId, comparisonTargets, type MarketSearch } from './market-comparison';
import { collateralAssets, liquidationScenario, calculateLiquidation, protocolRiskPrice } from './liquidation';
import { PendleView } from './Pendle';
import { MerklRewardsView } from './MerklRewards';
import { applyMerklApr } from './merkl-rates';
import { portfolioTotals } from './portfolio-totals';
import { merklExample } from './merkl-example';
import { combinedExample } from './example';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/manrope';
import './styles/tokens.css';
import './style.css';
import './styles/institutional.css';
import { AppShell, sectionNames } from './components/institutional/AppShell';
import { PortfolioSummary } from './components/institutional/PortfolioSummary';
import { ExposureBreakdown } from './components/institutional/ExposureBreakdown';
import { RiskWatch } from './components/institutional/RiskWatch';
import { PositionsTable } from './components/institutional/PositionsTable';
import { DataQuality } from './components/institutional/DataQuality';
import { positionRows, healthFactorText, riskNames } from './components/institutional/position-rows';
import { interestBearingToken, walletTableToken, walletTableWallets, walletTokenInterest, walletCategoryInterest } from './wallet-interest';
import { positionLinks } from './position-links';
import { apiUrl, liveApiMissing, liveApiMessage } from './api';
import { SectionBoundary } from './SectionBoundary';
import { isWalletAddress, isWalletName, readWalletRoute, walletRouteSearch } from './wallet-route';
import { initAnalytics, trackPageView } from './analytics';
import { ConsentBanner } from './ConsentBanner';
import { ProtocolIcons, ProtocolTiles, simpleViewNote } from './SupportedProtocols';
const ProtocolsPage = React.lazy(() => import('./ProtocolsPage').then(m => ({ default: m.ProtocolsPage })));
const MorphoVaultPage = React.lazy(() => import('./MorphoVaultPage').then(m => ({default:m.MorphoVaultPage})));
const AssetSafetyBreakdown = React.lazy(() => import('./AssetSafetyBreakdown').then(module => ({ default: module.AssetSafetyBreakdown })));
const RiskDetails = React.lazy(() => import('./RiskDetails').then(module => ({ default: module.RiskDetails })));
const History = React.lazy(() => import('./History').then(module => ({ default: module.History })));
const SimpleView = React.lazy(() => import('./SimpleView').then(m => ({ default: m.SimpleView })));
const NetPosition = React.lazy(() => import('./NetPosition').then(module => ({ default: module.NetPosition })));
const SavingsStablecoins = React.lazy(() => import('./SavingsStablecoins').then(module => ({ default: module.SavingsStablecoins })));
const PeggedAssets = React.lazy(() => import('./PeggedAssets').then(module => ({ default: module.PeggedAssets })));
const MarketDiscovery = React.lazy(() => import('./MarketDiscovery').then(module => ({ default: module.MarketDiscovery })));
const Cookbook = React.lazy(() => import('./Cookbook').then(module => ({ default: module.Cookbook })));
const money = (value: number | null) => value === null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value);
const quantity = (value: number) => new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 }).format(value);
function Arrow() { return <svg className="arrow-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 12 12 4M4 4h8v8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function RateView({ quote, active }: { quote?: InterestRate; active: boolean }) {
  if (!active) return <span className="muted">—</span>;
  if (quote?.apr == null) return <span className="muted" title={quote?.note ?? 'Current interest rate unavailable.'}>Unavailable</span>;
  return <div className="asset-rate" title={quote.note}>{quote.estimated ? '≈ ' : ''}{(quote.apr * 100).toFixed(2)}%<details className="rate-details"><summary>{quote.estimated ? 'Estimate details' : 'Rate details'}</summary><p>{quote.note}</p>{quote.pendlePt?.marketAddress && <a href={`https://app.pendle.finance/trade/markets/${quote.pendlePt.marketAddress}/swap?view=pt&chain=${quote.pendlePt.network}`} target="_blank" rel="noreferrer">View PT Implied APY ↗</a>}</details></div>;
}
function IntrinsicRateDetails({ rate }: { rate: IntrinsicRate }) {
  const source = rate.source;
  const explorer = rateNetworkExplorers[source.chain];
  return <details className="rate-details"><summary>Intrinsic yield details</summary><p>{rate.note}</p>{source.startTimestamp !== undefined && source.endTimestamp !== undefined && <p>{source.kind === 'lido' || source.kind === 'lista' ? 'Rate observations: ' : 'Oracle observations: '}{new Date(source.startTimestamp * 1000).toLocaleDateString()} – {new Date(source.endTimestamp * 1000).toLocaleDateString()}.</p>}{source.startRate !== undefined && source.endRate !== undefined && <p>On-chain rate: {quantity(source.startRate)} → {quantity(source.endRate)}.</p>}<p>Source: {source.chain} {source.label ?? 'sUSDai/USDai exchange-rate oracle'}{source.blockNumber && ` · block ${source.blockNumber}`}.</p>{source.kind === 'lido' ? <a href="https://lido.fi/" target="_blank" rel="noreferrer">View Lido staking APR ↗</a> : source.kind === 'lista' && source.url ? <a href={source.url} target="_blank" rel="noreferrer">View Lista slisBNB staking APR ↗</a> : source.kind === 'pendle' && source.url ? <a href={source.url} target="_blank" rel="noreferrer">View Pendle Implied APY ↗</a> : source.oracle && <a href={`${explorer}/address/${source.oracle}#readContract`} target="_blank" rel="noreferrer">{source.kind === 'erc4626' || source.kind === 'unavailable' ? 'View rate source' : 'View oracle'}</a>}</details>;
}
function SupplyRateView({ quote, intrinsic, merkl, active, intrinsicOnly = false }: { quote?: InterestRate; intrinsic?: IntrinsicRate; merkl?: MerklAprQuote; active: boolean; intrinsicOnly?: boolean }) {
  if (intrinsicOnly) return <div className="supply-components"><RateView quote={intrinsic} active={active} />{intrinsic && <IntrinsicRateDetails rate={intrinsic} />}</div>;
  if (!active || (!intrinsic && !merkl)) return <RateView quote={quote} active={active} />;
  const total: InterestRate = { apr: supplyApr(quote, intrinsic, merkl), estimated: true, note: 'Estimated total: base supply rate plus separately identified intrinsic yield and matched Merkl incentives. For PT collateral, the base rate is Pendle Implied APY used directly as APR. Merkl rewards are paid separately; eligibility, prices, rates and caps can change.' };
  const percent = (value: number | null | undefined) => value == null ? 'Unavailable' : `${(value * 100).toFixed(2)}%`;
  return <div className="supply-components"><small>Estimated total APR</small><RateView quote={total} active /><small>{quote?.pendlePt ? 'PT Implied APY' : 'Protocol'}: {percent(quote?.apr)}</small>{merkl && <><small>Merkl: +{percent(merkl.apr)}</small><MerklRateDetails quote={merkl} /></>}{intrinsic && <><small>{intrinsic.source.kind === 'lido' ? 'Lido staking APR' : intrinsic.source.kind === 'lista' ? 'slisBNB staking APR' : 'Intrinsic (30d)'}: {percent(intrinsic.apr)}</small><IntrinsicRateDetails rate={intrinsic} /></>}</div>;
}
function MerklRateDetails({ quote }: { quote: MerklAprQuote }) {
  return <details className="rate-details"><summary>Merkl reward details</summary><p>{quote.note}</p>{quote.components.map(c => <p key={c.id}>{c.name}: listed {(c.listedApr * 100).toFixed(2)}%, applied {(c.appliedApr * 100).toFixed(2)}%. {c.note}</p>)}</details>;
}
function BorrowRateView({ quote, merkl, active }: { quote?: InterestRate; merkl?: MerklAprQuote; active: boolean }) {
  if (!active || !merkl) return <RateView quote={quote} active={active} />;
  const effective: InterestRate = { apr: borrowApr(quote, merkl), estimated: true, note: 'Estimated net borrowing APR after matched Merkl rebates. The lender still charges its protocol APR; rewards are received separately and may change.' };
  return <div className="supply-components"><small>Net borrow APR</small><RateView quote={effective} active /><small>Protocol: {quote?.apr == null ? 'Unavailable' : `${(quote.apr * 100).toFixed(2)}%`}</small><small>Merkl rebate: −{merkl.apr === null ? 'Unavailable' : `${(merkl.apr * 100).toFixed(2)}%`}</small><MerklRateDetails quote={merkl} /></div>;
}
const monthlyMoney = (value: number | null) => value === null ? 'Unavailable' : `≈ ${money(value)} / month`;
function MonthlyAssetInterest({ asset, side, showZero = false }: { asset: Position['assets'][number]; side: 'earned' | 'paid'; showZero?: boolean }) {
  const interest = assetMonthlyInterest(asset);
  const tokens = side === 'earned' ? interest.earnedTokens : interest.paidTokens;
  const value = side === 'earned' ? interest.earnedUsd : interest.paidUsd;
  const active = side === 'earned' ? asset.supplied > 0 : asset.borrowed > 0;
  if (!active && !showZero) return <span className="muted">—</span>;
  return <div className="monthly-asset-interest">{tokens === null ? <span className="muted">Unavailable</span> : <><span>≈ {quantity(tokens)} {asset.symbol} / month</span><small>{monthlyMoney(value)}</small>{(side === 'earned' ? asset.merklSupplyRate : asset.merklBorrowRate) && <small>After Merkl · token equivalent</small>}</>}</div>;
}
const netAprText = (apr: number | null) => apr === null ? 'Unavailable' : `≈ ${(apr * 100).toFixed(2)}%`;
function InterestSummary({ monthly, label, scope, partial = false }: { monthly: ReturnType<typeof protocolMonthlyInterest>; label: string; scope: string; partial?: boolean }) {
  return <section className="protocol-interest" aria-label={label}><div className="protocol-interest-totals"><p className="protocol-net-value">Net value: {money(monthly.netValueUsd)}</p><p className="protocol-net-apr" title="Monthly NPL × 12 ÷ Net value. Negative Net value produces a signed ratio.">APR: {netAprText(annualizedNplApr(monthly.nplUsd, monthly.netValueUsd))}</p><p className="protocol-monthly-npl">Monthly NPL: {monthlyMoney(monthly.nplUsd)}</p></div><p>Earned: {monthlyMoney(monthly.earnedUsd)} · Paid: {monthlyMoney(monthly.paidUsd)}</p><small>Estimated interest earned − interest paid {scope}. Balances, rates and USD prices are held fixed; no compounding. Matched Merkl rewards reduce net costs or add income; the lender still charges protocol interest.{partial && ' Coverage is partial; unchecked positions are excluded.'}</small></section>;
}
function ProtocolInterest({ result }: { result: ProtocolResult }) {
  return <InterestSummary monthly={protocolMonthlyInterest(result)} label="Protocol monthly interest" scope="for checked positions on this network" partial={result.status === 'partial'} />;
}
function FluidPositionInterest({ position: p }: { position: Position }) {
  const deposit = p.id.startsWith('fluid-lending-');
  const monthly = { ...positionMonthlyInterest(p), netValueUsd: p.suppliedUsd !== null && p.debtUsd !== null ? p.suppliedUsd - p.debtUsd : null };
  return <div className="fluid-position-interest"><InterestSummary monthly={monthly} label={deposit ? 'Fluid deposit monthly interest' : 'Fluid vault monthly interest'} scope={deposit ? 'for this lending deposit only' : 'for this vault only'} /></div>;
}
function PositionHeading({ position: p, protocol, chain }: { position: Position; protocol: string; chain: ChainName }) {
  const links = positionLinks(protocol, chain, p);
  return <div className="position-title"><div className="position-identity"><h3>{links.length ? <a href={links[0].url} target="_blank" rel="noreferrer">{p.label} <Arrow /></a> : p.label}</h3>{links.length > 0 && <div className="position-market-links">{links.map(link => <p key={link.address}><span>{link.label}: </span><a href={link.url} target="_blank" rel="noreferrer"><code>{link.address}</code> <Arrow /></a></p>)}</div>}</div><span className={`risk ${p.riskAssessment ? 'high' : p.risk}`}>{p.riskAssessment ? 'Bad debt' : riskNames[p.risk]}</span></div>;
}
function MorphoVaultContext({ position: p, protocol = 'morpho', chain }: { position: Position; protocol?: string; chain: ChainName }) {
  if (!p.vault) return null;
  const token = p.assets[0];
  const names = { creator: 'Creator', curator: 'Curator', owner: 'Owner' };
  return <section className="vault-context" aria-label={protocol === 'lista' ? 'Lista DAO vault information' : 'Morpho vault information'}>{p.vault.roles.length > 0 && <p className="vault-roles">Your roles: {p.vault.roles.map(r => `${names[r.role]}${r.source === 'api' ? ' (API record)' : ''}`).join(' · ')}</p>}{protocol === 'morpho' && <MorphoVaultLink network={portfolioNetwork(chain)} vault={p.vault.address}/>}<p>Vault assets · all depositors: {p.vault.totalAssets === null ? 'Unavailable' : `${quantity(p.vault.totalAssets)} ${token?.symbol ?? ''}`} · {money(p.vault.totalAssetsUsd)}</p><small>Only your own vault shares are counted in Supplied and portfolio totals, including monthly interest. Vault-wide assets are shown for context.</small>{token && token.supplied === 0 && <div>Your supplied balance is zero. Vault lending APR: <RateView quote={token.supplyRate} active /></div>}</section>;
}
function MorphoVaultView({ position: p, chain, protocol = 'morpho' }: { position: Position; chain: ChainName; protocol?: string }) {
  const monthly = positionMonthlyInterest(p);
  return <div className="position morpho-vault-position">
    <PositionHeading position={p} protocol={protocol} chain={chain} />
    <div className="position-stats vault-stats"><div><span>Supplied</span><strong>{money(p.suppliedUsd)}</strong></div><div><span title="Annualized interest earned on your own deposited assets">APR ⓘ</span><strong>{netAprText(annualizedNplApr(monthly.earnedUsd, p.suppliedUsd))}</strong></div><div><span>Monthly interest earned</span><strong>{monthlyMoney(monthly.earnedUsd)}</strong></div></div>
    {p.vault && <MorphoVaultContext position={p} protocol={protocol} chain={chain} />}
    {protocol === 'morpho' && !p.vault && p.id.startsWith('morpho-vault-') && <MorphoVaultLink network={portfolioNetwork(chain)} vault={p.marketAddress??p.id.slice('morpho-vault-'.length)}/>}
    {p.morphoMarket?.supplyOnly && <section className="vault-context" aria-label={protocol === 'lista' ? 'Lista DAO market deposit information' : 'Morpho market deposit information'}><p>Direct lending deposit: {p.morphoMarket.loanAsset.symbol}</p><p>Market collateral: {p.morphoMarket.collateralAsset?.symbol ?? 'None'}</p><small>The market collateral belongs to borrowers. Your supplied balance is the loan token; you have no collateral or borrowing here. This is a direct market deposit, not a curated vault.</small></section>}
    <p className="table-scroll-hint">Swipe to see monthly interest <Arrow /></p><div className="table-wrap"><table><caption className="sr-only">Your deposited assets and interest for {p.label}</caption><thead><tr><th>Asset</th><th>Supplied</th><th title="Protocol supply APR plus separately labeled intrinsic yield and matched Merkl incentives">Supply APR</th><th>Current price</th><th title="Your supplied token balance × Supply APR ÷ 12; USD value uses the current token price">Monthly interest earned</th></tr></thead><tbody>{p.assets.map(a => <tr key={a.address || a.symbol}><td><strong><AssetName symbol={a.symbol} address={a.address} chain={chain} /></strong></td><td>{quantity(a.supplied)}</td><td><SupplyRateView quote={a.supplyRate} intrinsic={a.intrinsicSupplyRate} merkl={a.merklSupplyRate} active={a.supplied > 0} /></td><td><UsdPrice value={a.priceUsd} source={a.usdPriceSource} /></td><td><MonthlyAssetInterest asset={a} side="earned" showZero /></td></tr>)}</tbody></table></div>
    <p className="vault-interest-note">Your supplied balance × Supply APR ÷ 12. {p.riskAssessment ? 'Excluded from overview totals and Total NPL.' : 'The USD amount is included once in Total NPL.'} Assumes unchanged balances, rates and prices.</p>
    <details><summary>How these estimates work</summary>{p.notes.map(n => <p key={n}>{n}</p>)}</details>
  </div>;
}
function PositionView({ position: p, protocol, chain, fluid = false, lookupSnapshot, wallet }: { position: Position; protocol: string; chain: ChainName; fluid?: boolean; lookupSnapshot: object; wallet?: Portfolio }) {
  const savedWallet = wallet?.walletHistory?.wallet;
  const saved = savedManualPrices(savedWallet?.address.toLowerCase() === wallet?.address.toLowerCase() ? savedWallet : null, portfolioNetwork(chain), protocol, p);
  const [snapshot, setSnapshot] = useState(lookupSnapshot);
  const [prices, setPrices] = useState<Record<string, string>>(saved.prices);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const scenario = liquidationScenario(p);
  const restoredCalculation = saved.updatedAt && scenario.target && scenario.others.every(a => Object.hasOwn(saved.prices, a.address)) ? calculateLiquidation(p, saved.prices) : null;
  const [calculated, setCalculated] = useState<ReturnType<typeof calculateLiquidation> | null>(restoredCalculation);
  if (snapshot !== lookupSnapshot) { setSnapshot(lookupSnapshot); setPrices(saved.prices); setCalculated(restoredCalculation); setSaveMessage(''); }
  const multiple = collateralAssets(p).length > 1 && p.debtUsd !== 0;
  const netValue = p.suppliedUsd === null || p.debtUsd === null ? null : p.suppliedUsd - p.debtUsd;
  const monthly = positionMonthlyInterest(p);
  const netApr = annualizedNplApr(monthly.nplUsd, netValue);
  async function calculateAndSave() {
    setCalculated(calculateLiquidation(p, prices));
    if (!wallet?.walletHistory || !scenario.target) return;
    let input;
    try { input = parseManualPriceInput({ network: portfolioNetwork(chain), protocol, positionId: p.id, pricesUsd: Object.fromEntries(scenario.others.map(a => {
      const value = prices[a.address]?.trim();
      if (!value || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) throw new Error();
      return [a.address.toLowerCase(), Number(value)];
    })) }); } catch { return; }
    setSaving(true); setSaveMessage('Saving collateral price assumptions…');
    try {
      const response = await fetch(apiUrl(`/api/wallet-history/${wallet.address}/liquidation-prices`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      if (!response.ok) throw new Error();
      const result: WalletHistoryResponse = await response.json();
      if (result.wallet?.address.toLowerCase() !== wallet.address.toLowerCase() || !result.persistence) throw new Error();
      setSaveMessage(result.persistence.synced ? 'Collateral price assumptions saved.' : result.persistence.message ?? 'Saved on this server; GitHub sync is pending.');
    } catch { setSaveMessage('Collateral price assumptions could not be saved. Your calculation is still available; press Calculate to retry.'); }
    finally { setSaving(false); }
  }
  return <div className="position">
    <PositionHeading position={p} protocol={protocol} chain={chain} />
    <div className="position-stats"><div><span>Supplied</span><strong>{money(p.suppliedUsd)}</strong></div><div><span>Borrowed</span><strong>{money(p.debtUsd)}</strong></div><div><span>Net value</span><strong>{money(netValue)}</strong></div><div className="position-monthly-npl"><span title="Estimated monthly interest earned minus interest paid, including matched Merkl incentives and intrinsic yield.">Monthly NPL</span><strong>{monthly.nplUsd === null ? 'Unavailable' : `≈ ${money(monthly.nplUsd)}`}</strong></div><div className="position-net-apr"><span title="Monthly NPL × 12 ÷ Net value. Includes matched Merkl incentives and intrinsic yield used in NPL.">APR ⓘ</span><strong>{netAprText(netApr)}</strong>{netValue !== null && netValue < 0 && <small>Signed ratio · negative Net value</small>}</div><div><span title="Collateral adjusted for liquidation rules, divided by debt. Around 1 means liquidation can begin.">Health factor ⓘ</span><strong>{p.healthFactor === null ? '—' : healthFactorText(p.healthFactor)}</strong></div></div>
    {p.vault && <MorphoVaultContext position={p} protocol={protocol} chain={chain} />}
    {fluid && <FluidPositionInterest position={p} />}
    {p.healthFactor !== null && p.risk !== 'no-debt' && <div className="health-track" aria-hidden="true"><span style={{ left: `${Math.min(96, Math.max(2, ((p.healthFactor ?? 1) - .8) / 2.2 * 100))}%` }} /></div>}
    {p.assets.some(a => a.usdPriceSource) && <p className="wallet-coverage">USD balances and income use the price source named beside each price. Health factor and liquidation boundaries use the protocol’s risk oracles, which can differ from reporting prices.</p>}
    <p className="table-scroll-hint">Swipe the table to see rates, liquidation prices and monthly interest <Arrow /></p><div className="table-wrap"><table><caption className="sr-only">Assets and liquidation estimates for {p.label}</caption><thead><tr><th>Asset</th><th>Supplied</th><th title="Protocol supply APR plus separately labeled intrinsic yield and matched Merkl incentives; no assumed compounding">Supply APR</th><th>Borrowed</th><th title="Protocol borrowing APR minus matched Merkl incentives; rewards are paid separately">Borrow APR</th><th>Current price</th><th title="Loan-to-liquidation value: the collateral value counted toward the liquidation boundary. This is not the borrowing limit.">LLTV</th><th>Est. liquidation price</th><th title="Supplied × Supply APR ÷ 12, valued at the current USD price">Monthly interest earned</th><th title="Borrowed × Borrow APR ÷ 12, valued at the current USD price">Monthly interest paid</th></tr></thead><tbody>{p.assets.map(a => <tr key={a.address || a.symbol}><td><strong><AssetName symbol={a.symbol} address={a.address} chain={chain} /></strong>{a.collateral && <small>Collateral</small>}</td><td>{quantity(a.supplied)}</td><td><SupplyRateView quote={a.supplyRate} intrinsic={a.intrinsicSupplyRate} merkl={a.merklSupplyRate} active={a.supplied > 0} /></td><td>{quantity(a.borrowed)}</td><td><BorrowRateView quote={a.borrowRate} merkl={a.merklBorrowRate} active={a.borrowed > 0} /></td><td><UsdPrice value={a.priceUsd} source={a.usdPriceSource} />{!a.usdPriceSource && a.priceSource === 'fluid-oracle' && <small>Fluid oracle estimate</small>}{!a.usdPriceSource && a.priceSource === 'euler-oracle' && <small>Euler oracle estimate</small>}</td><td>{a.collateral && a.supplied > 0 ? <><strong>{(a.lltv ?? a.liquidationThreshold) == null ? 'Unavailable' : `${((a.lltv ?? a.liquidationThreshold)! * 100).toFixed(2)}%`}</strong>{a.lltvNote && <small>{a.lltvNote}</small>}</> : <span className="muted">—</span>}</td><td>{multiple && a.collateral && a.supplied > 0 ? scenario.target ? a.address === scenario.target.address ? <div className="calculated-price"><strong>{calculated?.price == null ? '—' : money(calculated.price)}</strong><small>Largest collateral · calculated</small>{!calculated && <small>Enter other prices, then Calculate</small>}</div> : <label className="liquidation-input"><span>Manual price (USD)</span><input type="text" inputMode="decimal" aria-label={`${a.symbol} liquidation price (USD)`} placeholder="Enter USD price" value={prices[a.address] ?? ''} onChange={e => { setPrices({ ...prices, [a.address]: e.target.value }); setCalculated(null); setSaveMessage(''); }} /></label> : <span className="muted">Unavailable</span> : a.liquidationPriceUsd === null ? <span className="muted">—</span> : <><strong>{money(a.liquidationPriceUsd)}</strong><small>{protocolRiskPrice(a) === null ? 'Protocol oracle price unavailable' : a.liquidationPriceUsd < protocolRiskPrice(a)! ? `${((1 - a.liquidationPriceUsd / protocolRiskPrice(a)!) * 100).toFixed(1)}% below current${a.usdPriceSource ? ' protocol' : ''} price` : `At or above current${a.usdPriceSource ? ' protocol' : ''} price`}</small></>}</td><td><MonthlyAssetInterest asset={a} side="earned" /></td><td><MonthlyAssetInterest asset={a} side="paid" /></td></tr>)}</tbody></table></div>
    {multiple && <div className="liquidation-calculator">{scenario.target ? <><p>Calculate <strong>{scenario.target.symbol}</strong>, the largest collateral holding by current USD value. Enter a USD liquidation price for every other collateral asset.</p><button type="button" disabled={saving} onClick={() => { void calculateAndSave(); }}>Calculate</button>{saved.updatedAt && <p className="saved-price-date">Loaded assumptions: {new Date(saved.updatedAt).toLocaleString()}</p>}{saveMessage && <p className="liquidation-save-message" aria-live="polite">{saveMessage}</p>}<p className="scenario-assumptions">This scenario keeps borrowed USD, supplied amounts, and LLTV fixed. It does not change current balances or health. {scenario.others.map(a => a.symbol).join(', ')} prices are your assumptions.</p>{calculated && <p role="status">{calculated.message ?? `${scenario.target.symbol} estimated liquidation price: ${money(calculated.price)}`}</p>}</> : <p>{scenario.reason}</p>}</div>}
    {p.liquidationQuote && <div className="liquidation-quote"><strong>Liquidation boundary · oracle ratio</strong><span>Current: {quantity(p.liquidationQuote.current)} {p.liquidationQuote.unit}</span><span>Threshold: {quantity(p.liquidationQuote.threshold)} {p.liquidationQuote.unit}</span><small>Liquidation can begin when this ratio falls to the threshold. Other balances are held fixed.</small></div>}
    <details><summary>How these estimates work</summary>{p.notes.map(n => <p key={n}>{n}</p>)}<p>LLTV is the share of collateral value counted toward liquidation, not the borrowing limit. Multi-collateral scenarios hold borrowed USD fixed; they are assumptions, not independent price forecasts.</p><p>A dash means no applicable estimate is available. Risk labels are a guide; lower risk does not mean risk-free. Protocol rounding and changing prices can affect liquidation.</p></details>
  </div>;
}
function ProtocolCard({ result, chain, lookupSnapshot, wallet }: { result: ProtocolResult; chain: ChainName; lookupSnapshot: object; wallet?: Portfolio }) {
  return <article className={`protocol ${result.id}`} data-chain={chain}><div className="protocol-heading"><div className="protocol-name"><span className="protocol-logo" aria-hidden="true">{result.name === 'Compound' ? 'C' : result.name === 'Morpho' ? '⋈' : result.name === 'Fluid' ? '≈' : result.id === 'euler' ? 'E' : ['ethena', 're-protocol', 'axis', '3jane'].includes(result.id) ? result.name[0] : ['spark', 'sky'].includes(result.id) ? 'S' : result.id === 'curve-llamalend' ? 'C' : 'A'}</span><div><h2>{result.name}<span className="chain-badge"> · {chain}</span></h2><p>{result.coverage}</p></div></div><span className={`status ${result.status}`}>{result.status === 'ok' ? 'Checked' : result.status === 'partial' ? 'Partially checked' : result.status === 'error' ? 'Unavailable' : 'Not connected'}</span></div>
    {result.id !== 'fluid' && (result.status === 'ok' || result.status === 'partial') && <ProtocolInterest result={result} />}
    {result.status === 'partial' && <div className="notice protocol-warning" role="status">{result.message}</div>}
    {result.status !== 'ok' && result.status !== 'partial' ? <div className="protocol-empty"><span aria-hidden="true">{result.status === 'error' ? '!' : '+'}</span><p>{result.message || 'This integration is still being built. Positions and risk have not been checked.'}</p></div> : result.positions.length ? result.positions.map(p => ['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(result.id) && isMorphoDepositPosition(p) ? <MorphoVaultView key={p.id} position={p} chain={chain} protocol={result.id} /> : <PositionView key={p.id} position={p} protocol={result.id} chain={chain} fluid={result.id === 'fluid'} lookupSnapshot={lookupSnapshot} wallet={wallet} />) : result.status === 'partial' ? null : <div className="protocol-empty"><span aria-hidden="true">✓</span><p>No positions found in the markets listed above.</p></div>}
  </article>;
}
function ProtocolOverview({ protocols, chain, lookupSnapshot, wallet }: { protocols: ProtocolResult[]; chain: Portfolio['chain']; lookupSnapshot: object; wallet?: Portfolio }) {
  const ordered = orderOverviewMarkets(protocols);
  const cards = (items: ProtocolResult[]) => items.map(p => <ProtocolCard key={`${p.id}:${p.chain ?? chain}`} result={p} lookupSnapshot={lookupSnapshot} wallet={wallet} chain={p.chain ?? networkNames[portfolioNetwork(chain)]} />);
  return <><div className="protocol-list active-markets">{cards(ordered.active)}</div>{ordered.zeroSupply.length > 0 && <details className="zero-supply-markets"><summary>Markets with 0 supplied assets ({ordered.zeroSupply.length})</summary><div className="protocol-list">{cards(ordered.zeroSupply)}</div></details>}</>;
}
function WalletView({ wallet, interest = false }: { wallet: WalletBalances; interest?: boolean }) {
  const tokens = wallet.tokens.filter(t => walletTableToken(t) && interestBearingToken(t) === interest).sort((a, b) => {
    if (a.valueUsd === null) return b.valueUsd === null ? 0 : 1;
    if (b.valueUsd === null) return -1;
    return b.valueUsd - a.valueUsd;
  });
  const belowCent = (token: WalletBalances['tokens'][number]) => typeof token.valueUsd === 'number' && Number.isFinite(token.valueUsd) && token.valueUsd >= 0 && token.valueUsd < .01;
  const small = tokens.filter(belowCent), visible = tokens.filter(token => !belowCent(token));
  const renderTokens = (rows: WalletBalances['tokens']) => <div className="position"><div className="table-wrap"><table><caption className="sr-only">{interest ? 'Interest bearing wallet' : 'Wallet'} token balances on {wallet.chain}</caption><thead><tr><th>Token</th><th>Balance</th><th>Price</th><th aria-sort="descending">USD value ↓</th>{interest && <><th>Intrinsic APR</th><th>Monthly interest earned</th></>}</tr></thead><tbody>{rows.map(token => {
      const earned = walletTokenInterest(token);
      return <tr key={token.address}><td><strong><AssetName symbol={token.symbol} address={token.address} chain={wallet.chain} category={token.category} /></strong>{token.category && token.category !== 'Other' && <small className="wallet-token-category">{token.category}</small>}<small title={token.address}>{token.address === 'native' ? 'Native currency' : `${token.address.slice(0, 8)}…${token.address.slice(-6)}`}</small></td><td>{token.balance === null ? '—' : quantity(token.balance)}</td><td><UsdPrice value={token.priceUsd} source={token.usdPriceSource} /></td><td>{money(token.valueUsd)}{token.excludedReason && <small>{token.excludedReason}</small>}</td>{interest && <><td><SupplyRateView intrinsic={token.intrinsicSupplyRate} active={token.balance !== 0} intrinsicOnly /></td><td>{token.excludedReason ? <span className="muted">Excluded from wallet income</span> : <div className="monthly-asset-interest"><span>{earned.earnedTokens === null ? 'Unavailable' : `≈ ${quantity(earned.earnedTokens)} ${token.symbol} / month`}</span><small>{monthlyMoney(earned.earnedUsd)}</small>{token.pendle?.kind === 'PT' && <small>Estimated PT value growth</small>}</div>}</td></>}</tr>;
    })}</tbody></table></div></div>;
  const category = walletCategoryInterest([{ ...wallet, pendle: undefined, tokens }]);
  const knownValue = tokens.filter(t => !t.excludedReason && t.valueUsd !== null).reduce((sum, t) => sum + t.valueUsd!, 0);
  // Pendle LP/PT/YT issues are shown in the Pendle section, not on these tables.
  const tableStatus = wallet.tokensStatus ?? wallet.status, tableMessage = wallet.tokensStatus === undefined ? wallet.message : wallet.tokensMessage;
  return <article className="wallet-network" data-chain={wallet.chain}><div className="protocol-heading"><div className="protocol-name"><div><h2>{interest ? 'Interest bearing tokens' : 'Wallet tokens'}<span className="chain-badge"> · {wallet.chain}</span></h2><p>{'Known category value'}: <strong>{money(knownValue)}</strong></p></div></div><span className={`status ${tableStatus}`}>{tableStatus === 'ok' ? 'Checked' : tableStatus === 'partial' ? 'Partially checked' : 'Unavailable'}</span></div>
    {tableMessage && <div className="notice protocol-warning" role="status">{tableMessage}</div>}
    {interest && <div className="wallet-network-income"><span>Category APR{category.partial ? ' · partial' : ''}: <strong>{netAprText(category.apr ?? category.knownApr)}</strong></span><span>Monthly interest earned{category.partial ? ' · partial' : ''}: <strong>{monthlyMoney(category.earnedUsd ?? category.knownEarnedUsd)}</strong></span></div>}
    {interest && category.partial && <p className="wallet-coverage">Known earnings only. APR = known monthly earnings × 12 ÷ known category value. Unverified income and excluded receipt tokens are omitted.</p>}
    {visible.length > 0 && renderTokens(visible)}
    {small.length > 0 && <details className="small-wallet-tokens"><summary title="Based on unrounded USD values. These tokens remain included in wallet value and income totals.">Tokens below $0.01 ({small.length})</summary>{renderTokens(small)}</details>}
    <p className="wallet-coverage">{wallet.coverage}</p>
  </article>;
}
function WalletNetworkList({ wallets, interest = false }: { wallets: WalletBalances[]; interest?: boolean }) {
  const isEmpty = (wallet: WalletBalances) => {
    if ((wallet.tokensStatus ?? wallet.status) !== 'ok' || (interest && wallet.interestDiscoveryComplete === false)) return false;
    const tokens = wallet.tokens.filter(token => walletTableToken(token) && interestBearingToken(token) === interest);
    // Unknown balances/prices and excluded receipt holdings remain visible.
    return tokens.every(token => token.balance === 0 || (!token.excludedReason && token.balance !== null && token.valueUsd !== null && Number.isFinite(token.valueUsd) && token.valueUsd >= 0 && token.valueUsd < .01))
      && tokens.reduce((sum, token) => sum + (token.valueUsd ?? 0), 0) < .01;
  };
  const empty = wallets.filter(isEmpty), active = wallets.filter(wallet => !isEmpty(wallet));
  return <><div className="wallet-list">{active.map(wallet => <WalletView key={wallet.chain} wallet={wallet} interest={interest} />)}</div>{empty.length > 0 && <details className="wallet-empty-networks"><summary>Empty or zero-value wallet tokens sections ({empty.length})</summary><p>Includes sections containing only tokens below $0.01. Balances remain included in wallet value and income totals.</p><div className="wallet-list">{empty.map(wallet => <WalletView key={wallet.chain} wallet={wallet} interest={interest} />)}</div></details>}</>;
}
function WalletCategories({ wallets }: { wallets: WalletBalances[] }) {
  const interest = walletCategoryInterest(walletTableWallets(wallets));
  const interestWallets = wallets.filter(w => w.tokens.some(t => walletTableToken(t) && interestBearingToken(t)));
  const otherValue = wallets.flatMap(w => w.tokens).filter(t => walletTableToken(t) && !interestBearingToken(t) && !t.excludedReason && t.valueUsd !== null).reduce((s, t) => s + t.valueUsd!, 0);
  return <><section className="wallet-category interest-bearing-category" aria-label="Interest bearing tokens"><h3>Interest bearing tokens</h3><p className="wallet-category-description">Savings stablecoins, Savings BTC, Savings ETH and wstETH. Intrinsic yield uses the same sources as lending positions. Monthly earnings are included once in Total NPL. Pendle PT, YT and LP tokens are shown in the Pendle section.</p><div className="wallet-category-stats"><div><span>Known category value</span><strong>{money(interest.knownValueUsd)}</strong></div><div><span>Category APR{interest.partial ? ' · partial' : ''}</span><strong>{netAprText(interest.apr ?? interest.knownApr)}</strong><small>{interest.partial ? 'Known earnings × 12 ÷ known category value' : 'Weighted by USD value'}</small></div><div><span>Monthly interest earned{interest.partial ? ' · partial' : ''}</span><strong>{monthlyMoney(interest.earnedUsd ?? interest.knownEarnedUsd)}</strong>{interest.partial && <small>Verified income only; unverified income is excluded.</small>}</div></div><WalletNetworkList wallets={interestWallets} interest />{!interestWallets.length && <p className="wallet-coverage">{interest.earnedUsd === null ? 'Interest-bearing wallet holdings could not be fully checked.' : 'No interest-bearing wallet tokens found.'}</p>}</section><section className="wallet-category other-tokens-category" aria-label="Other tokens"><h3>Other tokens</h3><p className="wallet-category-description">Known category value: <strong>{money(otherValue)}</strong>. These tokens add to Net value; no intrinsic wallet income is assigned.</p><WalletNetworkList wallets={wallets} /></section></>;
}
function MarketAlternatives({ position, search, searching, error, demo }: { position: RecommendationPosition; search: MarketSearch | null; searching: boolean; error: string; demo: boolean }) {
  return <div className="market-alternatives">{position.rows.map((row, index) => {
    const allCandidates = betterAlternatives(position, index, search);
    const { visible: candidates, insufficient } = groupAlternativesByLiquidity(allCandidates, row.borrowed?.borrowed);
    const best = candidates.length ? candidates.reduce((a, b) => b.difference > a.difference ? b : a) : null;
    const baseline = row.borrowed ? borrowApr(row.borrowed.borrowRate, row.borrowed.merklBorrowRate) : supplyApr(row.supplied?.supplyRate, row.supplied?.intrinsicSupplyRate, row.supplied?.merklSupplyRate);
    const incomplete = search?.coverage.some(c => c.status === 'error' || c.status === 'partial');
    const renderTable = (items: typeof candidates, low = false) => <div className="table-wrap"><table><caption className="sr-only">{low ? 'Lower liquidity alternatives' : 'Better rates'} for {row.supplied?.symbol}{row.borrowed && ` - ${row.borrowed.symbol}`}</caption><thead><tr><th>Alternative market</th><th>Supply APR</th>{row.borrowed && <><th>Borrow APR</th><th aria-sort="descending" title="Amount of the debt token available to borrow at the market snapshot; highest liquidity first">Available liquidity ↓</th><th>LLTV</th></>}<th>{row.borrowed ? 'Borrow APR reduction' : 'Supply APR increase'}</th></tr></thead><tbody>{items.map(c => <tr key={`${c.protocol}:${c.network}:${c.market}:${c.route ?? ''}`}><td><strong>{c.protocol} · {networkNames[c.network]}</strong><a href={c.url} target="_blank" rel="noreferrer">{c.protocol === 'Euler' && row.borrowed && 'Borrowing vault: '}{c.label} <Arrow /></a><small title={c.market}>{c.market.slice(0, 10)}…{c.market.slice(-6)}</small>{c.protocol === 'Morpho' && c.borrowApr === null && <MorphoVaultLink network={c.network} vault={c.market}/>}{c.protocol === 'Euler' && c.collateralVault && <><a href={c.collateralVault.url} target="_blank" rel="noreferrer">Collateral vault: {c.collateralVault.label} <Arrow /></a><small title={c.collateralVault.address}>{c.collateralVault.address.slice(0, 10)}…{c.collateralVault.address.slice(-6)}</small></>}<details><summary>Market details</summary><p>{c.note}</p><p>Block {c.block} · {search?.checkedAt ? new Date(search.checkedAt).toLocaleTimeString() : ''}</p><p>Cross-network moves can require bridging or wrapping. This is a rate comparison; available liquidity, caps, access rules, collateral limits and migration costs are not guaranteed.</p></details></td><td>{netAprText(supplyApr({ apr: c.supplyApr, note: '' }, row.supplied?.intrinsicSupplyRate))}</td>{row.borrowed && <><td>{netAprText(c.borrowApr)}{c.protocol === 'Euler' && c.borrowApy !== undefined && <small className="euler-borrow-apy" title="Euler’s linked page shows APY, which includes compounding. Rate comparisons and monthly NPL use APR. Both quotes use the displayed market snapshot.">Borrow APY: {netAprText(c.borrowApy)}</small>}</td><td>{c.liquidity && Number.isFinite(c.liquidity.amount) && c.liquidity.amount >= 0 ? <div className="market-liquidity"><strong>{quantity(c.liquidity.amount)} {c.liquidity.symbol}</strong>{c.protocol === 'Morpho' && <small>Total liquidity</small>}<small title={c.liquidity.note}>{c.protocol === 'Fluid' && c.note.startsWith('Smart-pool') ? 'Paired-pool estimate' : 'Market snapshot'}</small><details><summary>Liquidity details</summary><p>{c.liquidity.note}</p></details></div> : <span className="muted">Unavailable</span>}</td><td>{c.lltv === null ? '—' : `${(c.lltv * 100).toFixed(2)}%`}</td></>}<td className="rate-improvement">{(c.difference * 100).toFixed(2)} percentage points</td></tr>)}</tbody></table></div>;
    return <section className="pair-alternatives" key={index} aria-label={`Alternatives for ${row.supplied?.symbol ?? 'unknown supply'}${row.borrowed ? ` - ${row.borrowed.symbol}` : ''}`}><h4>{row.borrowed ? 'Lower borrowing APR' : 'Higher supply APR'} · {row.supplied?.symbol ?? '—'}{row.borrowed && ` – ${row.borrowed.symbol}`}</h4>
      {row.borrowed && <p className="refinance-amount">Amount to refinance: <strong title={String(row.borrowed.borrowed)}>{quantity(row.borrowed.borrowed)} {row.borrowed.symbol}</strong></p>}
      {!demo && !searching && !error && best && <p className="best-alternative-rate"><strong>Best verified {row.borrowed ? 'Borrow' : 'Supply'} APR: {netAprText(best.comparedApr)}</strong><span>{(best.difference * 100).toFixed(2)} percentage points {row.borrowed ? 'lower' : 'higher'}</span></p>}
      {demo ? <p>Check a wallet to search live alternative markets.</p> : searching ? <p role="status">Searching supported markets on Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Arc, Monad, Avalanche, HyperEVM, Robinhood Chain, Polygon and Optimism…</p> : error ? <p>{error}</p> : baseline === null ? <p>The current {row.borrowed ? 'Borrow' : 'Supply'} APR is unavailable, so better rates cannot be ranked.</p> : !search ? <p>No market search is available for this pair.</p> : search.targetIds && !search.targetIds.includes(comparisonId(position, index)) ? <p>This pair was not searched. Verified supplied-token addresses are required, and each request supports up to 40 asset combinations.</p> : !allCandidates.length ? <p>No better APR found in the verified results.{incomplete && ' Search coverage is incomplete; more alternatives may exist.'}</p> : <>{candidates.length > 0 ? renderTable(candidates) : <p>All better-rate alternatives have less liquidity than your borrowed balance.</p>}{insufficient.length > 0 && <details className="insufficient-liquidity"><summary>Lower liquidity markets ({insufficient.length})</summary><p>Available liquidity is below your borrowed balance of {quantity(row.borrowed!.borrowed)} {row.borrowed!.symbol}.</p>{renderTable(insufficient, true)}</details>}</>}
    </section>;
  })}</div>;
}
function Recommendations({ portfolio, demo, loading, search, searching, searchError, retry }: { portfolio: Portfolio | null; demo: boolean; loading: boolean; search: MarketSearch | null; searching: boolean; searchError: string; retry: () => void }) {
  const positions = portfolio ? recommendationPositions(portfolio.protocols, networkNames[portfolioNetwork(portfolio.chain)]) : [];
  return <section className="recommendations" aria-label="Wallet recommendations"><div className="section-label"><h2>Recommendations</h2><span>Current positions and APRs</span></div><p className="recommendations-intro">Compare the supply and borrowing rates for positions in your Wallet overview. Fluid vaults with the same two supplied and borrowed tokens are excluded.</p>
    {!portfolio ? <div className="recommendations-empty">{loading ? 'Reading your positions…' : 'Check a wallet address or explore the example to see its lending pairs and Morpho vault deposits.'}</div> : <>
      <div className="notice" role="status">{demo ? 'Example only — these positions and rates are fictional. ' : ''}Rates match Wallet overview, including matched Merkl rewards and intrinsic yield. Alternatives below each position compare the same token pair or deposit token.{portfolio.protocols.some(p => p.status !== 'ok') && ' Coverage is partial; unreadable positions are excluded.'}</div>
      {!!positions.length && !demo && <div className="market-search-status"><button type="button" className="secondary" disabled={searching} onClick={retry}>{searching ? 'Searching markets…' : 'Refresh alternative rates'}</button><p>Alternative rates include protocol fees and the same verified intrinsic token yield. External Merkl rewards are excluded from alternative rates; current rates retain your matched rewards.</p>{search && <details><summary>Market search coverage · {search.coverage.filter(c => c.status === 'ok').length} of {search.coverage.filter(c => c.status !== 'unsupported').length} sources completed</summary><p>Curve LlamaLend: Ethereum v1/v2 and Arbitrum v1. Curve publishes no verified LlamaLend deployment on Base, Binance Smart Chain or Plasma. Lista DAO: Ethereum and Binance Smart Chain. Aave v4: Ethereum, Arc, Base and Avalanche. Aave v3: Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Monad, Avalanche, Polygon and Optimism. Euler V2: Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Monad, Avalanche and HyperEVM. Fluid: Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain and Polygon. Morpho: Ethereum, Arbitrum, Base, Arc, Monad, Avalanche, HyperEVM, Robinhood Chain, Polygon and Optimism; BSC and Plasma discovery are unsupported by its API. Compound: Ethereum, Arbitrum, Base, Polygon and Optimism. Spark: Ethereum SparkLend, Base isolated markets, and savings deposits on Ethereum, Base, Arbitrum, Avalanche and Optimism; Arbitrum has no Spark borrowing market. Manual token groups take priority. Unlisted contracts are looked up through CoinGecko and CoinMarketCap when configured. Both tokens in a pair need a verified match on the destination network; ticker names alone are not matched. Up to 40 asset combinations are searched per request.</p><ul>{search.coverage.map(c => <li key={`${c.protocol}:${c.network}`}>{c.protocol} · {networkNames[c.network]}: {c.status === 'ok' ? 'Checked' : c.status === 'partial' ? 'Partially checked' : c.status === 'unsupported' ? 'Not deployed' : 'Unavailable'}{c.message && ` · ${c.message}`}</li>)}</ul></details>}</div>}
      {!!search?.tokenDiscovery?.length && <details className="token-discovery"><summary>Token matching · {search.tokenDiscovery.filter(r => r.status === 'found').length} automatic · {search.tokenDiscovery.filter(r => r.status === 'manual').length} manual</summary><p>Your token matching file takes priority. Automatic lookups use the original network and contract address. CoinMarketCap requires a server API key; CoinGecko supports public lookup. The matching file is never changed automatically.</p><ul>{search.tokenDiscovery.map(report => <li key={`${report.network}:${report.token}`}><strong>{report.label ?? 'Token'} · {networkNames[report.network]}</strong><code>{report.token}</code><span>{report.status === 'manual' ? 'Manual match' : report.status === 'found' ? 'Verified provider record' : report.status === 'conflict' ? 'Conflicting records · cross-network match excluded' : report.status === 'not-found' ? 'No matching provider record found' : 'Automatic lookup unavailable'}</span><ul>{Object.entries(report.matches).map(([network, token]) => <li key={network}>{networkNames[network as NetworkId]}: <code>{token}</code></li>)}</ul>{report.sources.map(source => <a key={`${source.provider}:${source.assetId}`} href={source.url} target="_blank" rel="noreferrer">View {source.provider} record <Arrow /></a>)}{report.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</li>)}</ul></details>}
      {search?.tokenDiscovery?.some(r => r.status === 'unavailable' || r.status === 'conflict') && <div className="notice" role="status">Some automatic token matches could not be verified. Those cross-network comparisons are excluded; original-network searches and manual matches remain available. See Token matching for details.</div>}
      {!positions.length ? <div className="recommendations-empty">No eligible positions for recommendations. Fluid vaults with the same two supplied and borrowed tokens, and Morpho vaults with zero personal deposits, are excluded.</div> : <div className="recommendation-list">{positions.map(position => <article className={`recommendation-card${position.deposit ? ' vault-recommendation' : ''}`} key={position.key}><div className="recommendation-heading"><div><p>{position.protocol}<span className="chain-badge"> · {position.chain}</span></p><h3>{position.label}</h3></div><span className="recommendation-kind">{position.vault ? 'Vault deposit' : position.deposit ? 'Market deposit' : 'Lending position'}</span></div>{position.protocolId === 'morpho' && position.vault && <MorphoVaultLink network={portfolioNetwork(position.chain)} vault={position.market}/>}
        {position.rows.length > 1 && !position.deposit && <p className="recommendation-pair-note">Each row shows an asset combination within this same position; balances and interest are not counted again.</p>}
        <div className="table-wrap"><table><caption className="sr-only">{position.protocol} · {position.chain} · {position.label} rates</caption><thead><tr><th>Supplied asset</th><th>Supply APR</th>{!position.deposit && <><th>Borrowed asset</th><th>Borrow APR</th></>}</tr></thead><tbody>{position.rows.map((row, index) => <tr key={index}><td>{row.supplied ? <AssetName symbol={row.supplied.symbol} address={row.supplied.address} chain={position.chain} /> : '—'}</td><td>{row.supplied ? <SupplyRateView quote={row.supplied.supplyRate} intrinsic={row.supplied.intrinsicSupplyRate} merkl={row.supplied.merklSupplyRate} active /> : '—'}</td>{!position.deposit && <><td>{row.borrowed ? <AssetName symbol={row.borrowed.symbol} address={row.borrowed.address} chain={position.chain} /> : '—'}{row.borrowed && <small className="borrowed-refinance-amount" title={String(row.borrowed.borrowed)}>{quantity(row.borrowed.borrowed)} {row.borrowed.symbol} to refinance</small>}</td><td>{row.borrowed ? <BorrowRateView quote={row.borrowed.borrowRate} merkl={row.borrowed.merklBorrowRate} active /> : '—'}</td></>}</tr>)}</tbody></table></div>
        <MarketAlternatives position={position} search={search} searching={searching} error={searchError} demo={demo} />
      </article>)}</div>}
    </>}
  </section>;
}
function RiskAssessmentView({ portfolio, overview, netValue, loading, demo }: { portfolio: Portfolio | null; /** Without Bad debt, as in net value. */ overview: Portfolio | null; netValue: number | null; loading: boolean; demo: boolean }) {
  const groups = portfolio?.protocols.map(protocol => ({ ...protocol, positions: protocol.positions.flatMap(position => {
    const reasons = badDebtReasons(protocol.id, position);
    return reasons.length ? [{ ...position, riskAssessment: { reasons } }] : [];
  }) })).filter(p => p.positions.length > 0) ?? [];
  return <section className="risk-assessment" aria-label="Risk assessment"><div className="section-label"><h2>Risk assessment</h2></div><HyperliquidView result={portfolio?.hyperliquid} risk /><RyskView results={portfolio?.rysk} risk /><SectionBoundary name="Asset safety breakdown"><React.Suspense fallback={<p role="status">Loading asset safety breakdown…</p>}><AssetSafetyBreakdown portfolio={portfolio} loading={loading} /></React.Suspense></SectionBoundary>{overview && portfolio && !loading && <SectionBoundary name="Risk in dollars"><React.Suspense fallback={<p role="status">Loading possible losses…</p>}><RiskDetails portfolio={portfolio} overview={overview} netValue={netValue} demo={demo} /></React.Suspense></SectionBoundary>}<div className="section-label"><h3>Bad debt</h3></div><p className="recommendations-intro">Positions matching your Bad debt rules: an unavailable or zero collateral oracle price on Morpho/Euler/Lista DAO, or wallet borrowing worth more than its supplied collateral. These positions are excluded from Wallet overview, all overview totals and Recommendations. Their balances remain visible here for review.{demo && ' Illustrative example.'}</p>{loading ? <p role="status">Checking positions and collateral oracles…</p> : !portfolio ? <p className="recommendations-empty">Check a wallet address to assess its positions.</p> : !groups.length ? <p className="recommendations-empty">No checked positions match the Bad debt rules. Unreadable positions remain unknown.</p> : <div className="protocol-list">{groups.map(protocol => <article className={`protocol ${protocol.id}`} key={`${protocol.id}:${protocol.chain ?? portfolio.chain}`}><div className="protocol-heading"><h2>{protocol.name} · {protocol.chain ?? portfolio.chain}</h2><span className="risk high">Bad debt</span></div>{protocol.positions.map(position => <div key={position.id}><section className="notice bad-debt-reasons" aria-label={`Bad debt reasons for ${position.label}`}><strong>Excluded from overview totals and recommendations</strong><ul>{position.riskAssessment.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul></section>{['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(protocol.id) && isMorphoDepositPosition(position) ? <MorphoVaultView protocol={protocol.id} position={position} chain={protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)]} /> : <PositionView position={position} protocol={protocol.id} chain={protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)]} lookupSnapshot={portfolio} wallet={demo ? undefined : portfolio} />}</div>)}</article>)}</div>}</section>;
}
function App() {
  // The wallet, section and added tokens are kept in the page address so a reload or a restored tab reopens the same view.
  const [initialRoute] = useState(() => readWalletRoute(window.location.search));
  const [activeSection, setActiveSection] = useState<'simple' | 'overview' | 'history' | 'alerts' | 'net-position' | 'recommendations' | 'cookbook' | 'discovery' | 'savings' | 'pegged' | 'risk'>(initialRoute.section);
  const [routeWallet, setRouteWallet] = useState<string | null>(initialRoute.wallet);
  const [marketSearch, setMarketSearch] = useState<{ snapshot: Portfolio; revision: number; result: MarketSearch } | null>(null);
  const [searchingMarkets, setSearchingMarkets] = useState(false);
  const [marketSearchError, setMarketSearchError] = useState('');
  const [marketRetry, setMarketRetry] = useState(0);
  const [input, setInput] = useState(initialRoute.wallet ?? '');
  const [copyStatus, setCopyStatus] = useState('');
  const [customTokens, setCustomTokens] = useState<{ network: NetworkId; address: string }[]>(initialRoute.tokens);
  const [tokenNetwork, setTokenNetwork] = useState<NetworkId>('ethereum');
  const [tokenInput, setTokenInput] = useState('');
  const [tokenError, setTokenError] = useState('');
  const [rewards, setRewards] = useState<MerklRewards | null>(null);
  const [rewardsLoading, setRewardsLoading] = useState(false);
  const [rawData, setData] = useState<Portfolio | null>(null);
  const [savedAlertHistory, setSavedAlertHistory] = useState<{ snapshot: Portfolio; response: WalletHistoryResponse } | null>(null);
  // Saved alert / history preferences for the loaded wallet (Alerts and the History daily-rebuild box share it).
  const onHistorySaved = (response: WalletHistoryResponse) => { if (rawData) setSavedAlertHistory(old => { const previous = old?.snapshot === rawData ? old.response.wallet : rawData.walletHistory?.wallet; const wallet = mergeWalletHistory({ version: 1, wallets: previous ? [previous] : [] }, { version: 1, wallets: response.wallet ? [response.wallet] : [] }).wallets[0] ?? null; return { snapshot: rawData, response: { ...response, wallet } }; }); };
  const merklMatch = useMemo(() => rawData ? applyMerklApr(rawData, rewards) : null, [rawData, rewards]);
  const fullData = merklMatch?.portfolio ?? null;
  const data = useMemo(() => fullData ? { ...fullData, protocols: overviewProtocols(fullData.protocols) } : null, [fullData]);
  const excludedCount = fullData?.protocols.reduce((n, p) => n + p.positions.filter(position => badDebtReasons(p.id, position).length > 0).length, 0) ?? 0;
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (activeSection !== 'recommendations' || !rawData || demo) return;
    if (marketSearch?.snapshot === rawData && marketSearch.revision === marketRetry) return;
    const targets = comparisonTargets(recommendationPositions(rawData.protocols, networkNames[portfolioNetwork(rawData.chain)])).slice(0, 40);
    if (!targets.length) { setSearchingMarkets(false); setMarketSearchError('No verified token contract addresses are available for this search.'); return; }
    const request = new AbortController();
    setSearchingMarkets(true); setMarketSearchError(''); setMarketSearch(null);
    void (async () => {
      try {
        const response = await fetch(apiUrl('/api/recommendations'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targets }), signal: request.signal });
        if (!response.ok) throw new Error('Market search is unavailable. Refresh alternative rates to retry.');
        const result: MarketSearch = await response.json();
        if (!Array.isArray(result.alternatives) || !Array.isArray(result.coverage)) throw new Error('Market search returned an unreadable result.');
        if (!request.signal.aborted) setMarketSearch({ snapshot: rawData, revision: marketRetry, result });
      } catch { if (!request.signal.aborted) setMarketSearchError('Market search is unavailable. Refresh alternative rates to retry.'); }
      finally { if (!request.signal.aborted) setSearchingMarkets(false); }
    })();
    return () => request.abort();
  }, [activeSection, rawData, demo, marketRetry]);

  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const nameLookup = useRef<AbortController | null>(null);
  const [walletName, setWalletName] = useState<{ name: string; address: string } | null>(null);
  useEffect(() => {
    const next = walletRouteSearch(window.location.search, { wallet: routeWallet, section: activeSection, tokens: customTokens });
    if (next !== window.location.search) window.history.replaceState(window.history.state, '', `${window.location.pathname}${next}${window.location.hash}`);
  }, [routeWallet, activeSection, customTokens]);
  // One Analytics page view per opened section, sent after the address above is updated (the wallet is stripped).
  useEffect(() => { trackPageView(`DeFiMon · ${sectionNames[activeSection]}`); }, [activeSection]);
  useEffect(() => {
    if (initialRoute.wallet) void searchWallet(initialRoute.wallet, initialRoute.tokens);
    return () => { controller.current?.abort(); nameLookup.current?.abort(); };
    // Restore the wallet from the page address once, on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function search(event?: React.FormEvent) {
    event?.preventDefault();
    const wanted = input.trim();
    if (!isWalletAddress(wanted) && !isWalletName(wanted)) { setError('Enter a valid wallet address (0x followed by 40 letters and numbers) or an ENS name such as vitalik.eth.'); return; }
    await searchWallet(wanted);
  }

  function addToken(event: React.FormEvent) {
    event.preventDefault();
    const address = tokenInput.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(address) || /^0x0{40}$/.test(address)) { setTokenError('Enter the token contract address, starting with 0x.'); return; }
    if (customTokens.some(t => t.network === tokenNetwork && t.address === address)) { setTokenError('That token is already added for this network.'); return; }
    if (customTokens.length >= 20) { setTokenError('You can add up to 20 token contracts.'); return; }
    const next = [...customTokens, { network: tokenNetwork, address }];
    setCustomTokens(next); setTokenInput(''); setTokenError('');
    if (data && !demo) void searchAddress(data.address, next);
  }
  function showExample() { setRouteWallet(null); setCopyStatus(''); controller.current?.abort(); nameLookup.current?.abort(); setLoading(false); setData(combinedExample); setRewardsLoading(false); setRewards({ ...merklExample, updatedAt: new Date().toISOString() }); setDemo(true); setError(''); }
  const { pricedPositions, missingValuations, missingWalletValues, supplied, borrowed, checked, hasKnownTotals, liquidity, rewardBalances, netPortfolioValue, totalInterest, hasLiquidityPositions, partialApr, missingReaders, partialCoverage } = portfolioTotals(data, rewards);
  const rows = useMemo(() => data ? positionRows(data.protocols, networkNames[portfolioNetwork(data.chain)]) : [], [data]);
  const readingWallet = <><div className="loading" role="status"><span className="spinner" />Reading current positions and protocol prices…</div><div className="loading-skeletons" aria-hidden="true">{[0,1,2,3].map(i => <div key={i}><span /><strong /><span /></div>)}</div></>;
  const loadedName = data && !demo && walletName?.address.toLowerCase() === data.address.toLowerCase() ? walletName.name : null;
  return <AppShell active={activeSection} onSection={setActiveSection} toolbar={<section className="search-panel" aria-label="Wallet lookup">{liveApiMissing && <p className="notice" role="status">{liveApiMessage}</p>}<form onSubmit={search}><label htmlFor="address">Wallet address</label><div className="search-row"><span className="search-icon" aria-hidden="true">⌕</span><input id="address" name="address" value={input} onChange={e => setInput(e.target.value)} placeholder="0x… or name.eth" autoCapitalize="none" autoComplete="off" spellCheck={false} aria-describedby={error ? 'search-error' : undefined} /><button disabled={loading} type="submit">{loading ? 'Reading all networks…' : 'Check wallet'}<span aria-hidden="true"> <Arrow /></span></button></div></form>{data && !demo && <button type="button" className="secondary toolbar-refresh" onClick={() => { setInput(loadedName ?? data.address); void searchAddress(data.address); }}>Refresh</button>}<div className="toolbar-context" aria-live="polite"><strong>{loading ? 'Checking' : !data ? error ? 'Unavailable' : 'No wallet loaded' : demo ? 'Illustrative example' : partialCoverage ? 'Partial coverage' : 'Checked'}</strong>{data && <small>{demo ? 'Fictional balances and rates' : `${checked}/${data.protocols.length} protocol readers · ${new Date(data.updatedAt).toLocaleTimeString()}`}</small>}</div>{data && <button type="button" className="text-button" onClick={() => { setActiveSection('overview'); requestAnimationFrame(() => { const el = document.getElementById('data-details') as HTMLDetailsElement | null; if(el) { el.open = true; el.scrollIntoView({block:'start'}); } }); }}>Data details</button>}{error && <p id="search-error" role="alert" className="error">{error}</p>}</section>}>
    {!data && !loading && <section className="institutional-welcome">{activeSection === 'simple' ? <><h2>Your DeFi money in plain words.</h2><p className="simple-note">{simpleViewNote} Enter a wallet address or ENS name above to see yours.</p></> : <><h2>A clear view of your on-chain portfolio.</h2><p>Inspect equity, estimated income, debt exposure and native liquidation risk across supported networks.</p></>}<p>Ethereum · Plasma · Arbitrum · Base · Binance Smart Chain · Arc · Monad · Avalanche · HyperEVM · Robinhood Chain · Polygon · Optimism</p><div className="search-help"><span id="address-help">Checks Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Arc, Monad, Avalanche, HyperEVM, Robinhood Chain, Polygon and Optimism together. Enter an address or an ENS name such as vitalik.eth.</span></div></section>}
    <div className="lookup-disclosures"><button className="text-button" onClick={showExample}>Explore an example <Arrow /></button><p className="privacy">Read-only · No wallet connection · Public Cookbook snapshots</p>
    <p className="cookbook-disclosure">Wallet checks save qualifying lending positions with Health factor above 1 and APR above {cookbookMinimumAprPercent}% ({cookbookSavingsEthMinimumAprPercent}% for Savings ETH supply with ETH borrow, {cookbookSavingsBtcMinimumAprPercent}% for Savings BTC supply with BTC borrow) to the public Cookbook, including their source wallet and snapshot time.</p><details className="custom-tokens"><summary>Advanced · Add another token</summary><p>Common tokens are checked automatically. Add a token contract to check others on a supported network.</p><form className="token-form" onSubmit={addToken}><label>Token network<select value={tokenNetwork} onChange={e => setTokenNetwork(e.target.value as NetworkId)}>{networkOrder.map(network => <option key={network} value={network}>{networkNames[network]}</option>)}</select></label><label>Token contract address<input value={tokenInput} onChange={e => setTokenInput(e.target.value)} placeholder="0x…" spellCheck={false} /></label><button type="submit">Add token</button></form>{tokenError && <p className="error" role="alert">{tokenError}</p>}{customTokens.map(token => <div className="added-token" key={`${token.network}:${token.address}`}><span>{networkNames[token.network]} · {token.address.slice(0, 8)}…{token.address.slice(-6)}</span><button type="button" onClick={() => { const next = customTokens.filter(t => t !== token); setCustomTokens(next); if (data && !demo) void searchAddress(data.address, next); }}>Remove</button></div>)}</details></div>
    {data && <div className="loaded-wallet-context"><span>{demo ? 'Illustrative example — fictional balances and rates' : `Loaded wallet: ${loadedName ? `${loadedName} (${data.address})` : data.address}`}</span>{!demo && <button type="button" className="text-button" onClick={() => { void navigator.clipboard?.writeText(data.address).then(() => setCopyStatus('Address copied'), () => setCopyStatus('Copy unavailable')); }}>Copy address</button>}<span role="status">{copyStatus}</span>{!demo && ![data.address.toLowerCase(), loadedName].includes(input.trim().toLowerCase()) && <small>The input differs from the loaded wallet. Check wallet to load that one.</small>}</div>}
    <div className="dashboard-content"><div id="simple-view-panel" hidden={activeSection !== 'simple'}>{activeSection === 'simple' && <SectionBoundary name="Simple view"><React.Suspense fallback={<p role="status">Loading Simple view…</p>}>{data ? <SimpleView portfolio={data} netValue={netPortfolioValue} interest={totalInterest} demo={demo} settled={!rewardsLoading} onSection={setActiveSection} /> : loading ? readingWallet : <ProtocolIcons />}</React.Suspense></SectionBoundary>}</div><div id="wallet-overview-panel" hidden={activeSection !== 'overview'}>
    {loading && readingWallet}
    {data ? <section className="results" aria-label="Wallet results">
      <div className="notice" role="status">{demo ? 'Example only — all balances, prices, and risks below are fictional. Search your wallet for real data.' : `Coverage: ${checked} of ${data.protocols.length} protocol readers completed on ${data.chain}; partially checked results are labeled below. Totals cover only the priced wallet tokens and markets successfully checked below; they are not your complete wallet balance.${missingValuations ? ` Dollar totals exclude ${missingValuations} positions with unknown values.` : ''}${missingWalletValues ? ` Wallet totals exclude ${missingWalletValues} unpriced or unreadable token amounts.` : ''}`}</div>
      {!demo && (rewardsLoading || rewards?.aprStatus === 'error' || rewards?.aprStatus === 'partial' || !!merklMatch?.unapplied.length) && <div className="notice merkl-apr-notice">{rewardsLoading ? 'Merkl APR lookup is loading. Rates and monthly NPL currently exclude Merkl incentives.' : rewards?.aprMessage ?? 'Some Merkl campaigns could not be matched safely. Only verified matches are included in rates and monthly NPL; see Merkl reward details below.'}</div>}
      {excludedCount > 0 && <p className="notice">{excludedCount} bad debt position{excludedCount === 1 ? ' is' : 's are'} excluded from these totals and Recommendations. <button className="text-button" onClick={() => setActiveSection('risk')}>View risk assessment</button></p>}
      <PortfolioSummary wallet={demo || !data ? undefined : data.address} net={netPortfolioValue} supplied={hasKnownTotals && (pricedPositions.length > 0 || !missingValuations) ? supplied : null} borrowed={hasKnownTotals && (pricedPositions.length > 0 || !missingValuations) ? borrowed : null} npl={totalInterest?.nplUsd ?? null} apr={annualizedNplApr(totalInterest?.nplUsd ?? null, netPortfolioValue)} partial={partialApr} netPartial={partialCoverage} rows={rows} excluded={excludedCount} missingReaders={missingReaders} netDetails={<><small>Wallet tokens + supplied assets + Uniswap liquidity and fees + Hyperliquid + Merkl rewards − debt</small><small>{rewardsLoading ? 'Checking Merkl reward balances…' : !rewardBalances.hasKnown && rewardBalances.partial ? 'Merkl reward value is unavailable' : `Merkl${rewardBalances.partial ? ' · known values only' : ''}: Unclaimed ${money(rewardBalances.unclaimedUsd)} · Pending ${money(rewardBalances.pendingUsd)}`}{!rewardsLoading && rewardBalances.partial && '. Additional reward value is unknown.'}</small></>} incomeDetails={<><small>{totalInterest?.partial ? 'Known earned: ' : 'Earned: '}{monthlyMoney(totalInterest?.earnedUsd ?? null)} · {totalInterest?.partial ? 'Known paid: ' : 'Paid: '}{monthlyMoney(totalInterest?.paidUsd ?? null)}</small><small>{demo && 'Illustrative example · '}Estimated monthly earned yield − interest paid, including interest-bearing wallet tokens.{totalInterest?.nplUsd === null ? ' No active interest amount could be verified. See the incomplete checks below.' : totalInterest?.partial ? ' Partial estimate: only readable income and costs are included. Unknown components are excluded; actual totals may differ.' : ' Assumes unchanged balances, rates and USD prices.'}</small></>} aprDetails={<><small>{partialApr ? 'Known monthly NPL' : 'Total monthly NPL'} × 12 ÷ displayed Net value</small><small>{netPortfolioValue !== null && netPortfolioValue < 0 ? 'Signed ratio · negative Net value. ' : ''}Checked assets only.{partialApr ? ' Partial coverage.' : ''}{hasLiquidityPositions && ' Future Uniswap fee income is excluded.'}</small></>} />
      <div className="analytics-grid"><ExposureBreakdown net={netPortfolioValue} debt={hasKnownTotals && (pricedPositions.length > 0 || !missingValuations) ? borrowed : null} earned={totalInterest?.earnedUsd ?? null} paid={totalInterest?.paidUsd ?? null} npl={totalInterest?.nplUsd ?? null} partial={partialCoverage} /><NetworksBreakdown portfolio={data} rewards={rewards} partial={partialCoverage} /></div>
      <RiskWatch rows={rows} excluded={excludedCount} missingReaders={missingReaders} onRisk={() => setActiveSection('risk')} />
      <DataQuality portfolio={data} rewards={rewards} />
      {totalInterest && (totalInterest.issues.length > 0 || totalInterest.nplUsd === null) && <section className="notice interest-issues" aria-label="Missing interest data"><strong>{totalInterest.nplUsd === null ? 'NPL and APR could not be calculated' : 'Partial NPL and APR: incomplete checks'}</strong><p>The summary includes the income and borrowing costs that could be verified. Unknown balances, rates, prices and unreadable holdings are excluded. Partial APR uses the known monthly NPL × 12 ÷ the displayed Net value. The complete result may differ when missing data becomes available.</p><ul>{totalInterest.issues.map((issue, index) => <li key={index}><strong>{[issue.protocol, issue.chain, issue.position, issue.asset].filter(Boolean).join(' · ')}</strong>: {issue.reason}</li>)}</ul><p>Refresh to retry the listed checks.</p></section>}
      {liquidity.partial && <p className="notice">Uniswap coverage is partial. Net value includes only fully valued liquidity positions and fees; unchecked or unpriced positions are excluded.</p>}
      {data.walletHistory && !data.walletHistory.persistence.synced && data.walletHistory.persistence.message && <p className="notice wallet-history-message">{data.walletHistory.persistence.message}</p>}{data.protocols.some(p => p.id === 'morpho') && <p className="morpho-network-note">Morpho vaults are checked on Ethereum, Arbitrum, Base, Arc, Monad, Avalanche, HyperEVM, Robinhood Chain, Polygon and Optimism. Plasma and Binance Smart Chain discovery are unsupported by Morpho’s API. V1 creator records and current V1/V2 owner and curator roles are included; V2 creator history is not exposed by the lookup service.</p>}<PositionsTable rows={rows} wallet={data.address} renderDetail={row => <article className={`protocol ${row.protocol.id}`}>{['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(row.protocol.id) && isMorphoDepositPosition(row.position) ? <MorphoVaultView protocol={row.protocol.id} position={row.position} chain={row.chain} /> : <PositionView position={row.position} protocol={row.protocol.id} chain={row.chain} fluid={row.protocol.id === 'fluid'} lookupSnapshot={rawData!} wallet={demo ? undefined : rawData!} />}</article>} renderProtocol={() => <ProtocolOverview protocols={data.protocols} chain={data.chain} lookupSnapshot={rawData!} wallet={demo ? undefined : rawData!} />} coverage={<><section aria-label="Incomplete market discovery">{data.protocols.filter(p => p.status !== 'ok' || p.balanceDiscoveryComplete === false).map(p => <div key={`${p.id}:${p.chain}`} className="coverage-source"><strong>{p.name} · {p.chain ?? data.chain} · {p.status}</strong><p>{p.coverage} {p.message}</p></div>)}</section><ProtocolOverview protocols={orderOverviewMarkets(data.protocols).zeroSupply} chain={data.chain} lookupSnapshot={rawData!} wallet={demo ? undefined : rawData!} /></>} />
      <UniswapView results={data.uniswap} wallet={data.address} />
      <HyperliquidView result={data.hyperliquid} />
      <RyskView results={data.rysk} alerts={(savedAlertHistory?.snapshot === rawData ? savedAlertHistory?.response.wallet : data.walletHistory?.wallet)?.alerts} onSaved={onHistorySaved} />
      <PendleView wallets={data.wallets ?? []} />
      {!!data.wallets?.length && <section className="wallet-section" aria-label="Wallet tokens"><div className="section-label"><h2>Wallet tokens</h2><span>{networkOrder.map(network => networkNames[network]).join(' · ')}</span></div><WalletCategories wallets={data.wallets} /></section>}
    </section> : !loading && <section className="empty-state"><div className="section-label"><h2>Your DeFi, in one place</h2><span>Current state only</span></div><ProtocolTiles /><div className="welcome-note"><span aria-hidden="true"><Arrow /></span><div><h3>Start with a wallet address</h3><p>We’ll read its supported lending positions, subtract debt from supplied assets, and estimate where liquidation could begin.</p></div></div></section>}
    {(rewardsLoading || rewards) && <MerklRewardsView result={rewards} loading={rewardsLoading} demo={demo} matches={merklMatch?.matches} unapplied={merklMatch?.unapplied} />}
    </div><div id="history-panel" hidden={activeSection !== 'history'}>{activeSection === 'history' && <SectionBoundary name="History"><React.Suspense fallback={<p role="status">Loading History…</p>}><History address={rawData && !demo ? rawData.address : null} demo={demo} loading={loading} schedule={(savedAlertHistory?.snapshot === rawData ? savedAlertHistory?.response.wallet : rawData?.walletHistory?.wallet)?.historySchedule} onSaved={onHistorySaved} /></React.Suspense></SectionBoundary>}</div><div id="alerts-panel" hidden={activeSection !== 'alerts'}>{activeSection === 'alerts' && <Alerts portfolio={data} sourcePortfolio={fullData} savedWallet={savedAlertHistory?.snapshot === rawData ? savedAlertHistory.response.wallet : rawData?.walletHistory?.wallet} persistence={savedAlertHistory?.snapshot === rawData ? savedAlertHistory.response.persistence : rawData?.walletHistory?.persistence} snapshot={rawData} demo={demo} loading={loading} onSaved={onHistorySaved} renderPosition={({ position, protocol, chain }) => ['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(protocol.id) && isMorphoDepositPosition(position) ? <MorphoVaultView position={position} protocol={protocol.id} chain={chain} /> : <PositionView position={position} protocol={protocol.id} chain={chain} fluid={protocol.id === 'fluid'} lookupSnapshot={rawData!} wallet={demo ? undefined : rawData!} />} />}</div><div id="net-position-panel" hidden={activeSection !== 'net-position'}>{activeSection === 'net-position' && <SectionBoundary name="Net position"><React.Suspense fallback={<p role="status">Loading Net position…</p>}><NetPosition portfolio={data} loading={loading} /></React.Suspense></SectionBoundary>}</div><div id="recommendations-panel" hidden={activeSection !== 'recommendations'}>{activeSection === 'recommendations' && <Recommendations portfolio={data} demo={demo} loading={loading} search={marketSearch?.snapshot === rawData ? marketSearch.result : null} searching={searchingMarkets} searchError={marketSearchError} retry={() => setMarketRetry(n => n + 1)} />}</div><div id="cookbook-panel" hidden={activeSection !== 'cookbook'}>{activeSection === 'cookbook' && <SectionBoundary name="Cookbook"><React.Suspense fallback={<p role="status">Loading Cookbook…</p>}><Cookbook revision={rawData} renderPosition={(entry, snapshot) => ['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(entry.protocolId) && isMorphoDepositPosition(entry.position) ? <MorphoVaultView protocol={entry.protocolId} position={entry.position} chain={entry.chain} /> : <PositionView position={entry.position} protocol={entry.protocolId} chain={entry.chain} fluid={entry.protocolId === 'fluid'} lookupSnapshot={snapshot} />} /></React.Suspense></SectionBoundary>}</div><div id="market-discovery-panel" hidden={activeSection !== 'discovery'}>{activeSection === 'discovery' && <SectionBoundary name="Market discovery"><React.Suspense fallback={<p role="status">Loading Market discovery…</p>}><MarketDiscovery renderPosition={(entry, market) => entry.position && entry.snapshot ? <PositionView position={entry.position} protocol={entry.snapshot.protocols[0].id} chain={networkNames[market.network]} fluid={entry.snapshot.protocols[0].id === 'fluid'} lookupSnapshot={entry.snapshot} /> : null} /></React.Suspense></SectionBoundary>}</div><div id="savings-stablecoins-panel" hidden={activeSection !== 'savings'}>{activeSection === 'savings' && <SectionBoundary name="Savings stablecoins"><React.Suspense fallback={<p role="status">Loading Savings stablecoins…</p>}><SavingsStablecoins /></React.Suspense></SectionBoundary>}</div><div id="pegged-assets-panel" hidden={activeSection !== 'pegged'}>{activeSection === 'pegged' && <SectionBoundary name="Pegged assets"><React.Suspense fallback={<p role="status">Loading Pegged assets…</p>}><PeggedAssets /></React.Suspense></SectionBoundary>}</div><div id="risk-assessment-panel" hidden={activeSection !== 'risk'}>{activeSection === 'risk' && <RiskAssessmentView portfolio={fullData} overview={data} netValue={netPortfolioValue} loading={loading} demo={demo} />}</div></div>
  </AppShell>;
  /** A name is looked up first. The wallet on screen stays until its address is known. */
  async function searchWallet(wanted: string, watchedTokens = customTokens) {
    if (isWalletAddress(wanted)) return searchAddress(wanted, watchedTokens);
    nameLookup.current?.abort(); const lookup = new AbortController(); nameLookup.current = lookup;
    setLoading(true); setError('');
    try {
      const response = await fetch(apiUrl(`/api/ens/${encodeURIComponent(wanted)}`), { signal: lookup.signal });
      const found = await response.json().catch(() => null) as { name?: unknown; address?: unknown; error?: unknown } | null;
      if (!response.ok) throw new Error(typeof found?.error === 'string' ? found.error : 'Wallet names could not be looked up. Enter the wallet address.');
      if (typeof found?.name !== 'string' || typeof found.address !== 'string' || !isWalletAddress(found.address)) throw new Error('Wallet names could not be looked up. Enter the wallet address.');
      if (lookup.signal.aborted) return;
      const { name, address } = found as { name: string; address: string };
      setWalletName({ name, address }); setInput(current => current.trim() === wanted ? name : current);
      await searchAddress(address, watchedTokens);
    } catch (e) {
      if (!lookup.signal.aborted) { setError(e instanceof Error ? e.message : 'Wallet names could not be looked up. Enter the wallet address.'); setLoading(false); }
    }
  }
  async function searchAddress(address: string, watchedTokens = customTokens) {
    // Refresh the displayed wallet even if the search input has been edited.
    nameLookup.current?.abort(); controller.current?.abort(); const request = new AbortController(); controller.current = request;
    setRouteWallet(address); setCopyStatus(''); setLoading(true); setError(''); setData(null); setDemo(false); setRewards(null); setRewardsLoading(true);
    const rewardsLookup = (async () => {
      try {
        const response = await fetch(apiUrl(`/api/rewards/${address}`), { signal: request.signal });
        if (!response.ok) throw new Error('Rewards lookup unavailable');
        const body: MerklRewards = await response.json();
        if (body.address.toLowerCase() !== address.toLowerCase() || !Array.isArray(body.networks)) throw new Error('Unexpected rewards response');
        if (!request.signal.aborted) setRewards(body);
      } catch {
        if (!request.signal.aborted) setRewards({ address, updatedAt: new Date().toISOString(), status: 'error', aprStatus: 'error', aprMessage: 'Merkl APR lookup is unavailable. Rates and monthly NPL exclude unverified Merkl incentives.', networks: [], message: 'Merkl rewards are unavailable. Check access to api.merkl.xyz and refresh. Reward balances are unknown.' });
      } finally { if (!request.signal.aborted) setRewardsLoading(false); }
    })();
    const query = new URLSearchParams({ chain: 'all', initiator: 'user' });
    if (watchedTokens.length) query.set('tokens', watchedTokens.map(t => `${t.network}:${t.address}`).join(','));
    try { const response = await fetch(apiUrl(`/api/portfolio/${address}?${query}`), { signal: request.signal }); const body = await response.json(); if (!response.ok) throw new Error(body.error || 'Refresh failed.'); if (!request.signal.aborted) setData(body); }
    catch (e) { if (!request.signal.aborted) setError(e instanceof Error ? e.message : 'Refresh failed.'); }
    finally { if (!request.signal.aborted) setLoading(false); }
    await rewardsLookup;
  }
}
const vaultPage = new URLSearchParams(window.location.search).get('page') === 'morpho-vault';
// Hidden page /protocols (not in the navigation): protocols DeFiMon does not support, from every rebuilt wallet.
const protocolsPage = /^protocols\/?$/.test(window.location.pathname.slice(import.meta.env.BASE_URL.length));
if (initAnalytics() && vaultPage) trackPageView('DeFiMon · Morpho vault');
createRoot(document.getElementById('root')!).render(<React.StrictMode><SafetyScoreProvider>{protocolsPage ? <SectionBoundary name="Protocols page"><React.Suspense fallback={<main><p role="status">Loading…</p></main>}><ProtocolsPage /></React.Suspense></SectionBoundary> : vaultPage ? <SectionBoundary name="Morpho vault page"><React.Suspense fallback={<main><p role="status">Loading vault…</p></main>}><MorphoVaultPage /></React.Suspense></SectionBoundary> : <App />}<ConsentBanner /></SafetyScoreProvider></React.StrictMode>);
