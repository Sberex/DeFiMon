import parameters from '../../config/config.json' with { type: 'json' };
import { configuredTokenRegistry } from '../token-registry.js';
import { chainlinkPrices } from '../price-oracles.js';
import { accountUsdc, leaderPartsUsdc, type HyperliquidAccount, type HyperliquidBalance, type HyperliquidLoan, type HyperliquidMode, type HyperliquidPerp, type HyperliquidResult, type HyperliquidStake, type HyperliquidVault } from '../../src/hyperliquid.js';
import type { MarketFacts } from '../../src/bad-day.js';
import { factsOf } from '../exchanges/client.js';
import { alchemyFetch } from '../nodes.js';
import { alchemyHyperliquid } from '../tx-history/alchemy.js';
import { chainSpotPrices } from './chain-prices.js';
import { createInfo, createNodeInfo, HyperliquidBusy, nodeAnswers, remember, type Info } from './client.js';
import { freeOn, stakeMonth, type StakeEvent, type StakeReward } from './staking.js';
import { leaderPart, vaultMonth, type VaultRecord } from './vaults.js';
/**
 * Reads one wallet's accounts on Hyperliquid's exchange. Nothing is signed.
 *
 * With an Alchemy key everything in the total comes from Alchemy's Hyperliquid node, and coin prices come from the
 * HyperEVM chain. Hyperliquid's own service is then asked only for what the total can do without: its own total to
 * compare with, vault details and funding rates. Without the key, or when the node fails, it is asked for everything.
 *
 * The rule that matters most: in a unified or portfolio-margin account the coin balances already hold the trading equity
 * and its open profit, so the equity of the trading accounts is added only when the account keeps them separate. Every
 * account's sum is then compared with Hyperliquid's own total for it; a difference is reported, never hidden.
 */
export const LIMITS = { subAccounts: parameters.hyperliquid.mostSubAccounts, vaultDetails: parameters.hyperliquid.mostVaultDetails, /** Largest accepted difference from Hyperliquid's own total: prices move between two reads. */ differencePercent: parameters.hyperliquid.differencePercent, differenceUsdc: parameters.hyperliquid.differenceUsdc };
const USDC = 0, HYPE = 150, HLP = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303', ZERO = '0x0000000000000000000000000000000000000000', HOURS_A_YEAR = 24 * 365;

interface Token { index: number; name: string; szDecimals?: number; evmContract: { address: string } | null }
interface SpotMeta { tokens: Token[]; universe: { name: string; index?: number; tokens: [number, number] }[] }
interface Context { coin?: string; markPx: string | null; funding?: string; oraclePx?: string | null; dayNtlVlm?: string }
interface PerpState { marginSummary: { accountValue: string }; crossMarginSummary: { accountValue: string }; crossMaintenanceMarginUsed: string; assetPositions: { position: { coin: string; szi: string; leverage: { type: string; value: number }; maxLeverage?: number; entryPx: string | null; positionValue: string; unrealizedPnl: string; liquidationPx: string | null; marginUsed: string; cumFunding: { sinceOpen: string } } }[] }
interface SpotState { balances: { coin: string; token?: number; total: string }[]; portfolioMarginRatio?: string }
interface LendState { tokenToState: [number, { borrow: { value: string }; supply: { value: string } }][]; healthFactor: string | null }
interface Reserve { borrowYearlyRate: string; supplyYearlyRate: string; ltv: string }
export interface VaultDetails { name: string; leader: string; leaderCommission: number | null; isClosed: boolean; maxDistributable?: number; followerState: { vaultEquity: string; pnl: string; allTimePnl: string; vaultEntryTime: number } | null; portfolio: VaultRecord }
type Portfolio = [string, { accountValueHistory: [number, string][] }][];
interface SubAccount { name: string; subAccountUser: string; clearinghouseState?: { marginSummary?: { accountValue?: string } } }

/** A number the total depends on. Anything unreadable stops the read instead of counting as zero. */
function number(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) throw new Error('Hyperliquid returned an unreadable number');
  return n;
}
const maybe = (value: unknown): number | null => { try { return number(value); } catch { return null; } };
const text = (value: unknown, most = 64) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, most);

/** The price of each coin in USDC, from its own market on Hyperliquid. */
export function spotPrices(meta: SpotMeta, contexts: Context[]): Map<number, number> {
  const mark = new Map(contexts.map(c => [c.coin, maybe(c.markPx)])), prices = new Map([[USDC, 1]]);
  // First the coins traded against USDC, then those traded only against another priced coin.
  for (let pass = 0; pass < 2; pass++) for (const pair of meta.universe) {
    const [base, quote] = pair.tokens, price = mark.get(pair.name), quoted = prices.get(quote);
    if ((pass === 0) === (quote === USDC) && !prices.has(base) && price && price > 0 && quoted) prices.set(base, price * quoted);
  }
  return prices;
}

export interface ReaderOptions {
  /** Hyperliquid's own service. */ info?: Info;
  /** A data provider's node, asked first. Null: none is set up. */ node?: Info | null;
  /** Coin prices without Hyperliquid's service. Used only together with a node. */ chainPrices?: typeof chainSpotPrices;
  now?: () => number; usdcPrice?: () => Promise<number | null>; giveUpMs?: number;
}
const usdcFromChainlink = async () => { const address = configuredTokenRegistry.USDC?.addresses.ethereum; return address ? (await chainlinkPrices.read('ethereum', [address])).get(address.toLowerCase())?.priceUsd ?? null : null; };

export function createHyperliquidReader({ node = null, chainPrices = chainSpotPrices, info: official = createInfo(undefined, node ? { waits: [1_000, 2_000, 4_000] } : {}), now = Date.now, usdcPrice = usdcFromChainlink, giveUpMs = parameters.hyperliquid.giveUpSeconds * 1000 }: ReaderOptions = {}) {
  const MINUTE = 60_000, HOUR = 60 * MINUTE;
  const info: Info = request => node && nodeAnswers(request) ? node<never>(request).catch(() => official<never>(request)) : official(request);
  const markets = remember(HOUR, async () => {
    const [dexes, metas] = await Promise.all([info<({ name: string } | null)[]>({ type: 'perpDexs' }), info<{ collateralToken: number }[]>({ type: 'allPerpMetas' })]);
    if (!Array.isArray(dexes) || !dexes.length || metas.length !== dexes.length) throw new Error('Hyperliquid returned an unreadable market list');
    return dexes.map((d, i) => ({ dex: d?.name ?? null, collateral: metas[i]!.collateralToken }));
  }, now);
  const kinds = remember(HOUR, async () => new Map(await info<[string, string][]>({ type: 'perpCategories' })), now);
  const coins = remember(HOUR, () => info<SpotMeta>({ type: 'spotMeta' }), now);
  const listed = (meta: SpotMeta, contexts: Context[]) => ({ tokens: new Map(meta.tokens.map(t => [t.index, t])), prices: spotPrices(meta, contexts) });
  const spot = remember(MINUTE, async () => {
    if (node) try {
      const meta = await coins(), size = new Map(meta.tokens.map(t => [t.index, t.szDecimals]));
      return listed(meta, await chainPrices(meta.universe.map(u => ({ name: u.name, index: number(u.index), sizeDecimals: number(size.get(u.tokens[0])) }))));
    } catch { /* Hyperliquid's own list has the same prices. */ }
    return listed(...await official<[SpotMeta, Context[]]>({ type: 'spotMetaAndAssetCtxs' }));
  }, now);
  const mids = remember(MINUTE, () => info<Record<string, string>>({ type: 'allMids' }), now);
  const reserves = remember(MINUTE, async () => new Map(await info<[number, Reserve][]>({ type: 'allBorrowLendReserveStates' })), now);
  const fundingByDex = new Map<string, () => Promise<Map<string, { hourly: number | null; facts: MarketFacts }>>>();
  /** Current funding of each market for an hour, what it trades in a day, and its price against the price outside. */
  const funding = (dex: string | null) => {
    const key = dex ?? '';
    if (!fundingByDex.has(key)) fundingByDex.set(key, remember(MINUTE, async () => {
      const [meta, contexts] = await info<[{ universe: { name: string }[] }, Context[]]>({ type: 'metaAndAssetCtxs', ...(dex ? { dex } : {}) });
      return new Map(meta.universe.map((u, i) => [u.name, { hourly: maybe(contexts[i]?.funding), facts: factsOf(maybe(contexts[i]?.dayNtlVlm) ?? NaN, maybe(contexts[i]?.markPx) ?? NaN, maybe(contexts[i]?.oraclePx) ?? NaN) }]));
    }, now));
    return fundingByDex.get(key)!();
  };
  const officialTotal = async (user: string) => {
    const day = new Map(await info<Portfolio>({ type: 'portfolio', user })).get('day'), last = day?.accountValueHistory.at(-1);
    return last ? number(last[1]) : 0;
  };

  /** A vault never changes its name, so one good answer is enough for everyone. */
  const vaultNames = new Map([[HLP, 'Hyperliquidity Provider (HLP)']]);
  async function readVault(user: string, row: { vaultAddress: string; equity: string; lockedUntilTimestamp?: number }, details: boolean, missing: Set<string>): Promise<HyperliquidVault> {
    const locked = row.lockedUntilTimestamp ?? null;
    // Hyperliquid's figure still holds the leader's part of the profit. Its own vault, HLP, takes none.
    const address = row.vaultAddress.toLowerCase(), equity = number(row.equity), base: HyperliquidVault = { address, name: vaultNames.get(address) ?? null, equityUsdc: equity, leaderPartUsdc: address === HLP ? 0 : null, paidUsdc: null, month: null, allTimePnlUsdc: null, since: null, lockedUntil: locked !== null && locked > now() ? locked : null, vaultUsdc: null, payableUsdc: null, leaderFee: null, leads: false, closed: false };
    if (!details) return base;
    try {
      const d = await info<VaultDetails>({ type: 'vaultDetails', vaultAddress: row.vaultAddress, user }), f = d.followerState, fee = maybe(d.leaderCommission), leads = d.leader?.toLowerCase() === user.toLowerCase();
      if (text(d.name)) vaultNames.set(address, text(d.name));
      const worth = maybe(f?.vaultEquity), made = maybe(f?.pnl), paid = worth === null || made === null ? null : worth - made, part = fee === 0 || leads ? 0 : fee === null || paid === null ? base.leaderPartUsdc : leaderPart(fee, equity, paid), allTime = maybe(f?.allTimePnl);
      return { ...base, name: text(d.name) || base.name, equityUsdc: equity - (part ?? 0), leaderPartUsdc: part, paidUsdc: paid, month: vaultMonth(d.portfolio, now()), allTimePnlUsdc: allTime === null ? null : allTime - (part ?? 0), since: f?.vaultEntryTime ?? null,
        vaultUsdc: maybe(new Map(d.portfolio).get('day')?.accountValueHistory.at(-1)?.[1]), payableUsdc: maybe(d.maxDistributable), leaderFee: fee, leads, closed: d.isClosed === true };
    } catch { missing.add('vault details'); return base; }
  }

  const hypeDays = remember(HOUR, async () => new Map((await info<{ t: number; o: string }[]>({ type: 'candleSnapshot', req: { coin: '@107', interval: '1d', startTime: now() - 32 * 24 * HOUR, endTime: now() } })).map(c => [c.t, number(c.o)])), now);
  const jailed = remember(HOUR, async () => new Set((await info<{ validator: string; isJailed: boolean }[]>({ type: 'validatorSummaries' })).filter(v => v.isJailed).map(v => v.validator.toLowerCase())), now);
  /** Coins, rewards and price apart. The coins and their value never wait for the rest. */
  async function readStake(user: string, s: { delegated: string; undelegated: string; totalPendingWithdrawal: string }, price: number | null, missing: Set<string>): Promise<HyperliquidStake | null> {
    const delegated = number(s.delegated), leaving = number(s.totalPendingWithdrawal), amount = delegated + number(s.undelegated) + leaving; if (!(amount > 0)) return null;
    const base: HyperliquidStake = { amount, leaving, valueUsdc: price === null ? null : amount * price, freeOn: null, suspended: null, month: null };
    try {
      const [rewards, events, prices, out, places] = await Promise.all([info<StakeReward[]>({ type: 'delegatorRewards', user }), info<StakeEvent[]>({ type: 'delegatorHistory', user }), hypeDays().catch(() => new Map<number, number>()), jailed().catch(() => null), info<{ validator: string; amount: string }[]>({ type: 'delegations', user }).catch(() => null)]);
      return { ...base, freeOn: leaving > 0 ? freeOn(events, now()) : null, suspended: out && places ? places.reduce((n, p) => n + (out.has(p.validator.toLowerCase()) ? number(p.amount) : 0), 0) : null, month: stakeMonth({ rewards, events, delegated, total: amount, price, prices, now: now() }) };
    } catch { missing.add('staking rewards'); return base; }
  }

  async function readAccount(user: string, name: string | null, officialUsdc: number | null, missing: Set<string>): Promise<HyperliquidAccount> {
    const [list, { tokens, prices }, abstraction, spotState, lend, vaultRows, staking] = await Promise.all([
      markets(), spot(), info<string>({ type: 'userAbstraction', user }), info<SpotState>({ type: 'spotClearinghouseState', user }), info<LendState>({ type: 'borrowLendUserState', user }),
      info<{ vaultAddress: string; equity: string; lockedUntilTimestamp?: number }[]>({ type: 'userVaultEquities', user }), info<{ delegated: string; undelegated: string; totalPendingWithdrawal: string }>({ type: 'delegatorSummary', user }),
    ]);
    const states = await Promise.all(list.map(async m => ({ ...m, state: await info<PerpState>({ type: 'clearinghouseState', user, ...(m.dex ? { dex: m.dex } : {}) }) })));
    const mode: HyperliquidMode = abstraction === 'unifiedAccount' ? 'unified' : abstraction === 'portfolioMargin' ? 'portfolio-margin' : 'separate';
    const token = (index: number) => ({ symbol: text(tokens.get(index)?.name ?? `Coin ${index}`, 24), evmAddress: tokens.get(index)?.evmContract?.address.toLowerCase() ?? null }), value = (index: number, amount: number) => amount === 0 ? 0 : prices.has(index) ? amount * prices.get(index)! : null;

    // Shares in a yes/no question carry "+<id>" as a name and are quoted under "#<id>".
    const outcomes = spotState.balances.some(b => b.token === undefined && number(b.total) !== 0) ? await mids().catch((): Record<string, string> => ({})) : {};
    const balances: HyperliquidBalance[] = spotState.balances.flatMap(b => {
      const amount = number(b.total); if (!amount) return [];
      if (b.token !== undefined) return [{ ...token(b.token), amount, valueUsdc: value(b.token, amount) }];
      const price = maybe(outcomes[b.coin.replace(/^\+/, '#')]);
      return [{ symbol: `Outcome ${text(b.coin, 24)}`, evmAddress: null, amount, valueUsdc: price === null ? null : amount * price, outcome: true }];
    }).sort((a, b) => Math.abs(b.valueUsdc ?? 0) - Math.abs(a.valueUsdc ?? 0));

    let perpUsdc = 0, noCollateralPrice = false; const perps: HyperliquidPerp[] = [], poolOf = new Map<HyperliquidPerp, number>();
    for (const [i, m] of states.entries()) {
      const equity = number(m.state.marginSummary.accountValue), rate = prices.get(m.collateral);
      if (rate === undefined) { if (equity || m.state.assetPositions.length) noCollateralPrice = true; continue; }
      if (mode === 'separate') perpUsdc += equity * rate;
      if (!m.state.assetPositions.length) continue;
      const [rates, category] = await Promise.all([funding(m.dex).catch(() => null), m.dex ? kinds().catch(() => null) : null]);
      for (const { position: p } of m.state.assetPositions) {
        const size = number(p.szi); if (!size) continue;
        const long = size > 0, worth = number(p.positionValue), seen = rates?.get(p.coin), hourly = seen?.hourly ?? null;
        const perp: HyperliquidPerp = {
          coin: text(m.dex ? p.coin.replace(`${m.dex}:`, '') : p.coin, 24), dex: m.dex, kind: !m.dex || category?.get(p.coin) === 'crypto' ? 'crypto' : 'other',
          side: long ? 'long' : 'short', size: Math.abs(size), entryPrice: maybe(p.entryPx), markPrice: worth / Math.abs(size), liquidationPrice: maybe(p.liquidationPx), valueUsdc: worth * rate, unrealizedPnlUsdc: number(p.unrealizedPnl) * rate,
          marginUsdc: number(p.marginUsed) * rate, leverage: number(p.leverage.value), isolated: p.leverage.type === 'isolated',
          // Hyperliquid counts funding as a cost: what was paid is positive there.
          fundingUsdc: -number(p.cumFunding.sinceOpen) * rate, fundingApr: hourly === null ? null : (long ? -1 : 1) * hourly * HOURS_A_YEAR, ...(seen ? { facts: { ...seen.facts } } : {}),
          // Half of the margin that the market's highest leverage asks for.
          needsUsdc: worth * rate / 2 / (maybe(p.maxLeverage) || number(p.leverage.value) || 1), pool: null,
        };
        perps.push(perp); if (!perp.isolated) poolOf.set(perp, mode === 'separate' ? i : mode === 'unified' ? m.collateral : 0);
      }
      if (!rates) missing.add('current funding rates');
    }
    perps.sort((a, b) => b.valueUsdc - a.valueUsdc);

    const active = lend.tokenToState.filter(([, s]) => number(s.supply.value) !== 0 || number(s.borrow.value) !== 0), terms = active.length ? await reserves().catch(() => null) : null;
    const loans: HyperliquidLoan[] = active.map(([index, s]) => {
      const supplied = number(s.supply.value), borrowed = number(s.borrow.value), r = terms?.get(index);
      return { ...token(index), supplied, borrowed, suppliedUsdc: value(index, supplied), borrowedUsdc: value(index, borrowed), supplyApr: maybe(r?.supplyYearlyRate), borrowApr: maybe(r?.borrowYearlyRate), ltv: maybe(r?.ltv) };
    });
    const rows = vaultRows.filter(v => number(v.equity) >= 0.01).sort((a, b) => number(b.equity) - number(a.equity)), [staked, ...vaults] = await Promise.all([readStake(user, staking, prices.get(HYPE) ?? null, missing), ...rows.map((v, i) => readVault(user, v, i < LIMITS.vaultDetails, missing))]);

    // The closest account to a forced closing: used margin against what backs it, for each coin that backs positions.
    const ratios = new Map<number, { used: number; backing: number }>();
    if (mode === 'separate') states.forEach((m, i) => ratios.set(i, { used: number(m.state.crossMaintenanceMarginUsed), backing: number(m.state.crossMarginSummary.accountValue) }));
    else for (const m of states) {
      const row = ratios.get(m.collateral) ?? { used: 0, backing: number(spotState.balances.find(b => b.token === m.collateral)?.total ?? 0) };
      row.used += number(m.state.crossMaintenanceMarginUsed); for (const { position: p } of m.state.assetPositions) if (p.leverage.type === 'isolated') row.backing -= number(p.marginUsed);
      ratios.set(m.collateral, row);
    }
    const used = [...ratios.values()].filter(r => r.used > 0).map(r => r.backing > 0 ? r.used / r.backing : 1), portfolioRatio = maybe(spotState.portfolioMarginRatio);
    const margin = mode === 'portfolio-margin' ? portfolioRatio === null ? null : { ratio: portfolioRatio, limit: 0.95 } : used.length ? { ratio: Math.max(...used), limit: 1 } : null;

    const pools: HyperliquidAccount['pools'] = [], rateOf = (key: number) => prices.get(mode === 'separate' ? states[key]!.collateral : key) ?? 0, whole = perpUsdc + balances.reduce((s, b) => s + (b.valueUsdc ?? 0), 0);
    for (const key of new Set(poolOf.values())) {
      const own = perps.filter(p => poolOf.get(p) === key), r = ratios.get(key), counted = own.reduce((s, p) => s + p.needsUsdc, 0), pm = mode === 'portfolio-margin', needsUsdc = pm ? margin ? whole * margin.ratio / margin.limit : counted : (r?.used ?? 0) * rateOf(key);
      for (const p of own) { p.pool = pools.length; if (counted) p.needsUsdc *= needsUsdc / counted; }
      pools.push({ equityUsdc: pm ? whole : (r?.backing ?? 0) * rateOf(key), needsUsdc, balances: pm });
    }

    const parts = { address: user.toLowerCase(), name, mode, perpUsdc, perps, balances, loans, loanHealthFactor: maybe(lend.healthFactor), vaults, staked, margin, pools };
    const unpriced = balances.filter(b => b.valueUsdc === null).length + (mode === 'portfolio-margin' ? 0 : loans.filter(l => l.suppliedUsdc === null || l.borrowedUsdc === null).length) + (staked && staked.valueUsdc === null ? 1 : 0) + (noCollateralPrice ? 1 : 0);
    return { ...parts, netUsdc: accountUsdc(parts), unpriced, officialUsdc };
  }

  async function read(wallet: string): Promise<HyperliquidResult> {
    const user = wallet.toLowerCase(), warnings: string[] = [], missing = new Set<string>(), updatedAt = () => new Date(now()).toISOString();
    try {
      const role = node ? await node<{ role: string }>({ type: 'userRole', user }).then(r => r.role, () => null) : null;
      if (role === 'missing') return { status: 'ok', updatedAt: updatedAt(), warnings, usdcUsd: null, accounts: [] };
      // With a node the account itself is read there, so a missing total only means there is nothing to compare with.
      const total = (account: string) => officialTotal(account).catch(error => { if (node) return null; throw error; });
      const [main, subs] = await Promise.all([total(user), info<SubAccount[] | null>({ type: 'subAccounts', user })]);
      const totals = await Promise.all((subs ?? []).map(async s => ({ address: s.subAccountUser, name: text(s.name, 40) || 'Sub-account', official: await officialTotal(s.subAccountUser).catch(() => null), trading: maybe(s.clearinghouseState?.marginSummary?.accountValue) ?? 0 })));
      const unread = node ? 0 : totals.filter(t => t.official === null).length, size = (t: typeof totals[number]) => t.official ?? t.trading;
      const used = totals.filter(t => t.official || node && t.official === null).sort((a, b) => size(b) - size(a)), skipped = used.slice(LIMITS.subAccounts);
      if (unread) warnings.push(`${unread} sub-account${unread === 1 ? '' : 's'} could not be read and ${unread === 1 ? 'is' : 'are'} not in the total.`);
      if (skipped.length) warnings.push(`Only the ${LIMITS.subAccounts} largest sub-accounts are read. ${skipped.length} more${skipped.some(t => t.official === null) ? '' : ` with about ${Math.round(skipped.reduce((s, t) => s + t.official!, 0)).toLocaleString('en-US')} USDC`} ${skipped.length === 1 ? 'is' : 'are'} not in the total.`);
      const wanted: { address: string; name: string | null; official: number | null }[] = [...(main === 0 ? [] : [{ address: user, name: null, official: main }]), ...used.slice(0, LIMITS.subAccounts)];
      if (!wanted.length) return { status: warnings.length ? 'partial' : 'ok', updatedAt: updatedAt(), warnings, usdcUsd: null, accounts: [] };
      // A vault's own address trades with its depositors' money, which is nobody's net value.
      if (role ? role === 'vault' : main !== 0 && await official<VaultDetails | null>({ type: 'vaultDetails', vaultAddress: user, user: ZERO })) return { status: 'ok', updatedAt: updatedAt(), warnings: ['This address is a Hyperliquid vault. Its money belongs to the depositors, so it is not counted here.'], usdcUsd: null, accounts: [] };
      const [price, ...answers] = await Promise.all([usdcPrice().catch(() => null), ...wanted.map(a => readAccount(a.address, a.name, a.official, missing).catch(() => null))]);
      // Without Hyperliquid's own total an unused account shows only once it is read.
      const empty = (a: HyperliquidAccount) => a.officialUsdc === null && !a.unpriced && !a.netUsdc && !a.perps.length && !a.balances.length && !a.loans.length && !a.vaults.length;
      const accounts = answers.filter(a => a !== null && !empty(a)) as HyperliquidAccount[], who = (a: HyperliquidAccount) => a.name ? `Sub-account ${a.name}` : 'The main account', failed = answers.filter(a => a === null).length;
      if (failed) warnings.push(`${failed} account${failed === 1 ? '' : 's'} could not be read and ${failed === 1 ? 'is' : 'are'} not in the total.`);
      if (price === null) warnings.push('The dollar price of USDC could not be read, so nothing here is in the net value.');
      let off = false, before = false;
      for (const a of accounts) {
        if (a.officialUsdc === null) missing.add('Hyperliquid’s own total to compare with');
        // Hyperliquid's own total holds the leaders' part of the profit as well.
        const ours = a.netUsdc + leaderPartsUsdc(a), difference = a.officialUsdc === null ? 0 : Math.abs(ours - a.officialUsdc), scale = Math.max(Math.abs(a.officialUsdc ?? 0), a.perps.reduce((s, p) => s + p.valueUsdc, 0) / 10);
        if (difference > Math.max(LIMITS.differenceUsdc, scale * LIMITS.differencePercent / 100)) { off = true; warnings.push(`${who(a)}: DeFiMon counts ${Math.round(ours).toLocaleString('en-US')} USDC, Hyperliquid says ${Math.round(a.officialUsdc!).toLocaleString('en-US')}.`); }
        const open = a.vaults.filter(v => v.leaderPartUsdc === null).length; if (open) { before = true; warnings.push(`${who(a)}: the leader’s part of the profit could not be read for ${open} vault${open === 1 ? '' : 's'}. The value there is before it, so it can be too high.`); }
        if (a.unpriced) warnings.push(`${who(a)}: ${a.unpriced} balance${a.unpriced === 1 ? '' : 's'} without a price ${a.unpriced === 1 ? 'is' : 'are'} not in the total.`);
      }
      if (missing.size) warnings.push(`Not read this time: ${[...missing].join(', ').replace(/, ([^,]*)$/, ' and $1')}. ${before ? 'Nothing else in the value is affected' : 'The value is not affected'}.`);
      if (!accounts.length && !failed) return { status: warnings.length ? 'partial' : 'ok', updatedAt: updatedAt(), warnings, usdcUsd: price, accounts: [] };
      if (!accounts.length) return { status: 'error', updatedAt: updatedAt(), warnings, usdcUsd: price, accounts: [] };
      return { status: off || before || failed || unread || skipped.length || price === null || accounts.some(a => a.unpriced) ? 'partial' : 'ok', updatedAt: updatedAt(), warnings: [...new Set(warnings)], usdcUsd: price, accounts };
    } catch (error) { return unavailableHyperliquid(now(), error instanceof HyperliquidBusy); }
  }

  /** The rest of the wallet check waits for this read, so it gives up after a while. */
  return async function readHyperliquid(wallet: string): Promise<HyperliquidResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<HyperliquidResult>(resolve => { timer = setTimeout(() => resolve(unavailableHyperliquid(now())), giveUpMs); });
    try { return await Promise.race([read(wallet), tooLong]); } finally { clearTimeout(timer); }
  };
}
const UNREAD = 'Hyperliquid could not be read. What this wallet holds there is unknown. Refresh to try again.';
const BUSY = 'Hyperliquid is getting too many requests and did not answer. What this wallet holds there is unknown. Refresh in a minute to try again.';
export const unavailableHyperliquid = (at = Date.now(), busy = false): HyperliquidResult => ({ status: 'error', updatedAt: new Date(at).toISOString(), warnings: [busy ? BUSY : UNREAD], usdcUsd: null, accounts: [] });
const nodeUrl = alchemyHyperliquid();
export const readHyperliquid = createHyperliquidReader({ node: nodeUrl ? createNodeInfo(nodeUrl, alchemyFetch) : null });
