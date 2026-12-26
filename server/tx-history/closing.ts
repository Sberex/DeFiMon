import { networkNetValues } from '../../src/network-net-values.js';
import { lenderRewards } from '../../src/lender-rewards.js';
import { merklBalanceTotals } from '../../src/merkl-totals.js';
import { hyperliquidTotals } from '../../src/hyperliquid.js';
import { accountValue, exchangeNames, exchangeValue, type ExchangeResult } from '../../src/exchanges.js';
import { historyPlaces, isExchangeId, isNetworkId, placeNames, portfolioNetwork, type HistoryPlace } from '../../src/networks.js';
import { portfolioTotals } from '../../src/portfolio-totals.js';
import { EXCHANGE, EXCHANGE_ACCOUNT, exchangeAccount } from './types.js';
import { isFollowed } from '../exchanges/payments.js';
import { ownPart } from '../exchanges/readings.js';
import { closingRows } from './yieldbasis.js';
import { isShares } from '../../src/shares.js';
import type { MerklRewards, Portfolio } from '../../src/types.js';
import type { WalletMonthsReport } from '../../src/wallet-months.js';

const cents = (v: number) => Math.round(v * 100);
/** An exchange is a place of its own: `portfolioNetwork` alone would put its money on Ethereum. */
const placeOf = (chain: string): HistoryPlace => historyPlaces.find(p => !isNetworkId(p) && placeNames[p] === chain) ?? portfolioNetwork(chain);

/** The input is the same screened portfolio used by Wallet overview. Keep replay
 * prices in the performance calculation. Only replace the final balance column. */
export function closeAtOverview(report: WalletMonthsReport, portfolio: Portfolio, rewards: MerklRewards | null) {
  const last = report.months.at(-1), end = report.columns.length - 1;
  if (!last || report.closing || (rewards && rewards.address.toLowerCase() !== report.address.toLowerCase()) || portfolio.address.toLowerCase() !== report.address.toLowerCase() ||
      Math.floor(Date.parse(portfolio.updatedAt)/1000) !== Math.floor(Date.parse(report.anchor.savedAt)/1000))
    throw new Error('History closing balance requires the matching wallet and valuation time.');
  const totals = portfolioTotals(portfolio, rewards);
  if (totals.netPortfolioValue === null || !Number.isFinite(totals.netPortfolioValue))
    throw new Error('Wallet overview has no checked closing value.');
  const target = cents(totals.netPortfolioValue);
  const breakdown = networkNetValues(portfolio, rewards);
  const raw = new Map<HistoryPlace, number>();
  for (const row of breakdown) raw.set(placeOf(row.chain), (raw.get(placeOf(row.chain)) ?? 0) + row.netValueUsd);
  // Pool shares that lie in the wallet are coins of their network where the replay follows them, and not a part of the exchange as well.
  const inWallet = (portfolio.exchanges ?? []).flatMap(r => r.status === 'error' ? [] : r.shares.flatMap(s => {
    const network = s.token && portfolioNetwork(s.token.chain), token = s.token?.address.toLowerCase(); if (!network || !s.valueUsd || !report.holdings.some(h => h.network === network && h.location === 'wallet' && h.token === token && h.usd[report.columns.length - 1] !== null)) return [];
    return [{ exchange: r.exchange, id: s.id, network, token: token!, symbol: s.symbol, amount: s.amount, usd: s.valueUsd }];
  }));
  for (const s of inWallet) { raw.set(s.network, (raw.get(s.network) ?? 0) + s.usd); raw.set(s.exchange, (raw.get(s.exchange) ?? 0) - s.usd); if (!cents(raw.get(s.exchange)!)) raw.delete(s.exchange); }
  const outside = (r: ExchangeResult): ExchangeResult => ({ ...r, shares: r.shares.filter(s => !inWallet.some(x => x.exchange === r.exchange && x.id === s.id)) });
  const check = cents(breakdown.reduce((sum,row) => sum + row.netValueUsd, 0));
  if (check !== target) throw new Error('Wallet overview network values do not reconcile with the checked subtotal.');
  const previous = last.netValueEnd;
  const exchange = hyperliquidTotals(portfolio.hyperliquid), exchangeUnread = !!portfolio.hyperliquid && !exchange.hasKnown;
  const replayed = (n: HistoryPlace) => report.networks.includes(n), unread = (n: HistoryPlace) => isExchangeId(n) && !!portfolio.exchanges?.some(r => r.exchange === n && r.status === 'error');
  const networks = historyPlaces.filter(n => replayed(n) || raw.has(n) || n === 'hyperliquid' && exchangeUnread || unread(n) ||
    portfolio.networks?.some(x => x.chain === placeNames[n]) || portfolio.wallets?.some(x => x.chain === placeNames[n]));
  const unavailable = networks.filter(n => n === 'hyperliquid' ? exchangeUnread : isExchangeId(n) ? unread(n) : portfolio.networks?.some(x => x.chain === placeNames[n] && x.status === 'error'));
  const missing = networks.filter(n => !replayed(n) && !unavailable.includes(n));
  // Round cumulative totals so that the displayed networks add up to the cent.
  let running = 0;
  for (const network of networks) {
    let row = report.netValueByChain.find(r => r.network === network);
    if (!row) {
      row = { network, values: report.columns.map(() => 0), other: report.columns.map(() => 0) };
      report.netValueByChain.push(row);
    }
    const before = cents(running);
    running += raw.get(network) ?? 0;
    row.values[end] = (cents(running) - before) / 100;
    row.other[end] = 0;
  }
  const actual = report.netValueByChain.reduce((s,r) => s + cents(r.values[end]),0);
  if (actual !== target) throw new Error('Closing network balances differ from Wallet overview.');
  last.netValueEnd = actual / 100;
  const adjustment = (actual - cents(previous)) / 100, added = (before: number | undefined, more: number) => Math.round(((before ?? 0) + more) * 100) / 100;
  last.valuationAdjustment = added(last.valuationAdjustment, adjustment);
  const withoutHistory = report.netValueByChain.reduce((s, r) => s + (missing.includes(r.network) ? cents(r.values[end] ?? 0) : 0), 0) / 100
    // Shares without a past price that lie in the wallet, on an exchange that is followed.
    + (portfolio.exchanges ?? []).filter(r => isFollowed(r.exchange) && replayed(r.exchange) && r.status !== 'error').reduce((s, r) => s + cents(exchangeValue(outside(r)) - exchangeValue(ownPart(r))), 0) / 100;
  const statement = report.statement?.at(-1); if (statement) { statement.closing = last.netValueEnd; statement.valuationAdjustment = last.valuationAdjustment; if (withoutHistory) statement.closingOnlyUsd = added(statement.closingOnlyUsd, withoutHistory); }
  report.closing = {
    overviewUsd: target / 100, replayUsd: previous, differenceUsd: (actual - target) / 100,
    partial: totals.partialCoverage,
    closingOnly: missing, unavailable, valuedAt: portfolio.updatedAt,
    fallback: !!report.anchor.file && report.anchor.file !== 'fresh wallet check',
  };

  // Reuse matching rows when possible. A receipt token or an unsupported position
  // can have a different representation in Overview, so never retain both marks.
  for (const h of report.holdings) { h.amounts[end] = null; h.usd[end] = null; }
  function put(network: HistoryPlace, location: string, label: string, token: string, symbol: string, amount: number | null, usd: number | null) {
    if (!networks.includes(network) || (!amount && !usd)) return;
    token = token.toLowerCase();
    let h = report.holdings.find(r => r.network === network && r.location === location && r.token === token);
    if (!h) {
      h = {network, location, label, token, symbol, amounts: report.columns.map(() => null), usd: report.columns.map(() => null)};
      report.holdings.push(h);
    }
    h.amounts[end] = (h.amounts[end] ?? 0) + (amount ?? 0);
    if (usd !== null) h.usd[end] = (cents(h.usd[end] ?? 0) + cents(usd))/100;
  }
  for (const w of portfolio.wallets ?? []) for (const t of w.tokens) {
    if (!t.excludedReason) put(portfolioNetwork(w.chain),'wallet','Wallet',t.address,t.symbol,t.balance,t.valueUsd);
  }
  for (const protocol of portfolio.protocols) {
    if (protocol.status !== 'ok' && protocol.status !== 'partial') continue;
    const n = portfolioNetwork(protocol.chain ?? portfolio.chain);
    for (const p of protocol.positions) {
      if (p.suppliedUsd === null || p.debtUsd === null) continue;
      const id = p.id.toLowerCase(), market = p.marketAddress?.toLowerCase();
      const loc = id.startsWith('aave-v4-0x') ? 'aave4:' + id.slice(8)
        : protocol.id === 'compound' ? 'comet:' + id
        : /^(morpho|lido-lend)-market-/.test(id) && market ? 'morpho:' + market + ':' + id.split('-').at(-1)
        : id;
      const label = protocol.name + ' · ' + p.label;
      const value = p.suppliedUsd - p.debtUsd;
      const parts = p.assets.map(a => ({a, balance:(a.supplied ?? 0) - (a.borrowed ?? 0)}));
      if (parts.some(({a,balance}) => balance && a.priceUsd === null) ||
          cents(parts.reduce((s,{a,balance}) => s + balance * (a.priceUsd ?? 0),0)) !== cents(value)) {
        put(n,loc,label,'usd','USD',value,value);
      } else for (const {a,balance} of parts) put(n,loc,label,a.address,a.symbol,balance,balance * (a.priceUsd ?? 0));
    }
  }
  for (const r of portfolio.rysk ?? []) for (const p of r.positions) {
    if (p.state === 'settled' || p.netUsd === null) continue;
    put(r.network, 'rysk:' + p.id, 'Rysk V12 · ' + p.underlying.symbol, 'usd', 'USD', p.netUsd, p.netUsd);
  }
  // Its past is one figure for the whole account, so its end is one as well.
  if (replayed('hyperliquid')) put('hyperliquid', EXCHANGE, EXCHANGE_ACCOUNT.label, 'usd', 'USD', exchange.valueUsd, exchange.valueUsd);
  else for (const [id, label, usd] of [['trading', 'Trading account and coins', exchange.tradingUsd], ['loans', 'Lending', exchange.loansUsd], ['vaults', 'Vaults', exchange.vaultsUsd], ['staked', 'Staked HYPE', exchange.stakedUsd]] as const)
    put('hyperliquid', `hyperliquid:${id}`, label, 'usd', 'USD', usd, usd);
  for (const s of inWallet) put(s.network, 'wallet', 'Wallet', s.token, s.symbol, s.amount, s.usd);
  for (const answer of portfolio.exchanges ?? []) if (answer.status !== 'error') {
    const r = outside(answer); if (replayed(r.exchange)) { put(r.exchange, exchangeAccount(r.exchange).id, EXCHANGE_ACCOUNT.label, 'usd', 'USD', exchangeValue(r), exchangeValue(r)); continue; }
    for (const a of r.accounts) put(r.exchange, `${r.exchange}:${a.id}`, `${exchangeNames[r.exchange]} · ${a.name ?? 'Trading account'}`, 'usd', 'USD', accountValue(a), accountValue(a));
    for (const s of r.shares) put(r.exchange, `${r.exchange}:${s.id}`.toLowerCase(), `${exchangeNames[r.exchange]} · ${s.name}`, 'usd', 'USD', s.valueUsd, s.valueUsd);
  }
  for (const u of portfolio.uniswap ?? []) for (const p of u.positions) {
    if (p.netValueUsd === null) continue;
    const loc = 'univ' + u.version + ':' + (p.tokenId ?? p.id);
    const label = 'Uniswap v' + u.version + ' · ' + p.tokens.map(t => t.symbol).join('/');
    for (const t of p.tokens) put(u.network,loc,label,t.address,t.symbol,t.balance + (t.fees ?? 0),(t.valueUsd ?? 0) + (t.feesUsd ?? 0));
  }
  for (const r of portfolio.liquidity ?? []) for (const p of r.positions) if (p.netValueUsd !== null) if (r.exchange === 'yieldbasis') for (const x of closingRows(p)) put(r.network, x.location, x.label, x.token, x.symbol, x.amount, x.usd);
  else put(r.network, isShares(r) ? `${r.exchange}-share:${p.id}` : `pool:${r.exchange}:${p.id}`, `${r.name} · ${p.name ?? p.tokens.map(t => t.symbol).join('/')}`, 'usd', 'USD', p.netValueUsd, p.netValueUsd);
  for (const r of merklBalanceTotals(rewards,portfolio.address).networks) {
    const value = r.unclaimedUsd + r.pendingUsd;
    put(portfolioNetwork(r.chain),'merkl','Merkl rewards not claimed yet','usd','USD',value,value);
  }
  for (const r of lenderRewards(portfolio.protocols).rows) if (r.valueUsd) put(portfolioNetwork(r.chain ?? portfolio.chain), `${r.protocolId}:rewards`, `${r.protocol} · rewards not claimed yet`, r.address, r.symbol, r.claimable, r.valueUsd);
  report.holdings = report.holdings.filter(h => h.amounts.some(a => a !== null));
}
