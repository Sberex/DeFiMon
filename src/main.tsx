import { UsdPrice } from './UsdPrice';
import { rateNetworkExplorers } from './networks';
import { MorphoVaultLink } from './MorphoVaultLink';
import { ExchangesView } from './Exchanges';
import { HyperliquidView } from './Hyperliquid';
import { RyskView } from './Rysk';
import { PoolDetail, PoolsView } from './Pools';
import { YieldbasisPosition, YieldbasisView } from './Yieldbasis';
import { isYieldbasis } from './yieldbasis';
import { SharePosition, SharesView } from './Shares';
import { isShares } from './shares';
import { Arrow } from './Arrow';
import { allPools } from './uniswap';
import { NetworksBreakdown } from './NetworksBreakdown';
import { AssetName, SafetyScoreProvider } from './SafetyScore';
import { cookbookMinimumAprPercent, cookbookSavingsBtcMinimumAprPercent, cookbookSavingsEthMinimumAprPercent, lendingLimits, marketSearch as marketSearchSettings } from './app-config';
import { Alerts } from './Alerts';
import { MARKET_OUTLOOK } from './market-report';
import { ReportNotice } from './ReportNotice';
import { ReportOffer } from './ReportOffer';
import { OwnerBar, PrivatePage, PrivateWallet, SignedIn } from './SignIn';
import { nameFetch, useOwner, walletFetch } from './sign-in';
import { savedManualPrices, parseManualPriceInput, mergeWalletHistory, type WalletHistoryResponse } from './wallet-history';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { InterestRate, IntrinsicRate, MerklAprQuote, MerklRewards, ChainName, NetworkId, Portfolio, Position, ProtocolResult, WalletBalances } from './types';
import { assetMonthlyInterest, positionMonthlyInterest, protocolMonthlyInterest, supplyApr, borrowApr, almostNoOwnMoney, annualizedNplApr, positionApr } from './monthly-interest';
import { networkNames, networkOrder, combinedNetworkName, portfolioNetwork, networkExplorers } from './networks';
import { orderOverviewMarkets } from './overview-order';
import { badDebtReasons, overviewProtocols } from './risk-assessment';
import { coveredText, failedDeposit } from './covered-part';
import { termText } from './fixed-term';
import { debtLimitText } from './treasury-loan';
import { poolLossText } from './pool-loss';
import { notPaidOut } from './lender-rewards';
import { marketHealthText } from './market-health';
import { tradingTotal } from './pool-trading';
import { limitsOf, limitsText, outlookFacts, raisedText } from './risk-outlook';
import { isLocked, isMorphoDepositPosition, recommendationPositions, type RecommendationPosition } from './recommendations';
import { PositionChange, RewardParts, wholeMoney } from './MarketRewards';
import { availableToBorrow, betterAlternatives, betterOf, comparisonId, comparisonTargets, groupByFit, leftOutMarkets, type MarketSearch } from './market-comparison';
import { LoanRateHow, monthText, RateAfterDeposit, RateAfterLoan } from './LoanRate';
import { loanWarnings } from './loan-rate';
import { collateralAssets, liquidationScenario, calculateLiquidation, protocolRiskPrice } from './liquidation';
import { PendleView } from './Pendle';
import { MerklRewardsView } from './MerklRewards';
import { applyMerklApr } from './merkl-rates';
import { merklUnknownOn } from './merkl-wallet';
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
import { positionRows, liquidityRows, shareRows, yieldbasisRows, healthFactorText, riskNames } from './components/institutional/position-rows';
import { interestBearingToken, walletTableToken, walletTableWallets, walletTokenInterest, walletCategoryInterest } from './wallet-interest';
import { positionLinks } from './position-links';
import { apiUrl, liveApiMissing, liveApiMessage } from './api';
import { SectionBoundary } from './SectionBoundary';
import { aboutWallet, isWalletAddress, isWalletName, readWalletRoute, walletRouteSearch } from './wallet-route';
import { initAnalytics, trackPageView } from './analytics';
import { countPage } from './count-page';
import { ConsentBanner } from './ConsentBanner';
import { ProtocolLogo } from './ProtocolLogo';
import { portfolioMonth, positionMonthApr } from './month-figure';
import { ProtocolIcons, ProtocolTiles, simpleViewNote } from './SupportedProtocols';
const ProtocolsPage = React.lazy(() => import('./ProtocolsPage').then(m => ({ default: m.ProtocolsPage })));
const MorphoVaultPage = React.lazy(() => import('./MorphoVaultPage').then(m => ({default:m.MorphoVaultPage})));
const AssetSafetyBreakdown = React.lazy(() => import('./AssetSafetyBreakdown').then(module => ({ default: module.AssetSafetyBreakdown })));
const RiskDetails = React.lazy(() => import('./RiskDetails').then(module => ({ default: module.RiskDetails })));
const History = React.lazy(() => import('./History').then(module => ({ default: module.History })));
const SimpleView = React.lazy(() => import('./SimpleView').then(m => ({ default: m.SimpleView })));
const NetPosition = React.lazy(() => import('./NetPosition').then(module => ({ default: module.NetPosition })));
const SavingsStablecoins = React.lazy(() => import('./SavingsStablecoins').then(module => ({ default: module.SavingsStablecoins })));
const PredictionMarkets = React.lazy(() => import('./prediction-markets/PredictionMarkets'));
const PeggedAssets = React.lazy(() => import('./PeggedAssets').then(module => ({ default: module.PeggedAssets })));
const MarketDiscovery = React.lazy(() => import('./MarketDiscovery').then(module => ({ default: module.MarketDiscovery })));
const Cookbook = React.lazy(() => import('./Cookbook').then(module => ({ default: module.Cookbook })));
const money = (value: number | null) => value === null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value);
const quantity = (value: number) => new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 }).format(value);
function RateView({ quote, active }: { quote?: InterestRate; active: boolean }) {
  if (!active) return <span className="muted">—</span>;
  if (quote?.apr == null) return <span className="muted" title={quote?.note ?? 'Current interest rate unavailable.'}>Unavailable</span>;
  return <div className="asset-rate" title={quote.note}>{quote.estimated ? '≈ ' : ''}{(quote.apr * 100).toFixed(2)}%{quote.impliedApy !== undefined && <small title="Pendle’s own number, with interest on interest">Implied APY {(quote.impliedApy * 100).toFixed(2)}%</small>}<details className="rate-details"><summary>{quote.estimated ? 'Estimate details' : 'Rate details'}</summary><p>{quote.note}</p>{quote.pendlePt?.marketAddress && <a href={`https://app.pendle.finance/trade/markets/${quote.pendlePt.marketAddress}/swap?view=pt&chain=${quote.pendlePt.network}`} target="_blank" rel="noreferrer">View PT Implied APY ↗</a>}</details></div>;
}
function IntrinsicRateDetails({ rate }: { rate: IntrinsicRate }) {
  const source = rate.source;
  const explorer = rateNetworkExplorers[source.chain];
  return <details className="rate-details"><summary>Intrinsic yield details</summary><p>{rate.note}</p>{source.startTimestamp !== undefined && source.endTimestamp !== undefined && <p>{source.kind === 'lido' || source.kind === 'lista' ? 'Rate observations: ' : 'Oracle observations: '}{new Date(source.startTimestamp * 1000).toLocaleDateString()} – {new Date(source.endTimestamp * 1000).toLocaleDateString()}.</p>}{source.startRate !== undefined && source.endRate !== undefined && <p>On-chain rate: {quantity(source.startRate)} → {quantity(source.endRate)}.</p>}<p>Source: {source.chain} {source.label ?? 'sUSDai/USDai exchange-rate oracle'}{source.blockNumber && ` · block ${source.blockNumber}`}.</p>{source.kind === 'lido' ? <a href="https://lido.fi/" target="_blank" rel="noreferrer">View Lido staking APR ↗</a> : source.kind === 'lista' && source.url ? <a href={source.url} target="_blank" rel="noreferrer">View Lista slisBNB staking APR ↗</a> : source.kind === 'pendle' && source.url ? <a href={source.url} target="_blank" rel="noreferrer">View Pendle Implied APY ↗</a> : source.oracle && <a href={`${explorer}/address/${source.oracle}#readContract`} target="_blank" rel="noreferrer">{source.kind === 'erc4626' || source.kind === 'unavailable' ? 'View rate source' : 'View oracle'}</a>}</details>;
}
function SupplyRateView({ quote, intrinsic, merkl, active, intrinsicOnly = false }: { quote?: InterestRate; intrinsic?: IntrinsicRate; merkl?: MerklAprQuote; active: boolean; intrinsicOnly?: boolean }) {
  if (intrinsicOnly && merkl && active) return <div className="supply-components"><small>Estimated total APR</small><RateView quote={{ apr: intrinsic ? supplyApr(intrinsic, undefined, merkl) : merkl.apr, estimated: true, note: merkl.note }} active />{intrinsic && <><small>Own yield: {intrinsic.apr === null ? 'Unavailable' : `${(intrinsic.apr * 100).toFixed(2)}%`}</small><IntrinsicRateDetails rate={intrinsic} /></>}<small>Merkl: +{merkl.apr === null ? 'Unavailable' : `${(merkl.apr * 100).toFixed(2)}%`}</small><MerklRateDetails quote={merkl} /></div>;
  if (intrinsicOnly) return <div className="supply-components"><RateView quote={intrinsic} active={active} />{intrinsic && <IntrinsicRateDetails rate={intrinsic} />}</div>;
  if (!active || (!intrinsic && !merkl)) return <RateView quote={quote} active={active} />;
  const total: InterestRate = { apr: supplyApr(quote, intrinsic, merkl), estimated: true, note: 'Estimated total: base supply rate plus separately identified intrinsic yield and matched Merkl incentives. For PT collateral, the base rate is Pendle’s Implied APY as a simple yearly rate. Merkl rewards are paid separately; eligibility, prices, rates and caps can change.' };
  const percent = (value: number | null | undefined) => value == null ? 'Unavailable' : `${(value * 100).toFixed(2)}%`;
  return <div className="supply-components"><small>Estimated total APR</small><RateView quote={total} active /><small>{quote?.pendlePt ? 'PT growth' : 'Protocol'}: {percent(quote?.apr)}{quote?.impliedApy !== undefined && ` (Implied APY ${percent(quote.impliedApy)})`}</small>{merkl && <><small>Merkl: +{percent(merkl.apr)}</small><MerklRateDetails quote={merkl} /></>}{intrinsic && <><small>{intrinsic.source.kind === 'lido' ? 'Lido staking APR' : intrinsic.source.kind === 'lista' ? 'slisBNB staking APR' : 'Intrinsic (30d)'}: {percent(intrinsic.apr)}</small><IntrinsicRateDetails rate={intrinsic} /></>}</div>;
}
function MerklRateDetails({ quote }: { quote: MerklAprQuote }) {
  return <details className="rate-details"><summary>Merkl reward details</summary><p>{quote.note}</p>{quote.components.map(c => <p key={c.id}>{c.url ? <a href={c.url} target="_blank" rel="noreferrer">{c.name}</a> : c.name}: {(c.appliedApr * 100).toFixed(2)}%{Math.abs(c.appliedApr - c.listedApr) > 5e-5 && ` of ${(c.listedApr * 100).toFixed(2)}%`}. {c.note}</p>)}</details>;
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
/** The same balances at what the last 30 days really paid and charged (Manifest rule 96). */
const MonthApr = ({ apr, children }: { apr: number | null; children?: React.ReactNode }) => <small className="month-apr" title="Your balances now, at the average rates of the last 30 days. Rewards are not included.">Last 30 days: {apr === null ? 'Not known' : `≈ ${(apr * 100).toFixed(2)}%`}{children}</small>;
const netAprText = (apr: number | null) => apr === null ? 'Unavailable' : `≈ ${(apr * 100).toFixed(2)}%`;
function InterestSummary({ monthly, label, scope, partial = false }: { monthly: ReturnType<typeof protocolMonthlyInterest>; label: string; scope: string; partial?: boolean }) {
  return <section className="protocol-interest" aria-label={label}><div className="protocol-interest-totals"><p className="protocol-net-value">Net value: {money(monthly.netValueUsd)}</p><p className="protocol-net-apr" title="Monthly NPL × 12 ÷ Net value. Negative Net value produces a signed ratio.">APR: {netAprText(annualizedNplApr(monthly.nplUsd, monthly.netValueUsd))}</p><p className="protocol-monthly-npl">Monthly NPL: {monthlyMoney(monthly.nplUsd)}</p></div><p>Earned: {monthlyMoney(monthly.earnedUsd)} · Paid: {monthlyMoney(monthly.paidUsd)}</p><small>Estimated interest earned − interest paid {scope}. Balances, rates and USD prices are held fixed; no compounding. Matched Merkl rewards reduce net costs or add income; the lender still charges protocol interest.{partial && ' Coverage is partial; unchecked positions are excluded.'}</small></section>;
}
function ProtocolInterest({ result }: { result: ProtocolResult }) {
  return <InterestSummary monthly={protocolMonthlyInterest(result)} label="Protocol monthly interest" scope="for checked positions on this network" partial={result.status === 'partial'} />;
}
const signedRate = (apr: number) => `${apr < 0 ? '−' : '+'}${Math.abs(apr * 100).toFixed(2)}%`;
/** Fluid lets the coins of some loans work in a trading pool. What the trades brought stands on its own, because it is a result of the past and not a rate. */
function TradingIncomeView({ position: p }: { position: Position }) {
  const income = tradingTotal(p); if (!income) return null;
  if (income === 'unknown') return <p className="pool-trading"><strong>Trading income of the pool shares: Not known</strong><small>One share of the pool could not be read as it was 30 days ago. Monthly NPL and APR are without it.</small></p>;
  return <p className="pool-trading"><strong>Trading income of the pool shares: {monthlyMoney(income.monthlyUsd)}</strong><small>{income.sides.map(s => `${s.side === 'loan' ? 'Loan' : 'Collateral'}: ${signedRate(s.apr)} a year`).join(' · ')}, over the last {Math.round(income.days)} days. {income.monthlyUsd < 0 ? 'Below zero means that price moves in the pool cost more than its trades paid. ' : ''}Trading fees less what price moves in the pool cost, without interest. Not in Monthly NPL and APR, which go by today’s rates. It is in the yearly rate of the last 30 days.</small></p>;
}
function FluidPositionInterest({ position: p }: { position: Position }) {
  const deposit = p.id.startsWith('fluid-lending-');
  const monthly = { ...positionMonthlyInterest(p), netValueUsd: p.suppliedUsd !== null && p.debtUsd !== null ? p.suppliedUsd - p.debtUsd : null };
  return <div className="fluid-position-interest"><InterestSummary monthly={monthly} label={deposit ? 'Fluid deposit monthly interest' : 'Fluid vault monthly interest'} scope={deposit ? 'for this lending deposit only' : 'for this vault only'} /><TradingIncomeView position={p} /></div>;
}
/** A claim or a loan with an end date: the amount due and the day, beside today's value. */
const TermView = ({ position: p }: { position: Position }) => p.term ? <p className="term-view"><strong>{p.term.kind === 'claim' ? 'Lent until a fixed day' : 'Borrowed until a fixed day'}</strong><small>{termText(p)}</small></p> : null;
/** A loan that only its interest can close: the most that may be owed, and when that is reached. */
const DebtLimitView = ({ position: p }: { position: Position }) => p.debtLimit ? <p className="term-view"><strong>Closed by time, not by a price</strong><small>{debtLimitText(p)}</small></p> : null;
function PositionHeading({ position: p, protocol, chain }: { position: Position; protocol: string; chain: ChainName }) {
  const failed = failedDeposit(p) && (!p.debtUsd || p.riskAssessment?.reasons.length === 0);
  const links = positionLinks(protocol, chain, p);
  return <div className="position-title"><div className="position-identity"><h3>{links.length ? <a href={links[0].url} target="_blank" rel="noreferrer">{p.label} <Arrow /></a> : p.label}</h3>{links.length > 0 && <div className="position-market-links">{links.map(link => <p key={link.address}><span>{link.label}: </span><a href={link.url} target="_blank" rel="noreferrer"><code>{link.address}</code> <Arrow /></a></p>)}</div>}</div><span className={`risk ${p.riskAssessment || failed ? 'high' : p.risk}`}>{failed ? 'Not paid back in full' : p.riskAssessment ? 'Bad debt' : riskNames[p.risk]}</span></div>;
}
function MorphoVaultContext({ position: p, protocol = 'morpho', chain }: { position: Position; protocol?: string; chain: ChainName }) {
  if (!p.vault) return null;
  const token = p.assets[0];
  const names = { creator: 'Creator', curator: 'Curator', owner: 'Owner' };
  return <section className="vault-context" aria-label={protocol === 'lista' ? 'Lista DAO vault information' : 'Morpho vault information'}><div className="vault-context-top"><div>{p.vault.roles.length > 0 && <p className="vault-roles">Your roles: {p.vault.roles.map(r => `${names[r.role]}${r.source === 'api' ? ' (API record)' : ''}`).join(' · ')}</p>}<p>Vault assets · all depositors: {p.vault.totalAssets === null ? 'Unavailable' : `${quantity(p.vault.totalAssets)} ${token?.symbol ?? ''}`} · {money(p.vault.totalAssetsUsd)}</p></div>{protocol === 'morpho' && <MorphoVaultLink network={portfolioNetwork(chain)} vault={p.vault.address}/>}</div><small>Only your own vault shares are counted in Supplied and portfolio totals, including monthly interest. Vault-wide assets are shown for context.</small>{token && token.supplied === 0 && <div>Your supplied balance is zero. Vault lending APR: <RateView quote={token.supplyRate} active /></div>}</section>;
}
function MorphoVaultView({ position: p, chain, protocol = 'morpho' }: { position: Position; chain: ChainName; protocol?: string }) {
  const monthly = positionMonthlyInterest(p);
  return <div className="position morpho-vault-position">
    <PositionHeading position={p} protocol={protocol} chain={chain} />
    {failedDeposit(p) && <p className="notice">{coveredText(p)}</p>}
    <TermView position={p} />
    <div className="position-stats vault-stats"><div><span>Supplied</span><strong>{money(p.suppliedUsd)}</strong></div><div><span title="Annualized interest earned on your own deposited assets">APR ⓘ</span><strong>{netAprText(annualizedNplApr(monthly.earnedUsd, p.suppliedUsd))}</strong><MonthApr apr={positionMonthApr(p)} /></div><div><span>Monthly interest earned</span><strong>{monthlyMoney(monthly.earnedUsd)}</strong></div></div>
    {p.vault && <MorphoVaultContext position={p} protocol={protocol} chain={chain} />}
    {protocol === 'morpho' && !p.vault && p.id.startsWith('morpho-vault-') && <MorphoVaultLink network={portfolioNetwork(chain)} vault={p.marketAddress??p.id.slice('morpho-vault-'.length)}/>}
    {p.morphoMarket?.supplyOnly && <section className="vault-context" aria-label={protocol === 'lista' ? 'Lista DAO market deposit information' : 'Morpho market deposit information'}><p>Direct lending deposit: {p.morphoMarket.loanAsset.symbol}</p><p>Market collateral: {p.morphoMarket.collateralAsset?.symbol ?? 'None'}</p><small>The market collateral belongs to borrowers. Your supplied balance is the loan token; you have no collateral or borrowing here. This is a direct market deposit, not a curated vault.</small></section>}
    <p className="table-scroll-hint">Swipe to see monthly interest <Arrow /></p><div className="table-wrap"><table><caption className="sr-only">Your deposited assets and interest for {p.label}</caption><thead><tr><th>Asset</th><th>Supplied</th><th title="Protocol supply APR plus separately labeled intrinsic yield and matched Merkl incentives">Supply APR</th><th>Current price</th><th title="Your supplied token balance × Supply APR ÷ 12; USD value uses the current token price">Monthly interest earned</th></tr></thead><tbody>{p.assets.map(a => <tr key={a.address || a.symbol}><td><strong><AssetName symbol={a.symbol} address={a.address} chain={chain} /></strong></td><td>{quantity(a.supplied)}</td><td><SupplyRateView quote={a.supplyRate} intrinsic={a.intrinsicSupplyRate} merkl={a.merklSupplyRate} active={a.supplied > 0} /></td><td><UsdPrice value={a.priceUsd} source={a.usdPriceSource} /></td><td><MonthlyAssetInterest asset={a} side="earned" showZero /></td></tr>)}</tbody></table></div>
    <p className="vault-interest-note">Your supplied balance × Supply APR ÷ 12. {p.riskAssessment && !p.covered?.part ? 'Excluded from overview totals and Total NPL.' : 'The USD amount is included once in Total NPL.'} Assumes unchanged balances, rates and prices.</p>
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
  const netApr = positionApr(p, monthly.nplUsd), noOwn = almostNoOwnMoney(p);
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
      const response = await walletFetch(wallet.address, `/api/wallet-history/${wallet.address}/liquidation-prices`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      if (!response.ok) throw new Error();
      const result: WalletHistoryResponse = await response.json();
      if (result.wallet?.address.toLowerCase() !== wallet.address.toLowerCase() || !result.persistence) throw new Error();
      setSaveMessage(result.persistence.synced ? 'Collateral price assumptions saved.' : result.persistence.message ?? 'Saved on this server; GitHub sync is pending.');
    } catch { setSaveMessage('Collateral price assumptions could not be saved. Your calculation is still available; press Calculate to retry.'); }
    finally { setSaving(false); }
  }
  return <div className="position">
    <PositionHeading position={p} protocol={protocol} chain={chain} />
    {failedDeposit(p) && <p className="notice">{coveredText(p)}</p>}
    <TermView position={p} /><DebtLimitView position={p} />
    {[...p.assets.map(poolLossText), ...(p.riskAssessment ? [] : [raisedText(p), marketHealthText(p)])].filter(Boolean).map(text => <p key={text} className="notice">{text}</p>)}
    <div className="position-stats"><div><span>Supplied</span><strong>{money(p.suppliedUsd)}</strong></div><div><span>Borrowed</span><strong>{money(p.debtUsd)}</strong></div><div><span>Net value</span><strong>{money(netValue)}</strong></div><div className="position-monthly-npl"><span title="Estimated monthly interest earned minus interest paid, including matched Merkl incentives and intrinsic yield.">Monthly NPL</span><strong>{monthly.nplUsd === null ? 'Unavailable' : `≈ ${money(monthly.nplUsd)}`}</strong></div><div className="position-net-apr"><span title="Monthly NPL × 12 ÷ Net value. Includes matched Merkl incentives and intrinsic yield used in NPL.">APR ⓘ</span><strong>{noOwn ? 'Not meaningful' : netAprText(netApr)}</strong>{noOwn ? <small>Almost no own money</small> : <MonthApr apr={positionMonthApr(p)} />}</div><div><span title="Collateral adjusted for liquidation rules, divided by debt. Around 1 means liquidation can begin.">Health factor ⓘ</span><strong>{p.healthFactor === null ? '—' : healthFactorText(p.healthFactor)}</strong></div></div>
    {p.vault && <MorphoVaultContext position={p} protocol={protocol} chain={chain} />}
    {fluid && <FluidPositionInterest position={p} />}
    {p.healthFactor !== null && p.risk !== 'no-debt' && <div className="health-track" aria-hidden="true"><span style={{ left: `${Math.min(96, Math.max(2, ((p.healthFactor ?? 1) - .8) / 2.2 * 100))}%` }} /></div>}
    {p.assets.some(a => a.usdPriceSource) && <p className="wallet-coverage">USD balances and income use the price source named beside each price. Health factor and liquidation boundaries use the protocol’s risk oracles, which can differ from reporting prices.</p>}
    <p className="table-scroll-hint">Swipe the table to see rates, liquidation prices and monthly interest <Arrow /></p><div className="table-wrap"><table><caption className="sr-only">Assets and liquidation estimates for {p.label}</caption><thead><tr><th>Asset</th><th>Supplied</th><th title="Protocol supply APR plus separately labeled intrinsic yield and matched Merkl incentives; no assumed compounding">Supply APR</th><th>Borrowed</th><th title="Protocol borrowing APR minus matched Merkl incentives; rewards are paid separately">Borrow APR</th><th>Current price</th><th title="Loan-to-liquidation value: the collateral value counted toward the liquidation boundary. This is not the borrowing limit.">LLTV</th><th>Est. liquidation price</th><th title="Supplied × Supply APR ÷ 12, valued at the current USD price">Monthly interest earned</th><th title="Borrowed × Borrow APR ÷ 12, valued at the current USD price">Monthly interest paid</th></tr></thead><tbody>{p.assets.map(a => <tr key={a.address || a.symbol}><td><strong><AssetName symbol={a.symbol} address={a.address} chain={chain} /></strong>{a.collateral && <small>Collateral</small>}</td><td>{quantity(a.supplied)}</td><td><SupplyRateView quote={a.supplyRate} intrinsic={a.intrinsicSupplyRate} merkl={a.merklSupplyRate} active={a.supplied > 0} /></td><td>{quantity(a.borrowed)}</td><td><BorrowRateView quote={a.borrowRate} merkl={a.merklBorrowRate} active={a.borrowed > 0} /></td><td><UsdPrice value={a.priceUsd} source={a.usdPriceSource} />{!a.usdPriceSource && a.priceSource === 'fluid-oracle' && <small>Fluid oracle estimate</small>}{!a.usdPriceSource && a.priceSource === 'euler-oracle' && <small>Euler oracle estimate</small>}</td><td>{a.collateral && a.supplied > 0 ? <><strong>{(a.lltv ?? a.liquidationThreshold) == null ? 'Unavailable' : `${((a.lltv ?? a.liquidationThreshold)! * 100).toFixed(2)}%`}</strong>{a.lltvNote && <small>{a.lltvNote}</small>}</> : <span className="muted">—</span>}</td><td>{multiple && a.collateral && a.supplied > 0 ? scenario.target ? a.address === scenario.target.address ? <div className="calculated-price"><strong>{calculated?.price == null ? '—' : money(calculated.price)}</strong><small>Largest collateral · calculated</small>{!calculated && <small>Enter other prices, then Calculate</small>}</div> : <label className="liquidation-input"><span>Manual price (USD)</span><input type="text" inputMode="decimal" aria-label={`${a.symbol} liquidation price (USD)`} placeholder="Enter USD price" value={prices[a.address] ?? ''} onChange={e => { setPrices({ ...prices, [a.address]: e.target.value }); setCalculated(null); setSaveMessage(''); }} /></label> : <span className="muted">Unavailable</span> : a.liquidationPriceUsd === null ? <span className="muted">—</span> : <><strong>{money(a.liquidationPriceUsd)}</strong><small>{protocolRiskPrice(a) === null ? 'Protocol oracle price unavailable' : a.liquidationPriceUsd < protocolRiskPrice(a)! ? `${((1 - a.liquidationPriceUsd / protocolRiskPrice(a)!) * 100).toFixed(1)}% below current${a.usdPriceSource ? ' protocol' : ''} price` : `At or above current${a.usdPriceSource ? ' protocol' : ''} price`}</small></>}</td><td><MonthlyAssetInterest asset={a} side="earned" /></td><td><MonthlyAssetInterest asset={a} side="paid" /></td></tr>)}</tbody></table></div>
    {multiple && <div className="liquidation-calculator">{scenario.target ? <><p>Calculate <strong>{scenario.target.symbol}</strong>, the largest collateral holding by current USD value. Enter a USD liquidation price for every other collateral asset.</p><button type="button" disabled={saving} onClick={() => { void calculateAndSave(); }}>Calculate</button>{saved.updatedAt && <p className="saved-price-date">Loaded assumptions: {new Date(saved.updatedAt).toLocaleString()}</p>}{saveMessage && <p className="liquidation-save-message" aria-live="polite">{saveMessage}</p>}<p className="scenario-assumptions">This scenario keeps borrowed USD, supplied amounts, and LLTV fixed. It does not change current balances or health. {scenario.others.map(a => a.symbol).join(', ')} prices are your assumptions.</p>{calculated && <p role="status">{calculated.message ?? `${scenario.target.symbol} estimated liquidation price: ${money(calculated.price)}`}</p>}</> : <p>{scenario.reason}</p>}</div>}
    {p.liquidationQuote && <div className="liquidation-quote"><strong>Liquidation boundary · oracle ratio</strong><span>Current: {quantity(p.liquidationQuote.current)} {p.liquidationQuote.unit}</span><span>Threshold: {quantity(p.liquidationQuote.threshold)} {p.liquidationQuote.unit}</span><small>Liquidation can begin when this ratio falls to the threshold. Other balances are held fixed.</small></div>}
    {!p.riskAssessment && (outlookFacts(p.riskOutlook).length > 0 || p.marketHealth) && <div className="liquidation-quote"><strong>What could close this loan</strong>{outlookFacts(p.riskOutlook).map(f => <span key={f.label}>{f.label}: {f.value}</span>)}{p.marketHealth && <span>Health factor at the market’s price: {p.marketHealth.healthFactor.toFixed(4)}</span>}<small>{limitsText(p)}</small></div>}
    <details><summary>How these estimates work</summary>{p.notes.map(n => <p key={n}>{n}</p>)}<p>LLTV is the share of collateral value counted toward liquidation, not the borrowing limit. Multi-collateral scenarios hold borrowed USD fixed; they are assumptions, not independent price forecasts.</p><p>A dash means no applicable estimate is available. Risk labels are a guide; lower risk does not mean risk-free. Protocol rounding and changing prices can affect liquidation.</p></details>
  </div>;
}
/** What the lender owes in its own coin. Only what it would pay out now is money (Manifest rule 99). */
function LenderRewardsView({ result }: { result: ProtocolResult }) {
  if (result.rewards === null) return <p className="lender-rewards">{result.name}’s own rewards: Not known, because they could not be read.</p>;
  return <>{result.rewards?.filter(r => r.owed > 0).map(r => { const left = notPaidOut(r), worth = (n: number) => r.priceUsd === null ? 'value not known' : money(n * r.priceUsd); return <p className="lender-rewards" key={r.address}>
    {r.claimable > 0 && <strong>You can claim {quantity(r.claimable)} {r.symbol} ({worth(r.claimable)}). It is in Net value.</strong>}
    {left > 0 && <span>{result.name} owes you {quantity(left)} {r.symbol} ({worth(left)}), but its reward contract would not pay it out now. It is not in Net value.</span>}
  </p>; })}</>;
}
function ProtocolCard({ result, chain, lookupSnapshot, wallet }: { result: ProtocolResult; chain: ChainName; lookupSnapshot: object; wallet?: Portfolio }) {
  return <article className={`protocol ${result.id}`} data-chain={chain}><div className="protocol-heading"><div className="protocol-name"><ProtocolLogo id={result.id} name={result.name} /><div><h2>{result.name}<span className="chain-badge"> · {chain}</span></h2><p>{result.coverage}</p></div></div><span className={`status ${result.status}`}>{result.status === 'ok' ? 'Checked' : result.status === 'partial' ? 'Partially checked' : result.status === 'error' ? 'Unavailable' : 'Not connected'}</span></div>
    {result.id !== 'fluid' && (result.status === 'ok' || result.status === 'partial') && <ProtocolInterest result={result} />}
    {(result.status === 'ok' || result.status === 'partial') && <LenderRewardsView result={result} />}
    {result.status === 'partial' && <div className="notice protocol-warning" role="status">{result.message}</div>}
    {result.status !== 'ok' && result.status !== 'partial' ? <div className="protocol-empty"><span aria-hidden="true">{result.status === 'error' ? '!' : '+'}</span><p>{result.message || 'This integration is still being built. Positions and risk have not been checked.'}</p></div> : result.positions.length ? result.positions.map(p => ['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend', 'midnight'].includes(result.id) && isMorphoDepositPosition(p) ? <MorphoVaultView key={p.id} position={p} chain={chain} protocol={result.id} /> : <PositionView key={p.id} position={p} protocol={result.id} chain={chain} fluid={result.id === 'fluid'} lookupSnapshot={lookupSnapshot} wallet={wallet} />) : result.status === 'partial' ? null : <div className="protocol-empty"><span aria-hidden="true">✓</span><p>No positions found in the markets listed above.</p></div>}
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
  const renderTokens = (rows: WalletBalances['tokens']) => <div className="position"><div className="table-wrap"><table><caption className="sr-only">{interest ? 'Interest bearing wallet' : 'Wallet'} token balances on {wallet.chain}</caption><thead><tr><th>Token</th><th>Balance</th><th>Price</th><th aria-sort="descending">USD value ↓</th>{interest && <><th>APR</th><th>Monthly interest earned</th></>}</tr></thead><tbody>{rows.map(token => {
      const earned = walletTokenInterest(token);
      return <tr key={token.address}><td><strong><AssetName symbol={token.symbol} address={token.address} chain={wallet.chain} category={token.category} /></strong>{token.category && token.category !== 'Other' && <small className="wallet-token-category">{token.category}</small>}<small title={token.address}>{token.address === 'native' ? 'Native currency' : `${token.address.slice(0, 8)}…${token.address.slice(-6)}`}</small></td><td>{token.balance === null ? '—' : quantity(token.balance)}</td><td><UsdPrice value={token.priceUsd} source={token.usdPriceSource} /></td><td>{money(token.valueUsd)}{token.excludedReason && <small>{token.excludedReason}</small>}</td>{interest && <><td><SupplyRateView intrinsic={token.intrinsicSupplyRate} merkl={token.merklSupplyRate} active={token.balance !== 0} intrinsicOnly /></td><td>{token.excludedReason ? <span className="muted">Excluded from wallet income</span> : <div className="monthly-asset-interest"><span>{earned.earnedTokens === null ? 'Unavailable' : `≈ ${quantity(earned.earnedTokens)} ${token.symbol} / month`}</span><small>{monthlyMoney(earned.earnedUsd)}</small>{token.pendle?.kind === 'PT' && <small>Estimated PT value growth</small>}</div>}</td></>}</tr>;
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
  return <><section className="wallet-category interest-bearing-category" aria-label="Interest bearing tokens"><h3>Interest bearing tokens</h3><p className="wallet-category-description">Savings stablecoins, Savings BTC, Savings ETH, wstETH, and coins that Merkl pays for holding. Intrinsic yield uses the same sources as lending positions. Monthly earnings are included once in Total NPL. Pendle PT, YT and LP tokens are shown in the Pendle section.</p><div className="wallet-category-stats"><div><span>Known category value</span><strong>{money(interest.knownValueUsd)}</strong></div><div><span>Category APR{interest.partial ? ' · partial' : ''}</span><strong>{netAprText(interest.apr ?? interest.knownApr)}</strong><small>{interest.partial ? 'Known earnings × 12 ÷ known category value' : 'Weighted by USD value'}</small></div><div><span>Monthly interest earned{interest.partial ? ' · partial' : ''}</span><strong>{monthlyMoney(interest.earnedUsd ?? interest.knownEarnedUsd)}</strong>{interest.partial && <small>Verified income only; unverified income is excluded.</small>}</div></div><WalletNetworkList wallets={interestWallets} interest />{!interestWallets.length && <p className="wallet-coverage">{interest.earnedUsd === null ? 'Interest-bearing wallet holdings could not be fully checked.' : 'No interest-bearing wallet tokens found.'}</p>}</section><section className="wallet-category other-tokens-category" aria-label="Other tokens"><h3>Other tokens</h3><p className="wallet-category-description">Known category value: <strong>{money(otherValue)}</strong>. These tokens add to Net value; no intrinsic wallet income is assigned.</p><WalletNetworkList wallets={wallets} /></section></>;
}
function MarketAlternatives({ position, search, searching, error, demo }: { position: RecommendationPosition; search: MarketSearch | null; searching: boolean; error: string; demo: boolean }) {
  return <div className="market-alternatives">{position.rows.map((row, index) => {
    const allCandidates = betterAlternatives(position, index, search);
    const { visible: candidates, dearer, insufficient, capped, full, worse } = groupByFit(allCandidates);
    // Only a rate that counts your own loan or deposit can be called the best one, and a loan only inside your limits.
    const bestOf = (items: typeof candidates) => items.filter(c => c.supplyRoom !== null && !((c.part?.health.rest ?? Infinity) <= 1) && (row.borrowed ? c.cost?.after != null && !loanWarnings(c.cost).length : c.afterDeposit?.apr != null)).reduce<typeof candidates[number] | null>((a, b) => a && betterOf(a, b) <= 0 ? a : b, null);
    // A part of the loan or deposit is offered as the best only when no place takes all of it.
    const best = bestOf(candidates) ?? bestOf(capped), moved = row.borrowed ?? row.supplied, own = row.borrowed ? 'loan' : 'deposit';
    const baseline = row.borrowed ? borrowApr(row.borrowed.borrowRate, row.borrowed.merklBorrowRate) : supplyApr(row.supplied?.supplyRate, row.supplied?.intrinsicSupplyRate, row.supplied?.merklSupplyRate);
    const growth = row.supplied?.intrinsicSupplyRate?.apr ?? 0;
    const incomplete = search?.coverage.some(c => c.status === 'error' || c.status === 'partial');
    const renderTable = (items: typeof candidates, part: 'short' | 'dearer' | 'capped' | 'worse' | null = null) => <div className="table-wrap"><table className={row.borrowed ? undefined : 'places-to-lend'}><caption className="sr-only">{part === 'short' ? 'Lower liquidity alternatives' : part === 'capped' ? `Places with room for a part of your ${own}` : part === 'worse' ? 'Cheaper loans that would earn you less in total' : part ? row.borrowed ? 'Alternatives that cost more after the loan' : 'Places that pay less after the deposit' : 'Better rates'} for {row.supplied?.symbol}{row.borrowed && ` - ${row.borrowed.symbol}`}</caption><thead><tr><th>Alternative market</th>{part === 'capped' && <th title="The supply cap of the lender leaves room for this part only">{row.borrowed ? 'You can refinance' : 'You can move'}</th>}{row.borrowed ? <th>Supply APR</th> : <><th title={`What this place would pay once ${part === 'capped' ? 'this part of your deposit' : 'your whole deposit'} is in it. A deposit makes the pool emptier, which lowers its rate.`}>Supply APR with {part === 'capped' ? 'this part' : 'your deposit'}</th><th title="What this place paid on average over the last 30 days, before rewards. A rate far above it is often a short spike.">30-day average</th></>}{row.borrowed && <><th title={part === 'short' ? undefined : `What ${part === 'capped' ? 'this part of your loan' : 'your whole loan'} would cost there once it is taken. A loan raises the rate of the pool it comes from.`}>{part === 'short' ? 'Borrow APR before a loan' : part === 'capped' ? 'Borrow APR with this part' : 'Borrow APR with your loan'}</th><th aria-sort="descending" title="Amount of the debt token available to borrow at the market snapshot; highest liquidity first">Available liquidity ↓</th><th>LLTV</th></>}{!row.borrowed && <th title="What all lenders together can withdraw at the market snapshot">Can be withdrawn now</th>}<th>{!row.borrowed ? part === 'dearer' ? 'Against your rate now' : 'Supply APR increase' : part && part !== 'capped' && part !== 'worse' ? 'Better for up to' : 'Change for your position'}</th></tr></thead><tbody>{items.map(c => <tr key={`${c.protocol}:${c.network}:${c.market}:${c.route ?? ''}`}><td><strong>{c.protocol} · {networkNames[c.network]}</strong><a href={c.url} target="_blank" rel="noreferrer">{c.protocol === 'Euler' && row.borrowed && 'Borrowing vault: '}{c.label} <Arrow /></a><small title={c.market}>{c.market.slice(0, 10)}…{c.market.slice(-6)}</small>{!!c.backedBy?.length && <small>Lent against {c.backedBy.join(', ')}</small>}{c.supplyRoom === null && <small className="lending-caution">Its supply cap could not be read. Check that your {row.supplied?.symbol} still fits.</small>}{c.cautions?.map(text => <small className="lending-caution" key={text}>{text}</small>)}{c.protocol === 'Morpho' && c.borrowApr === null && <MorphoVaultLink network={c.network} vault={c.market}/>}{c.protocol === 'Euler' && c.collateralVault && <><a href={c.collateralVault.url} target="_blank" rel="noreferrer">Collateral vault: {c.collateralVault.label} <Arrow /></a><small title={c.collateralVault.address}>{c.collateralVault.address.slice(0, 10)}…{c.collateralVault.address.slice(-6)}</small></>}<details><summary>Market details</summary><p>{c.note}</p>{c.supplyRoom && <p><strong>Supply cap:</strong> room for {quantity(c.supplyRoom.free)} more {row.supplied?.symbol}{c.supplyRoom.cap !== undefined && ` of ${quantity(c.supplyRoom.cap)} in total`}.</p>}{row.borrowed && <LoanRateHow protocol={c.protocol} model={c.loanRate} />}<p>Block {c.block} · {search?.checkedAt ? new Date(search.checkedAt).toLocaleTimeString() : ''}</p><p>Cross-network moves can require bridging or wrapping. This is a rate comparison; available liquidity, access rules, room under a supply cap, collateral limits and migration costs are not guaranteed.</p></details></td>{part === 'capped' && <td><strong>{quantity(c.part!.amount)} {moved!.symbol}</strong><small>of your {quantity(row.borrowed ? row.borrowed.borrowed : row.supplied!.supplied)} {moved!.symbol}</small>{row.borrowed && <small>With {quantity(c.part!.collateral)} {row.supplied!.symbol} as collateral</small>}{c.part!.health.there !== null && <small>Health factor {healthFactorText(c.part!.health.there)} there{c.part!.health.rest !== null && `, ${healthFactorText(c.part!.health.rest)} for the rest`}</small>}{(c.part!.health.rest ?? Infinity) <= 1 && <small className="over-limit">The rest of your loan could be liquidated. Repay some of it or add collateral first.</small>}</td>}{row.borrowed ? <td>{netAprText(supplyApr({ apr: c.supplyApr + c.rewards.supply, note: '' }, row.supplied?.intrinsicSupplyRate))}<RewardParts market={c} side="supply" own={c.supplyApr} /></td> : <><td><RateAfterDeposit part={part === 'capped'} now={c.supplyApr} after={c.afterDeposit} growth={growth} />{c.rewards.supply > 0 && <strong>{netAprText(c.comparedApr)} with the Merkl reward</strong>}<RewardParts market={c} side="supply" /></td><td>{monthText(c.monthApr, growth) ?? <span className="muted">Not known</span>}</td></>}{row.borrowed && <><td>{part === 'short' || !c.cost ? netAprText(c.borrowApr) : <RateAfterLoan cost={c.cost} part={part === 'capped'} />}{c.rewards.borrow > 0 && <strong>{netAprText(c.comparedApr)} after the Merkl reward</strong>}<RewardParts market={c} side="borrow" />{monthText(c.monthApr) && <small>{monthText(c.monthApr)} on average over the last 30 days</small>}{c.protocol === 'Euler' && c.borrowApy !== undefined && <small className="euler-borrow-apy" title="Euler’s linked page shows APY, which includes compounding. Rate comparisons and monthly NPL use APR. Both quotes use the displayed market snapshot.">Borrow APY now: {netAprText(c.borrowApy)}</small>}</td><td>{c.liquidity && availableToBorrow(c) !== null ? <div className="market-liquidity"><strong>{quantity(c.liquidity.amount)} {c.liquidity.symbol}</strong>{c.protocol === 'Morpho' && <small>Total liquidity</small>}<small title={c.liquidity.note}>{c.protocol === 'Fluid' && c.note.startsWith('Smart-pool') ? 'Paired-pool estimate' : 'Market snapshot'}</small><details><summary>Liquidity details</summary><p>{c.liquidity.note}</p></details></div> : <span className="muted">Unavailable</span>}</td><td>{c.lltv === null ? '—' : `${(c.lltv * 100).toFixed(2)}%`}</td></>}{!row.borrowed && <td>{c.liquidity ? `${quantity(c.liquidity.amount)} ${c.liquidity.symbol}` : <span className="muted">Not known</span>}</td>}<td className={c.difference < 0 && !row.borrowed || part === 'worse' ? 'rate-improvement lower' : 'rate-improvement'}>{!row.borrowed ? c.afterDeposit?.apr == null ? <span className="muted">Not known</span> : `${(c.difference * 100).toFixed(2)} percentage points`.replace('-', '−') : part && part !== 'capped' && part !== 'worse' ? c.cheaperUpTo === null || c.cheaperUpTo === 0 ? <span className="muted">{c.cheaperUpTo === null ? 'Not known' : 'No part of it'}</span> : <strong>{quantity(c.cheaperUpTo)} {row.borrowed!.symbol}</strong> : <PositionChange market={c} loan={row.borrowed.symbol} collateral={row.supplied?.symbol} />}</td></tr>)}</tbody></table></div>;
    const leftOut = leftOutMarkets(position, index, search);
    return <section className="pair-alternatives" key={index} aria-label={`Alternatives for ${row.supplied?.symbol ?? 'unknown supply'}${row.borrowed ? ` - ${row.borrowed.symbol}` : ''}`}><h4>{row.borrowed ? 'Better places for this loan' : 'Higher supply APR'} · {row.supplied?.symbol ?? '—'}{row.borrowed && ` – ${row.borrowed.symbol}`}</h4>
      {row.borrowed && <p className="refinance-amount">Amount to refinance: <strong title={String(row.borrowed.borrowed)}>{quantity(row.borrowed.borrowed)} {row.borrowed.symbol}</strong></p>}
      {!row.borrowed && !!row.supplied && <p className="refinance-amount">Amount to move: <strong title={String(row.supplied.supplied)}>{quantity(row.supplied.supplied)} {row.supplied.symbol}</strong></p>}
      {!demo && !searching && !error && best && <p className="best-alternative-rate"><strong>Best verified {row.borrowed ? 'Borrow APR' : 'Supply APR'} with {best.part ? 'a part of ' : ''}your {own}: {netAprText(best.comparedApr)}</strong><span>{best.yearlyGainUsd !== null && Math.abs(best.collateralDifference ?? 0) >= .00005 ? `${wholeMoney(best.yearlyGainUsd)} a year more for the whole position` : `${(Math.abs(best.difference) * 100).toFixed(2)} percentage points ${row.borrowed && best.difference >= 0 ? 'lower' : 'higher'}`}{best.part && `, for ${quantity(best.part.amount)} ${moved!.symbol}`}</span></p>}
      {demo ? <p>Check a wallet to search live alternative markets.</p> : searching ? <p role="status">Searching supported markets on Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Arc, Monad, Avalanche, HyperEVM, Robinhood Chain, Polygon and Optimism…</p> : error ? <p>{error}</p> : baseline === null ? <p>The current {row.borrowed ? 'Borrow' : 'Supply'} APR is unavailable, so better rates cannot be ranked.</p> : !search ? <p>No market search is available for this pair.</p> : search.targetIds && !search.targetIds.includes(comparisonId(position, index)) ? <p>This pair was not searched. Verified supplied-token addresses are required, and each request supports up to 40 asset combinations.</p> : !allCandidates.length ? <p>No better APR found in the verified results{leftOut.length > 0 && ' that is safe enough to suggest'}.{incomplete && ' Search coverage is incomplete; more alternatives may exist.'}</p> : <>{candidates.length > 0 ? renderTable(candidates) : <p>{capped.length || full.length ? `No better place has room for your whole ${own}.` : !row.borrowed ? 'No place pays more than you get now once your deposit is there.' : !dearer.length && !insufficient.length ? 'In no other market would your whole position earn more.' : !dearer.length ? 'All better-rate alternatives have less liquidity than your borrowed balance.' : 'No market stays cheaper once your whole loan is taken there.'}</p>}{capped.length > 0 && <div className="partial-moves"><h5>{row.borrowed ? 'Refinance a part of your loan' : 'Move a part of your deposit'} ({capped.length})</h5><p>These lenders limit how much {row.supplied!.symbol} they accept (a supply cap), and there is not enough room left for all of yours. {row.borrowed ? 'You can move the part shown, with the collateral beside it. The rest of your loan stays where it is.' : 'You can move the part shown.'}</p>{renderTable(capped, 'capped')}</div>}{dearer.length > 0 && <details className="insufficient-liquidity costs-more"><summary>{row.borrowed ? 'Cheaper only before your loan' : 'Higher only before your deposit'} ({dearer.length})</summary><p>{row.borrowed ? `These markets are cheaper today, but ${quantity(row.borrowed.borrowed)} ${row.borrowed.symbol} would raise their rate to yours or above. A part of the loan can still be cheaper there.` : `These places pay more today, but ${quantity(row.supplied!.supplied)} ${row.supplied!.symbol} would lower their rate to yours or below. A smaller deposit can still earn more there.`}</p>{renderTable(dearer, 'dearer')}</details>}{insufficient.length > 0 && <details className="insufficient-liquidity"><summary>Lower liquidity markets ({insufficient.length})</summary><p>Available liquidity is below your borrowed balance of {quantity(row.borrowed!.borrowed)} {row.borrowed!.symbol}.</p>{renderTable(insufficient, 'short')}</details>}{worse.length > 0 && <details className="insufficient-liquidity worse-overall"><summary>Cheaper loan, but you would earn less in total ({worse.length})</summary><p>The loan costs less in these markets, but your {row.supplied?.symbol} would earn so much less there, in interest or in rewards, that the whole position loses.</p>{renderTable(worse, 'worse')}</details>}{full.length > 0 && <details className="insufficient-liquidity full-places"><summary>No room left under the supply cap ({full.length})</summary><p>These places have a better rate today, but they accept no more {row.supplied!.symbol}, or too little to be worth a move (less than ${marketSearchSettings.minimumPartialMoveUsd.toLocaleString('en-US')}{row.borrowed && ' of your loan'}). Room comes back when others withdraw or the lender raises the cap.</p><ul>{full.map(c => <li key={`${c.protocol}:${c.network}:${c.market}:${c.route ?? ''}`}><strong>{c.protocol} · {networkNames[c.network]}</strong> <a href={c.url} target="_blank" rel="noreferrer">{c.label} <Arrow /></a> <span>{netAprText(row.borrowed ? c.borrowApr : c.supplyApr + growth)} today. Room for {quantity(c.supplyRoom!.free)} {row.supplied!.symbol}{c.supplyRoom!.cap !== undefined && ` of ${quantity(c.supplyRoom!.cap)}`}.</span></li>)}</ul></details>}</>}
      {!demo && !searching && !error && leftOut.length > 0 && <details className="insufficient-liquidity left-out-markets"><summary>Left out because you could lose your deposit ({leftOut.length})</summary><p>These places show a higher rate, but DeFiMon doesn’t suggest them. Morpho places with less than ${lendingLimits.ignoreBelowUsd.toLocaleString('en-US')} are not listed.</p><ul>{leftOut.map(m => <li key={`${m.protocol}:${m.network}:${m.market}:${m.route ?? ''}`}><strong>{m.protocol} · {networkNames[m.network]} · {m.label}</strong> <span>{m.reasons.join(' ')}</span></li>)}</ul></details>}
    </section>;
  })}</div>;
}
function Recommendations({ portfolio, demo, loading, search, searching, searchError, retry }: { portfolio: Portfolio | null; demo: boolean; loading: boolean; search: MarketSearch | null; searching: boolean; searchError: string; retry: () => void }) {
  const positions = portfolio ? recommendationPositions(portfolio.protocols, networkNames[portfolioNetwork(portfolio.chain)]) : [];
  return <section className="recommendations" aria-label="Wallet recommendations"><div className="section-label"><h2>Recommendations</h2><span>Current positions and APRs</span></div><p className="recommendations-intro">Compare the supply and borrowing rates for positions in your Wallet overview. A better place for a loan is one where the whole position earns more: the loan and what its collateral earns, with rewards. Borrow rates of other markets include the effect of your own loan: a loan raises the rate of the pool it comes from. Rates of other places to lend include your own deposit, which lowers the rate of the pool it goes to, and their average of the last 30 days stands beside them. Places to lend are suggested only when money can be withdrawn, the loans have enough collateral, and that collateral can be sold or is bought back by its issuer. For each lender and network the highest rates that pass are shown. Where a lender limits how much of a coin it accepts (a supply cap), only the part that still fits is suggested. Fluid vaults with the same two supplied and borrowed tokens are excluded.</p>
    {!portfolio ? <div className="recommendations-empty">{loading ? 'Reading your positions…' : 'Check a wallet address or explore the example to see its lending pairs and Morpho vault deposits.'}</div> : <>
      <div className="notice" role="status">{demo ? 'Example only — these positions and rates are fictional. ' : ''}Rates match Wallet overview, including matched Merkl rewards and intrinsic yield. Alternatives below each position compare the same token pair or deposit token.{portfolio.protocols.some(p => p.status !== 'ok') && ' Coverage is partial; unreadable positions are excluded.'}{portfolio.protocols.some(p => p.positions.some(isLocked)) && ' Money lent or borrowed until a fixed day is left out until that day: a claim would have to be sold first, and paying a loan back earlier usually saves none of its interest.'}</div>
      {!!positions.length && !demo && <div className="market-search-status"><button type="button" className="secondary" disabled={searching} onClick={retry}>{searching ? 'Searching markets…' : 'Refresh alternative rates'}</button>{search && Number.isFinite(Date.parse(search.checkedAt)) && <p className="rates-read-at">Alternative rates were read at {new Date(search.checkedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.{marketSearchSettings.reuseMinutes > 0 && ` They are used again for ${marketSearchSettings.reuseMinutes} minutes. The button reads new ones.`}</p>}<p>Alternative borrow rates are worked out for your whole loan with each lender’s own rate model. Rates include protocol fees, the coin’s own yield and Merkl rewards, on your position and on the alternatives. A loan is compared together with its collateral, so a cheaper loan is suggested only when the whole position earns more.</p>{search && <details><summary>Market search coverage · {search.coverage.filter(c => c.status === 'ok').length} of {search.coverage.filter(c => c.status !== 'unsupported').length} sources completed</summary><p>Curve LlamaLend: Ethereum v1/v2 and Arbitrum v1. Curve publishes no verified LlamaLend deployment on Base, Binance Smart Chain or Plasma. Lista DAO: Ethereum and Binance Smart Chain. Aave v4: Ethereum, Arc, Base and Avalanche. Aave v3: Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Monad, Avalanche, Polygon and Optimism. Euler V2: Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Monad, Avalanche and HyperEVM. Fluid: Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain and Polygon. Morpho: Ethereum, Arbitrum, Base, Arc, Monad, Avalanche, HyperEVM, Robinhood Chain, Polygon and Optimism; BSC and Plasma discovery are unsupported by its API. Compound: Ethereum, Arbitrum, Base, Polygon and Optimism. Spark: Ethereum SparkLend, Base isolated markets, and savings deposits on Ethereum, Base, Arbitrum, Avalanche and Optimism; Arbitrum has no Spark borrowing market. Manual token groups take priority. Unlisted contracts are looked up through CoinGecko and CoinMarketCap when configured. Both tokens in a pair need a verified match on the destination network; ticker names alone are not matched. Up to 40 asset combinations are searched per request.</p><ul>{search.coverage.map(c => <li key={`${c.protocol}:${c.network}`}>{c.protocol} · {networkNames[c.network]}: {c.status === 'ok' ? 'Checked' : c.status === 'partial' ? 'Partially checked' : c.status === 'unsupported' ? 'Not deployed' : 'Unavailable'}{c.message && ` · ${c.message}`}</li>)}</ul></details>}</div>}
      {!!search?.tokenDiscovery?.length && <details className="token-discovery"><summary>Token matching · {search.tokenDiscovery.filter(r => r.status === 'found').length} automatic · {search.tokenDiscovery.filter(r => r.status === 'manual').length} manual</summary><p>Your token matching file takes priority. Automatic lookups use the original network and contract address. CoinMarketCap requires a server API key; CoinGecko supports public lookup. The matching file is never changed automatically.</p><ul>{search.tokenDiscovery.map(report => <li key={`${report.network}:${report.token}`}><strong>{report.label ?? 'Token'} · {networkNames[report.network]}</strong><code>{report.token}</code><span>{report.status === 'manual' ? 'Manual match' : report.status === 'found' ? 'Verified provider record' : report.status === 'conflict' ? 'Conflicting records · cross-network match excluded' : report.status === 'not-found' ? 'No matching provider record found' : 'Automatic lookup unavailable'}</span><ul>{Object.entries(report.matches).map(([network, token]) => <li key={network}>{networkNames[network as NetworkId]}: <code>{token}</code></li>)}</ul>{report.sources.map(source => <a key={`${source.provider}:${source.assetId}`} href={source.url} target="_blank" rel="noreferrer">View {source.provider} record <Arrow /></a>)}{report.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</li>)}</ul></details>}
      {search?.tokenDiscovery?.some(r => r.status === 'unavailable' || r.status === 'conflict') && <div className="notice" role="status">Some automatic token matches could not be verified. Those cross-network comparisons are excluded; original-network searches and manual matches remain available. See Token matching for details.</div>}
      {!positions.length ? <div className="recommendations-empty">No eligible positions for recommendations. Fluid vaults with the same two supplied and borrowed tokens, and Morpho vaults with zero personal deposits, are excluded.</div> : <div className="recommendation-list">{positions.map(position => <article className={`recommendation-card${position.deposit ? ' vault-recommendation' : ''}`} key={position.key}><div className="recommendation-heading"><div><p className="logo-line"><ProtocolLogo id={position.protocolId} name={position.protocol} small /><span>{position.protocol}<span className="chain-badge"> · {position.chain}</span></span></p><h3>{position.label}</h3></div><div className="recommendation-side"><span className="recommendation-kind">{position.vault ? 'Vault deposit' : position.deposit ? 'Market deposit' : 'Lending position'}</span>{position.protocolId === 'morpho' && position.vault && <MorphoVaultLink network={portfolioNetwork(position.chain)} vault={position.market}/>}</div></div>
        {position.rows.length > 1 && !position.deposit && <p className="recommendation-pair-note">Each row shows an asset combination within this same position; balances and interest are not counted again.</p>}
        <div className="table-wrap"><table><caption className="sr-only">{position.protocol} · {position.chain} · {position.label} rates</caption><thead><tr><th>Supplied asset</th><th>Supply APR</th>{!position.deposit && <><th>Borrowed asset</th><th>Borrow APR</th></>}</tr></thead><tbody>{position.rows.map((row, index) => <tr key={index}><td>{row.supplied ? <AssetName symbol={row.supplied.symbol} address={row.supplied.address} chain={position.chain} /> : '—'}</td><td>{row.supplied ? <SupplyRateView quote={row.supplied.supplyRate} intrinsic={row.supplied.intrinsicSupplyRate} merkl={row.supplied.merklSupplyRate} active /> : '—'}</td>{!position.deposit && <><td>{row.borrowed ? <AssetName symbol={row.borrowed.symbol} address={row.borrowed.address} chain={position.chain} /> : '—'}{row.borrowed && <small className="borrowed-refinance-amount" title={String(row.borrowed.borrowed)}>{quantity(row.borrowed.borrowed)} {row.borrowed.symbol} to refinance</small>}</td><td>{row.borrowed ? <BorrowRateView quote={row.borrowed.borrowRate} merkl={row.borrowed.merklBorrowRate} active /> : '—'}</td></>}</tr>)}</tbody></table></div>
        <MarketAlternatives position={position} search={search} searching={searching} error={searchError} demo={demo} />
      </article>)}</div>}
    </>}
  </section>;
}
function RiskAssessmentView({ portfolio, overview, netValue, loading, demo }: { portfolio: Portfolio | null; /** Without Bad debt, as in net value. */ overview: Portfolio | null; netValue: number | null; loading: boolean; demo: boolean }) {
  const groups = portfolio?.protocols.map(protocol => ({ ...protocol, positions: protocol.positions.flatMap(position => {
    // A deposit that can be paid back in part has no reason to be left out: its own notice says what counts.
    const reasons = badDebtReasons(protocol.id, position);
    return reasons.length || failedDeposit(position) ? [{ ...position, riskAssessment: { reasons } }] : [];
  }) })).filter(p => p.positions.length > 0) ?? [];
  return <section className="risk-assessment" aria-label="Risk assessment"><div className="section-label"><h2>Risk assessment</h2></div><HyperliquidView result={portfolio?.hyperliquid} risk /><ExchangesView results={portfolio?.exchanges} risk /><RyskView results={portfolio?.rysk} risk /><SectionBoundary name="Asset safety breakdown"><React.Suspense fallback={<p role="status">Loading asset safety breakdown…</p>}><AssetSafetyBreakdown portfolio={portfolio} loading={loading} /></React.Suspense></SectionBoundary>{overview && portfolio && !loading && <SectionBoundary name="Risk in dollars"><React.Suspense fallback={<p role="status">Loading possible losses…</p>}><RiskDetails portfolio={portfolio} overview={overview} netValue={netValue} demo={demo} /></React.Suspense></SectionBoundary>}<div className="section-label"><h3>Bad debt</h3></div><p className="recommendations-intro">Loans matching your Bad debt rules: an unavailable or zero collateral oracle price on Morpho/Euler/Lista DAO, or wallet borrowing worth more than its supplied collateral. The loan and its collateral are excluded from Wallet overview, all overview totals and Recommendations. Money lent beside them still counts. Deposits that borrowers can’t pay back in full are listed too: only the part they can pay back counts, and its interest does not. All balances remain visible here for review.{demo && ' Illustrative example.'}</p>{loading ? <p role="status">Checking positions and collateral oracles…</p> : !portfolio ? <p className="recommendations-empty">Check a wallet address to assess its positions.</p> : !groups.length ? <p className="recommendations-empty">No checked positions match the Bad debt rules. Unreadable positions remain unknown.</p> : <div className="protocol-list">{groups.map(protocol => <article className={`protocol ${protocol.id}`} key={`${protocol.id}:${protocol.chain ?? portfolio.chain}`}><div className="protocol-heading"><h2>{protocol.name} · {protocol.chain ?? portfolio.chain}</h2><span className="risk high">{protocol.positions.some(p => p.riskAssessment.reasons.length) ? 'Bad debt' : 'Not paid back in full'}</span></div>{protocol.positions.map(position => <div key={position.id}>{position.riskAssessment.reasons.length > 0 && <section className="notice bad-debt-reasons" aria-label={`Bad debt reasons for ${position.label}`}><strong>Excluded from overview totals and recommendations</strong><ul>{position.riskAssessment.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul></section>}{['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(protocol.id) && isMorphoDepositPosition(position) ? <MorphoVaultView protocol={protocol.id} position={position} chain={protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)]} /> : <PositionView position={position} protocol={protocol.id} chain={protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)]} lookupSnapshot={portfolio} wallet={demo ? undefined : portfolio} />}</div>)}</article>)}</div>}</section>;
}
function App({ notice }: { notice?: React.ReactNode } = {}) {
  // The wallet, section and added tokens are kept in the page address so a reload or a restored tab reopens the same view.
  const [initialRoute] = useState(() => readWalletRoute(window.location.search));
  const [activeSection, setActiveSection] = useState(initialRoute.section);
  const [routeWallet, setRouteWallet] = useState<string | null>(initialRoute.wallet);
  const [marketSearch, setMarketSearch] = useState<{ snapshot: Portfolio; revision: number; result: MarketSearch } | null>(null);
  const [searchingMarkets, setSearchingMarkets] = useState(false);
  const [marketSearchError, setMarketSearchError] = useState('');
  const [marketRetry, setMarketRetry] = useState(0);
  /** The button asks for new rates. Opening the page or checking a wallet takes those of the last minutes. */
  const newRates = useRef(false);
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
  const merklUnknown = merklUnknownOn(rawData), merklElsewhere = merklMatch?.lines.filter(l => l.elsewhere).length ?? 0;
  const merklNotice = [
    merklUnknown.length ? `Merkl did not answer, so rewards on ${merklUnknown.length === networkOrder.length ? 'all networks' : merklUnknown.join(', ')} are not known. The rates and monthly NPL leave them out.` : '',
    !rewardsLoading && rewards?.aprStatus !== 'ok' && rewards?.aprMessage || '',
    merklElsewhere ? `Merkl pays this wallet ${merklElsewhere === 1 ? 'one reward' : `${merklElsewhere} rewards`} at places that DeFiMon does not read. See Merkl rewards below.` : '',
  ].filter(Boolean);
  const data = useMemo(() => fullData ? { ...fullData, protocols: overviewProtocols(fullData.protocols) } : null, [fullData]);
  const partlyPaid = fullData?.protocols.reduce((n, p) => n + p.positions.filter(position => failedDeposit(position) && position.covered!.part !== null).length, 0) ?? 0;
  const excludedCount = fullData?.protocols.reduce((n, p) => n + p.positions.filter(position => badDebtReasons(p.id, position).length > 0).length, 0) ?? 0;
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (activeSection !== 'recommendations' || !rawData || demo) return;
    if (marketSearch?.snapshot === rawData && marketSearch.revision === marketRetry) return;
    const targets = comparisonTargets(recommendationPositions(rawData.protocols, networkNames[portfolioNetwork(rawData.chain)])).slice(0, 40);
    if (!targets.length) { setSearchingMarkets(false); setMarketSearchError('No verified token contract addresses are available for this search.'); return; }
    const request = new AbortController(), fresh = newRates.current; newRates.current = false;
    setSearchingMarkets(true); setMarketSearchError(''); setMarketSearch(null);
    void (async () => {
      try {
        const response = await fetch(apiUrl(`/api/recommendations${fresh ? '?fresh=1' : ''}`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targets }), signal: request.signal });
        if (!response.ok) throw new Error('Market search is unavailable. Refresh alternative rates to retry.');
        const result: MarketSearch = await response.json();
        if (!Array.isArray(result.alternatives) || !Array.isArray(result.coverage)) throw new Error('Market search returned an unreadable result.');
        if (!request.signal.aborted) setMarketSearch({ snapshot: rawData, revision: marketRetry, result });
      } catch { if (!request.signal.aborted) setMarketSearchError('Market search is unavailable. Refresh alternative rates to retry.'); }
      finally { if (!request.signal.aborted) setSearchingMarkets(false); }
    })();
    return () => request.abort();
  }, [activeSection, rawData, demo, marketRetry]);

  // History and Alerts of a wallet whose owner chose "Only me". Once the owner signs in, the settings a visitor does not get are read.
  const liveWallet = rawData && !demo ? rawData.address : null, owner = useOwner(liveWallet), savedNow = savedAlertHistory?.snapshot === rawData ? savedAlertHistory?.response : rawData?.walletHistory, privatePages = !!liveWallet && !owner.signedIn && (!!savedNow?.closed || owner.closed);
  useEffect(() => {
    if (!liveWallet || !owner.signedIn || !savedNow?.closed) return; const c = new AbortController();
    void walletFetch(liveWallet, `/api/wallet-history/${liveWallet}`, { signal: c.signal, cache: 'no-store' }).then(async r => { if (r.ok) { const body = await r.json() as WalletHistoryResponse; if (!c.signal.aborted && !body.closed) onHistorySaved(body); } }).catch(() => undefined);
    return () => c.abort();
  }, [liveWallet, owner.signedIn, savedNow?.closed]); // eslint-disable-line react-hooks/exhaustive-deps

  // A wallet that DeFiMon shows to its signed-in owner only. When the owner signs out, everything about it leaves the page.
  const [privateWallet, setPrivateWallet] = useState<string | null>(null);
  useEffect(() => { if (liveWallet && owner.secret && !owner.signedIn) { setPrivateWallet(liveWallet); setData(null); setRewards(null); setSavedAlertHistory(null); } }, [liveWallet, owner.secret, owner.signedIn]);

  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const nameLookup = useRef<AbortController | null>(null);
  const [walletName, setWalletName] = useState<{ name: string; address: string } | null>(null);
  useEffect(() => {
    const next = walletRouteSearch(window.location.search, { wallet: routeWallet, section: activeSection, tokens: customTokens });
    if (next !== window.location.search) window.history.replaceState(window.history.state, '', `${window.location.pathname}${next}${window.location.hash}`);
  }, [routeWallet, activeSection, customTokens]);
  useEffect(() => {
    const back = () => setActiveSection(readWalletRoute(window.location.search).section);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  // One Analytics page view per opened section, sent after the address above is updated (the wallet is stripped).
  useEffect(() => { trackPageView(`DeFiMon · ${sectionNames[activeSection]}`); countPage(activeSection); }, [activeSection]);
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
  const { pricedPositions, missingValuations, missingWalletValues, supplied, borrowed, checked, hasKnownTotals, liquidity, rewardBalances, ownRewards, netPortfolioValue, totalInterest, hasLiquidityPositions, partialApr, missingReaders, partialCoverage } = portfolioTotals(data, rewards);
  const lastMonth = useMemo(() => data ? portfolioMonth(data, netPortfolioValue) : null, [data, netPortfolioValue]);
  const rows = useMemo(() => data ? positionRows(data.protocols, networkNames[portfolioNetwork(data.chain)]) : [], [data]);
  const tableRows = useMemo(() => [...rows, ...yieldbasisRows(data?.liquidity), ...shareRows(data?.liquidity), ...liquidityRows(allPools(data))], [rows, data]);
  const readingWallet = <><div className="loading" role="status"><span className="spinner" />Reading current positions and protocol prices…</div><div className="loading-skeletons" aria-hidden="true">{[0,1,2,3].map(i => <div key={i}><span /><strong /><span /></div>)}</div></>;
  const loadedName = data && !demo && walletName?.address.toLowerCase() === data.address.toLowerCase() ? walletName.name : null;
  const predictions = activeSection === 'prediction-markets';
  return <AppShell active={activeSection} onSection={setActiveSection} toolbar={predictions ? <span className="prediction-toolbar">Market research · Read only</span> : <section className="search-panel" aria-label="Wallet lookup">{liveApiMissing && <p className="notice" role="status">{liveApiMessage}</p>}<form onSubmit={search}><label htmlFor="address">Wallet address</label><div className="search-row"><span className="search-icon" aria-hidden="true">⌕</span><input id="address" name="address" value={input} onChange={e => setInput(e.target.value)} placeholder="0x… or name.eth" autoCapitalize="none" autoComplete="off" spellCheck={false} aria-describedby={error ? 'search-error' : undefined} /><button disabled={loading} type="submit">{loading ? 'Reading all networks…' : 'Check wallet'}<span aria-hidden="true"> <Arrow /></span></button></div></form>{data && !demo && <button type="button" className="secondary toolbar-refresh" onClick={() => { setInput(loadedName ?? data.address); void searchAddress(data.address); }}>Refresh</button>}<div className="toolbar-context" aria-live="polite"><strong>{loading ? 'Checking' : !data ? error ? 'Unavailable' : 'No wallet loaded' : demo ? 'Illustrative example' : partialCoverage ? 'Partial coverage' : 'Checked'}</strong>{data && <small>{demo ? 'Fictional balances and rates' : `${checked}/${data.protocols.length} protocol readers · ${new Date(data.updatedAt).toLocaleTimeString()}`}</small>}</div>{data && <button type="button" className="text-button" onClick={() => { setActiveSection('overview'); requestAnimationFrame(() => { const el = document.getElementById('data-details') as HTMLDetailsElement | null; if(el) { el.open = true; el.scrollIntoView({block:'start'}); } }); }}>Data details</button>}{error && <p id="search-error" role="alert" className="error">{error}</p>}</section>}>
    {notice}
    {!predictions && <>
    {privateWallet && !data && !loading && <PrivateWallet key={privateWallet} address={privateWallet} onSignedIn={() => { void searchWallet(privateWallet); }} />}
    {!data && !loading && !privateWallet && <section className="institutional-welcome">{activeSection === 'simple' ? <><h2>Your DeFi money in plain words.</h2><p className="simple-note">{simpleViewNote} Enter a wallet address or ENS name above to see yours.</p></> : <><h2>A clear view of your on-chain portfolio.</h2><p>Inspect equity, estimated income, debt exposure and native liquidation risk across supported networks.</p></>}<p>Ethereum · Plasma · Arbitrum · Base · Binance Smart Chain · Arc · Monad · Avalanche · HyperEVM · Robinhood Chain · Polygon · Optimism</p><div className="search-help"><span id="address-help">Checks Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Arc, Monad, Avalanche, HyperEVM, Robinhood Chain, Polygon and Optimism together. Enter an address or an ENS name such as vitalik.eth.</span></div></section>}
    <div className="lookup-disclosures"><button className="text-button" onClick={showExample}>Explore an example <Arrow /></button><p className="privacy">Read-only · No wallet needed · Public Cookbook snapshots</p>
    <p className="cookbook-disclosure">Wallet checks save qualifying lending positions with Health factor above 1 and APR above {cookbookMinimumAprPercent}% ({cookbookSavingsEthMinimumAprPercent}% for Savings ETH supply with ETH borrow, {cookbookSavingsBtcMinimumAprPercent}% for Savings BTC supply with BTC borrow) to the public Cookbook, including their source wallet and snapshot time.</p><details className="custom-tokens"><summary>Advanced · Add another token</summary><p>Common tokens are checked automatically. Add a token contract to check others on a supported network.</p><form className="token-form" onSubmit={addToken}><label>Token network<select value={tokenNetwork} onChange={e => setTokenNetwork(e.target.value as NetworkId)}>{networkOrder.map(network => <option key={network} value={network}>{networkNames[network]}</option>)}</select></label><label>Token contract address<input value={tokenInput} onChange={e => setTokenInput(e.target.value)} placeholder="0x…" spellCheck={false} /></label><button type="submit">Add token</button></form>{tokenError && <p className="error" role="alert">{tokenError}</p>}{customTokens.map(token => <div className="added-token" key={`${token.network}:${token.address}`}><span>{networkNames[token.network]} · {token.address.slice(0, 8)}…{token.address.slice(-6)}</span><button type="button" onClick={() => { const next = customTokens.filter(t => t !== token); setCustomTokens(next); if (data && !demo) void searchAddress(data.address, next); }}>Remove</button></div>)}</details></div>
    {data && <div className="loaded-wallet-context"><span>{demo ? 'Illustrative example — fictional balances and rates' : `Loaded wallet: ${loadedName ? `${loadedName} (${data.address})` : data.address}`}</span>{!demo && <button type="button" className="text-button" onClick={() => { void navigator.clipboard?.writeText(data.address).then(() => setCopyStatus('Address copied'), () => setCopyStatus('Copy unavailable')); }}>Copy address</button>}<span role="status">{copyStatus}</span>{!demo && <SignedIn address={data.address} />}{!demo && ![data.address.toLowerCase(), loadedName].includes(input.trim().toLowerCase()) && <small>The input differs from the loaded wallet. Check wallet to load that one.</small>}</div>}
    </>}
    <div className="dashboard-content" hidden={!!privateWallet && !data && aboutWallet(activeSection)}>
    <div id="prediction-markets-panel" hidden={!predictions}>{predictions &&
      <SectionBoundary name="Prediction markets">
        <React.Suspense fallback={<p role="status">Loading prediction markets…</p>}><PredictionMarkets /></React.Suspense>
      </SectionBoundary>}
    </div>
    <div id="simple-view-panel" hidden={activeSection !== 'simple'}>{activeSection === 'simple' && <SectionBoundary name="Simple view"><React.Suspense fallback={<p role="status">Loading Simple view…</p>}>{data ? <SimpleView portfolio={data} netValue={netPortfolioValue} interest={totalInterest} demo={demo} settled={!rewardsLoading} onSection={setActiveSection} /> : loading ? readingWallet : <ProtocolIcons />}</React.Suspense></SectionBoundary>}</div><div id="wallet-overview-panel" hidden={activeSection !== 'overview'}>
    {loading && readingWallet}
    {data ? <section className="results" aria-label="Wallet results">
      <div className="notice" role="status">{demo ? 'Example only — all balances, prices, and risks below are fictional. Search your wallet for real data.' : `Coverage: ${checked} of ${data.protocols.length} protocol readers completed on ${data.chain}; partially checked results are labeled below. Totals cover only the priced wallet tokens and markets successfully checked below; they are not your complete wallet balance.${missingValuations ? ` Dollar totals exclude ${missingValuations} positions with unknown values.` : ''}${missingWalletValues ? ` Wallet totals exclude ${missingWalletValues} unpriced or unreadable token amounts.` : ''}`}</div>
      {!demo && !!merklNotice.length && <div className="notice merkl-apr-notice">{merklNotice.join(' ')}</div>}
      {excludedCount > 0 && <p className="notice">{excludedCount} bad debt position{excludedCount === 1 ? ' is' : 's are'} excluded from these totals and Recommendations. <button className="text-button" onClick={() => setActiveSection('risk')}>View risk assessment</button></p>}
      {partlyPaid > 0 && <p className="notice">{partlyPaid === 1 ? 'One deposit counts' : `${partlyPaid} deposits count`} with only the part that its borrowers can pay back. The rest is owed on paper and is not in these totals. <button className="text-button" onClick={() => setActiveSection('risk')}>View risk assessment</button></p>}
      <PortfolioSummary wallet={demo || !data ? undefined : data.address} net={netPortfolioValue} supplied={hasKnownTotals && (pricedPositions.length > 0 || !missingValuations) ? supplied : null} borrowed={hasKnownTotals && (pricedPositions.length > 0 || !missingValuations) ? borrowed : null} npl={totalInterest?.nplUsd ?? null} apr={annualizedNplApr(totalInterest?.nplUsd ?? null, netPortfolioValue)} partial={partialApr} netPartial={partialCoverage} rows={rows} excluded={excludedCount} missingReaders={missingReaders} netDetails={<><small>Wallet tokens + supplied assets + liquidity pools + trading exchanges + Merkl rewards − debt</small><small>{rewardsLoading ? 'Checking Merkl reward balances…' : !rewardBalances.hasKnown && rewardBalances.partial ? 'Merkl reward value is unavailable' : `Merkl${rewardBalances.partial ? ' · known values only' : ''}: Unclaimed ${money(rewardBalances.unclaimedUsd)} · Pending ${money(rewardBalances.pendingUsd)}`}{!rewardsLoading && rewardBalances.partial && '. Additional reward value is unknown.'}</small>{ownRewards.valueUsd > 0 && <small>Lenders’ own rewards you can claim: {money(ownRewards.valueUsd)}</small>}</>} incomeDetails={<><small>{totalInterest?.partial ? 'Known earned: ' : 'Earned: '}{monthlyMoney(totalInterest?.earnedUsd ?? null)} · {totalInterest?.partial ? 'Known paid: ' : 'Paid: '}{monthlyMoney(totalInterest?.paidUsd ?? null)}</small><small>{demo && 'Illustrative example · '}Estimated monthly earned yield − interest paid, including interest-bearing wallet tokens.{totalInterest?.nplUsd === null ? ' No active interest amount could be verified. See the incomplete checks below.' : totalInterest?.partial ? ' Partial estimate: only readable income and costs are included. Unknown components are excluded; actual totals may differ.' : ' Assumes unchanged balances, rates and USD prices.'}</small></>} aprDetails={<>{data && <MonthApr apr={lastMonth?.apr ?? null}>{lastMonth?.apr != null && <>{lastMonth.known < .995 && `, for ${Math.floor(lastMonth.known * 100)}% of net value`}{lastMonth.rewards && ', without rewards'}</>}</MonthApr>}<small>{partialApr ? 'Known monthly NPL' : 'Total monthly NPL'} × 12 ÷ displayed Net value</small><small>{netPortfolioValue !== null && netPortfolioValue < 0 ? 'Signed ratio · negative Net value. ' : ''}Checked assets only.{partialApr ? ' Partial coverage.' : ''}{hasLiquidityPositions && ' Future Uniswap fee income is excluded.'}</small></>} />
      <div className="analytics-grid"><ExposureBreakdown net={netPortfolioValue} debt={hasKnownTotals && (pricedPositions.length > 0 || !missingValuations) ? borrowed : null} earned={totalInterest?.earnedUsd ?? null} paid={totalInterest?.paidUsd ?? null} npl={totalInterest?.nplUsd ?? null} partial={partialCoverage} /><NetworksBreakdown portfolio={data} rewards={rewards} partial={partialCoverage} /></div>
      <RiskWatch rows={rows} excluded={excludedCount} missingReaders={missingReaders} onRisk={() => setActiveSection('risk')} />
      <DataQuality portfolio={data} rewards={rewards} />
      {totalInterest && (totalInterest.issues.length > 0 || totalInterest.nplUsd === null) && <section className="notice interest-issues" aria-label="Missing interest data"><strong>{totalInterest.nplUsd === null ? 'NPL and APR could not be calculated' : 'Partial NPL and APR: incomplete checks'}</strong><p>The summary includes the income and borrowing costs that could be verified. Unknown balances, rates, prices and unreadable holdings are excluded. Partial APR uses the known monthly NPL × 12 ÷ the displayed Net value. The complete result may differ when missing data becomes available.</p><ul>{totalInterest.issues.map((issue, index) => <li key={index}><strong>{[issue.protocol, issue.chain, issue.position, issue.asset].filter(Boolean).join(' · ')}</strong>: {issue.reason}</li>)}</ul><p>Refresh to retry the listed checks.</p></section>}
      {liquidity.partial && <p className="notice">Coverage of liquidity pools is partial. Net value includes only fully valued positions; unchecked or unpriced ones are excluded.</p>}
      {data.walletHistory && !data.walletHistory.persistence.synced && data.walletHistory.persistence.message && <p className="notice wallet-history-message">{data.walletHistory.persistence.message}</p>}{data.protocols.some(p => p.id === 'morpho') && <p className="morpho-network-note">Morpho vaults are checked on Ethereum, Arbitrum, Base, Arc, Monad, Avalanche, HyperEVM, Robinhood Chain, Polygon and Optimism. Plasma and Binance Smart Chain discovery are unsupported by Morpho’s API. V1 creator records and current V1/V2 owner and curator roles are included; V2 creator history is not exposed by the lookup service.</p>}<PositionsTable rows={tableRows} wallet={data.address} renderDetail={row => row.pool ? row.pool.liquidity ? <PoolDetail position={row.pool.position} result={{ chain: row.chain, name: row.protocol.name }} /> : row.pool.position.share ? <SharePosition position={row.pool.position} chain={row.chain} /> : <YieldbasisPosition position={row.pool.position} /> : <article className={`protocol ${row.protocol.id}`}>{['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(row.protocol.id) && isMorphoDepositPosition(row.position) ? <MorphoVaultView protocol={row.protocol.id} position={row.position} chain={row.chain} /> : <PositionView position={row.position} protocol={row.protocol.id} chain={row.chain} fluid={row.protocol.id === 'fluid'} lookupSnapshot={rawData!} wallet={demo ? undefined : rawData!} />}</article>} renderProtocol={() => <ProtocolOverview protocols={data.protocols} chain={data.chain} lookupSnapshot={rawData!} wallet={demo ? undefined : rawData!} />} coverage={<><section aria-label="Incomplete market discovery">{data.protocols.filter(p => p.status !== 'ok' || p.balanceDiscoveryComplete === false).map(p => <div key={`${p.id}:${p.chain}`} className="coverage-source"><strong>{p.name} · {p.chain ?? data.chain} · {p.status}</strong><p>{p.coverage} {p.message}</p></div>)}</section><ProtocolOverview protocols={orderOverviewMarkets(data.protocols).zeroSupply} chain={data.chain} lookupSnapshot={rawData!} wallet={demo ? undefined : rawData!} /></>} />
      <YieldbasisView results={(data.liquidity ?? []).filter(isYieldbasis)} />
      <PoolsView results={allPools(data).filter(r => !isYieldbasis(r) && !isShares(r) || !r.positions.length && r.status === 'ok')} />
      <HyperliquidView result={data.hyperliquid} />
      <ExchangesView results={data.exchanges} />
      <SharesView results={(data.liquidity ?? []).filter(isShares)} />
      <RyskView results={data.rysk} alerts={(savedAlertHistory?.snapshot === rawData ? savedAlertHistory?.response.wallet : data.walletHistory?.wallet)?.alerts} onSaved={onHistorySaved} />
      <PendleView wallets={data.wallets ?? []} />
      {!!data.wallets?.length && <section className="wallet-section" aria-label="Wallet tokens"><div className="section-label"><h2>Wallet tokens</h2><span>{networkOrder.map(network => networkNames[network]).join(' · ')}</span></div><WalletCategories wallets={data.wallets} /></section>}
    </section> : !loading && <section className="empty-state"><div className="section-label"><h2>Your DeFi, in one place</h2><span>Current state only</span></div><ProtocolTiles /><div className="welcome-note"><span aria-hidden="true"><Arrow /></span><div><h3>Start with a wallet address</h3><p>We’ll read its supported lending positions, subtract debt from supplied assets, and estimate where liquidation could begin.</p></div></div></section>}
    {(rewardsLoading || rewards) && <MerklRewardsView result={rewards} loading={rewardsLoading} demo={demo} lines={merklMatch?.lines} />}
    </div><div id="history-panel" hidden={activeSection !== 'history'}>{activeSection === 'history' && (privatePages ? <PrivatePage address={liveWallet!} page="History" unknown={savedNow?.closed === 'unknown'} /> : <SectionBoundary name="History"><React.Suspense fallback={<p role="status">Loading History…</p>}><History address={rawData && !demo ? rawData.address : null} demo={demo} loading={loading} schedule={(savedAlertHistory?.snapshot === rawData ? savedAlertHistory?.response.wallet : rawData?.walletHistory?.wallet)?.historySchedule} onSaved={onHistorySaved} /></React.Suspense></SectionBoundary>)}</div><div id="alerts-panel" hidden={activeSection !== 'alerts'}>{activeSection === 'alerts' && liveWallet && !privatePages && <OwnerBar key={liveWallet} address={liveWallet} page="Alerts" />}{activeSection === 'alerts' && (privatePages ? <PrivatePage address={liveWallet!} page="Alerts" unknown={savedNow?.closed === 'unknown'} /> : <Alerts portfolio={data} sourcePortfolio={fullData} savedWallet={savedAlertHistory?.snapshot === rawData ? savedAlertHistory.response.wallet : rawData?.walletHistory?.wallet} persistence={savedAlertHistory?.snapshot === rawData ? savedAlertHistory.response.persistence : rawData?.walletHistory?.persistence} snapshot={rawData} demo={demo} loading={loading} onSaved={onHistorySaved} renderPosition={({ position, protocol, chain }) => ['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(protocol.id) && isMorphoDepositPosition(position) ? <MorphoVaultView position={position} protocol={protocol.id} chain={chain} /> : <PositionView position={position} protocol={protocol.id} chain={chain} fluid={protocol.id === 'fluid'} lookupSnapshot={rawData!} wallet={demo ? undefined : rawData!} />} />)}</div><div id="net-position-panel" hidden={activeSection !== 'net-position'}>{activeSection === 'net-position' && <SectionBoundary name="Net position"><React.Suspense fallback={<p role="status">Loading Net position…</p>}><NetPosition portfolio={data} loading={loading} /></React.Suspense></SectionBoundary>}</div><div id="recommendations-panel" hidden={activeSection !== 'recommendations'}>{activeSection === 'recommendations' && <Recommendations portfolio={data} demo={demo} loading={loading} search={marketSearch?.snapshot === rawData ? marketSearch.result : null} searching={searchingMarkets} searchError={marketSearchError} retry={() => { newRates.current = true; setMarketRetry(n => n + 1); }} />}</div><div id="cookbook-panel" hidden={activeSection !== 'cookbook'}>{activeSection === 'cookbook' && <SectionBoundary name="Cookbook"><React.Suspense fallback={<p role="status">Loading Cookbook…</p>}><Cookbook revision={rawData} renderPosition={(entry, snapshot) => ['morpho', 'spark', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(entry.protocolId) && isMorphoDepositPosition(entry.position) ? <MorphoVaultView protocol={entry.protocolId} position={entry.position} chain={entry.chain} /> : <PositionView position={entry.position} protocol={entry.protocolId} chain={entry.chain} fluid={entry.protocolId === 'fluid'} lookupSnapshot={snapshot} />} /></React.Suspense></SectionBoundary>}</div><div id="market-discovery-panel" hidden={activeSection !== 'discovery'}>{activeSection === 'discovery' && <SectionBoundary name="Market discovery"><React.Suspense fallback={<p role="status">Loading Market discovery…</p>}><MarketDiscovery renderPosition={(entry, market) => entry.position && entry.snapshot ? <PositionView position={entry.position} protocol={entry.snapshot.protocols[0].id} chain={networkNames[market.network]} fluid={entry.snapshot.protocols[0].id === 'fluid'} lookupSnapshot={entry.snapshot} /> : null} /></React.Suspense></SectionBoundary>}</div><div id="savings-stablecoins-panel" hidden={activeSection !== 'savings'}>{activeSection === 'savings' && <SectionBoundary name="Savings stablecoins"><React.Suspense fallback={<p role="status">Loading Savings stablecoins…</p>}><SavingsStablecoins /></React.Suspense></SectionBoundary>}</div><div id="pegged-assets-panel" hidden={activeSection !== 'pegged'}>{activeSection === 'pegged' && <SectionBoundary name="Pegged assets"><React.Suspense fallback={<p role="status">Loading Pegged assets…</p>}><PeggedAssets /></React.Suspense></SectionBoundary>}</div><div id="risk-assessment-panel" hidden={activeSection !== 'risk'}>{activeSection === 'risk' && <RiskAssessmentView portfolio={fullData} overview={data} netValue={netPortfolioValue} loading={loading} demo={demo} />}</div></div>
  </AppShell>;
  /** A name is looked up first. The wallet on screen stays until its address is known. */
  async function searchWallet(wanted: string, watchedTokens = customTokens) {
    if (isWalletAddress(wanted)) return searchAddress(wanted, watchedTokens);
    nameLookup.current?.abort(); const lookup = new AbortController(); nameLookup.current = lookup;
    setLoading(true); setError('');
    try {
      const response = await nameFetch(wanted, { signal: lookup.signal });
      const found = await response.json().catch(() => null) as { name?: unknown; address?: unknown; error?: unknown; code?: unknown } | null;
      if (found?.code === 'sign-in') { if (!lookup.signal.aborted) { controller.current?.abort(); setRouteWallet(wanted); setCopyStatus(''); setData(null); setDemo(false); setRewards(null); setRewardsLoading(false); setPrivateWallet(wanted); setLoading(false); } return; }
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
    setRouteWallet(address); setCopyStatus(''); setLoading(true); setError(''); setData(null); setDemo(false); setRewards(null); setRewardsLoading(true); setPrivateWallet(null);
    const rewardsLookup = (async () => {
      try {
        const response = await walletFetch(address, `/api/rewards/${address}`, { signal: request.signal });
        if (response.status === 401 || response.status === 403) return;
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
    try { const response = await walletFetch(address, `/api/portfolio/${address}?${query}`, { signal: request.signal }); const body = await response.json(); if (body.code === 'sign-in') { if (!request.signal.aborted) setPrivateWallet(address); return; } if (!response.ok) throw new Error(body.error || 'Refresh failed.'); if (!request.signal.aborted) setData(body); }
    catch (e) { if (!request.signal.aborted) setError(e instanceof Error ? e.message : 'Refresh failed.'); }
    finally { if (!request.signal.aborted) setLoading(false); }
    await rewardsLookup;
  }
}
const vaultPage = new URLSearchParams(window.location.search).get('page') === 'morpho-vault';
// Hidden page /protocols (not in the navigation): protocols DeFiMon does not support, from every rebuilt wallet.
const protocolsPage = /^protocols\/?$/.test(window.location.pathname.slice(import.meta.env.BASE_URL.length));
const optionsPage = /^options\/?$/.test(window.location.pathname.slice(import.meta.env.BASE_URL.length));
const MarketOutlookPage = React.lazy(() => import('./MarketOutlookPage').then(m => ({ default: m.MarketOutlookPage })));
const marketOutlookPage = new RegExp(`^${MARKET_OUTLOOK}/?$`).test(window.location.pathname.slice(import.meta.env.BASE_URL.length));
/**
 * /marketoutlook, and after the sign-in the Simple view of that wallet. The dashboard takes the page's place without a new page load,
 * because leaving the page would stop a download that has just begun.
 */
function MarketOutlook() {
  const [download, setDownload] = useState<string | null>(null);
  const done = (address: string, link: string) => { window.history.replaceState(null, '', `${import.meta.env.BASE_URL}?wallet=${address}`); window.scrollTo(0, 0); setDownload(link); };
  if (download) return <App notice={<ReportNotice link={download} />} />;
  return <SectionBoundary name="Market outlook"><React.Suspense fallback={<main><p role="status">Loading…</p></main>}><MarketOutlookPage onDone={done} /></React.Suspense></SectionBoundary>;
}
const OptionsPage = React.lazy(() => import('./OptionsPage'));
// Hidden page /admin: for the owner of DeFiMon, after a sign-in. Neither Google Analytics nor our own counts hear of it.
const AdminPage = React.lazy(() => import('./AdminPage').then(m => ({ default: m.AdminPage })));
const adminPage = /^admin\/?$/.test(window.location.pathname.slice(import.meta.env.BASE_URL.length));
if (optionsPage || protocolsPage || marketOutlookPage || vaultPage) countPage(optionsPage ? 'options' : protocolsPage ? 'protocols' : marketOutlookPage ? 'marketoutlook' : 'vault');
if (!optionsPage && !adminPage && initAnalytics()) { if (vaultPage) trackPageView('DeFiMon · Morpho vault'); else if (marketOutlookPage) trackPageView('DeFiMon · Market outlook'); }
createRoot(document.getElementById('root')!).render(<React.StrictMode>{adminPage ? <SectionBoundary name="Admin"><React.Suspense fallback={<main><p role="status">Loading…</p></main>}><AdminPage /></React.Suspense></SectionBoundary> : optionsPage ? <SectionBoundary name="Options"><React.Suspense fallback={<p role="status">Loading paper results…</p>}><OptionsPage /></React.Suspense></SectionBoundary> : <SafetyScoreProvider>{protocolsPage ? <SectionBoundary name="Protocols page"><React.Suspense fallback={<main><p role="status">Loading…</p></main>}><ProtocolsPage /></React.Suspense></SectionBoundary> : marketOutlookPage ? <MarketOutlook /> : vaultPage ? <SectionBoundary name="Morpho vault page"><React.Suspense fallback={<main><p role="status">Loading vault…</p></main>}><MorphoVaultPage /></React.Suspense></SectionBoundary> : <><App /><ReportOffer /></>}<ConsentBanner /></SafetyScoreProvider>}</React.StrictMode>);
