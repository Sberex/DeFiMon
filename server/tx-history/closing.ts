import { networkNetValues } from '../../src/network-net-values.js';
import { merklBalanceTotals } from '../../src/merkl-totals.js';
import { networkOrder, networkNames, portfolioNetwork } from '../../src/networks.js';
import { portfolioTotals } from '../../src/portfolio-totals.js';
import type { MerklRewards, NetworkId, Portfolio } from '../../src/types.js';
import type { WalletMonthsReport } from '../../src/wallet-months.js';

const cents = (v: number) => Math.round(v * 100);

/** The input is the same screened portfolio used by Wallet Overview. Keep replay
 * prices in the performance calculation. Only replace the final balance column. */
export function closeAtOverview(report: WalletMonthsReport, portfolio: Portfolio, rewards: MerklRewards | null) {
  const last = report.months.at(-1), end = report.columns.length - 1;
  if (!last || report.closing || (rewards && rewards.address.toLowerCase() !== report.address.toLowerCase()) || portfolio.address.toLowerCase() !== report.address.toLowerCase() ||
      Math.floor(Date.parse(portfolio.updatedAt)/1000) !== Math.floor(Date.parse(report.anchor.savedAt)/1000))
    throw new Error('History closing balance requires the matching wallet and valuation time.');
  const totals = portfolioTotals(portfolio, rewards);
  if (totals.netPortfolioValue === null || !Number.isFinite(totals.netPortfolioValue))
    throw new Error('Wallet Overview has no checked closing value.');
  const target = cents(totals.netPortfolioValue);
  const breakdown = networkNetValues(portfolio, rewards);
  const raw = new Map(breakdown.map(row => [portfolioNetwork(row.chain), row.netValueUsd]));
  const check = cents(breakdown.reduce((sum,row) => sum + row.netValueUsd, 0));
  if (check !== target) throw new Error('Wallet Overview network values do not reconcile with the checked subtotal.');
  const previous = last.netValueEnd;
  const networks = networkOrder.filter(n => report.networks.includes(n) || raw.has(n) ||
    portfolio.networks?.some(x => x.chain === networkNames[n]) || portfolio.wallets?.some(x => x.chain === networkNames[n]));
  const unavailable = networks.filter(n => portfolio.networks?.some(x => x.chain === networkNames[n] && x.status === 'error'));
  const missing = networks.filter(n => !report.networks.includes(n) && !unavailable.includes(n));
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
  if (actual !== target) throw new Error('Closing network balances differ from Wallet Overview.');
  last.netValueEnd = actual / 100;
  last.valuationAdjustment = (actual - cents(previous)) / 100;
  const statement = report.statement?.at(-1); if (statement) { statement.closing = last.netValueEnd; statement.valuationAdjustment = last.valuationAdjustment; }
  report.closing = {
    overviewUsd: target / 100, replayUsd: previous, differenceUsd: (actual - target) / 100,
    partial: totals.partialCoverage,
    closingOnly: missing, unavailable, valuedAt: portfolio.updatedAt,
    fallback: !!report.anchor.file && report.anchor.file !== 'fresh wallet check',
  };

  // Reuse matching rows when possible. A receipt token or an unsupported position
  // can have a different representation in Overview, so never retain both marks.
  for (const h of report.holdings) { h.amounts[end] = null; h.usd[end] = null; }
  function put(network: NetworkId, location: string, label: string, token: string, symbol: string, amount: number | null, usd: number | null) {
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
  for (const u of portfolio.uniswap ?? []) for (const p of u.positions) {
    if (p.netValueUsd === null) continue;
    const loc = 'univ' + u.version + ':' + (p.tokenId ?? p.id);
    const label = 'Uniswap v' + u.version + ' · ' + p.tokens.map(t => t.symbol).join('/');
    for (const t of p.tokens) put(u.network,loc,label,t.address,t.symbol,t.balance + (t.fees ?? 0),(t.valueUsd ?? 0) + (t.feesUsd ?? 0));
  }
  for (const r of merklBalanceTotals(rewards,portfolio.address).networks) {
    const value = r.unclaimedUsd + r.pendingUsd;
    put(portfolioNetwork(r.chain),'merkl','Merkl rewards not claimed yet','usd','USD',value,value);
  }
  report.holdings = report.holdings.filter(h => h.amounts.some(a => a !== null));
}
