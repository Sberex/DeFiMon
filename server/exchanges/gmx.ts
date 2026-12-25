import { encodeAbiParameters, keccak256, parseAbi, type Abi, type Address, type Hex } from 'viem';
import type { ExchangeAccount, ExchangeCoin, ExchangeResult, ExchangeShare, ExchangeTrade } from '../../src/exchanges.js';
import { equityOf } from '../../src/exchanges.js';
import { networkExplorers } from '../../src/networks.js';
import { readAll, reader, split, whole, type Read } from '../liquidity/reads.js';
import type { ChainClient } from '../rpc.js';
import { configuredTokenRegistry, configuredWalletTokens } from '../token-registry.js';
import { EXCHANGES, label, need, num, remember, type Ask } from './client.js';
/**
 * GMX on Arbitrum and Avalanche. Everything about a wallet is read from the contracts, so GMX does not learn which address is
 * looked at. Its service is asked for markets and prices only, which are the same for everybody. Every trade has money of its
 * own, often BTC or ETH, and that money moves with its price.
 */
const APP = 'https://app.gmx.io', USD = 30, SHARE = 18, DAY = 86_400, HOLDS = 100, ZERO: Address = '0x0000000000000000000000000000000000000000';
const CHAINS = {
  arbitrum: {
    name: 'Arbitrum', service: 'https://arbitrum-api.gmxinfra.io/', reader: '0xAda708aFf0f1D784D28cd8Ff4d6D977fF9599e5D', store: '0xFD70de6b91282D8017aA4E741e9Ae325CAb992d8', referrals: '0xe6fab3F0c7199b0d34d7FbE83394fc0e0D06e99d',
    gmx: '0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a', escrowed: '0xf42Ae1D54fd613C9bb14810b0588FaAa09a426cA', staked: '0x908C4D94D34924765f1eDc22A1DD098397c59dD4', extended: '0x0755D33e45eD2B874c9ebF5B279023c8Bd1e5E93', router: '0xF6Ba2B1a33c5bdA5D7Cd5FD971E859430F465719',
    vesters: ['0x199070DDfd1CFb69173aa2F7e20906F26B363004', '0xA75287d2f8b217273E7FCD7E86eF07D33972042E', '0x7c100c0F55A15221A4c1C5a25Db8C98A81df49B2', '0x0ccF3836DAd54eD9abcc6C5D5dB0Ccd19291B4F6'],
  },
  avalanche: {
    name: 'Avalanche', service: 'https://avalanche-api.gmxinfra.io/', reader: '0x9390285097B4a1997B91F61AF756DCD2509FcD0F', store: '0x2F0b22339414ADeD7D5F06f9D604c7fF5b2fe3f6', referrals: '0x827ed045002ecdabeb6e2b0d1604cf5fc3d322f8',
    gmx: '0x62edc0692BD897D2295872a9FFCac5425011c661', escrowed: '0xFf1489227BbAAC61a9209A08929E4c2a526DdD17', staked: '0x2bD10f8E93B3669b6d42E74eEedC65dd1B0a1342', extended: '0xB0D12Bf95CC1341d6C845C978daaf36F70b5910d', router: '0xcA9b890200c9de2fD36a69f0EDaE22665DC729cD',
    vesters: ['0x472361d3cA5F49c8E633FB50385BfaD1e018b445', '0x62331A7Bd1dfB3A7642B7db50B5509E57CA3154A', '0x754eC029EF9926184b4CFDeA7756FbBAE7f326f7', '0x3A664088D3db8Cc13d5201cB28E70176D4DDd0f1'],
  },
} as const;
export type GmxChain = keyof typeof CHAINS;
export const gmxChains = Object.keys(CHAINS) as GmxChain[];
const POSITION = '((address account, address market, address collateralToken) addresses, (uint256 sizeInUsd, uint256 sizeInTokens, uint256 collateralAmount, int256 pendingImpactAmount, int256 realizedUncappedPnlUsd, int256 realizedPnlUsd, uint256 cappedPnlPoolTokenAmount, uint256 borrowingFactor, uint256 fundingFeeAmountPerSize, uint256 longTokenClaimableFundingAmountPerSize, uint256 shortTokenClaimableFundingAmountPerSize, uint256 increasedAtTime, uint256 decreasedAtTime, int256 cappedPnlReferencePoolPnlUsd, uint256 cappedPnlAllowancePerPrice) numbers, (bool isLong) flags)';
const BOTH = '(uint256 min, uint256 max)', PRICES = `(${BOTH} indexTokenPrice, ${BOTH} longTokenPrice, ${BOTH} shortTokenPrice)`;
const FEES = `((bytes32 referralCode, address affiliate, address trader, uint256 totalRebateFactor, uint256 affiliateRewardFactor, uint256 adjustedAffiliateRewardFactor, uint256 traderDiscountFactor, uint256 totalRebateAmount, uint256 traderDiscountAmount, uint256 affiliateRewardAmount) referral, (uint256 traderTier, uint256 traderDiscountFactor, uint256 traderDiscountAmount) pro, (uint256 fundingFeeAmount, uint256 claimableLongTokenAmount, uint256 claimableShortTokenAmount, uint256 latestFundingFeeAmountPerSize, uint256 latestLongTokenClaimableFundingAmountPerSize, uint256 latestShortTokenClaimableFundingAmountPerSize) funding, (uint256 borrowingFeeUsd, uint256 borrowingFeeAmount, uint256 borrowingFeeReceiverFactor, uint256 borrowingFeeAmountForFeeReceiver) borrowing, (address uiFeeReceiver, uint256 uiFeeReceiverFactor, uint256 uiFeeAmount) ui, (uint256 liquidationFeeUsd, uint256 liquidationFeeAmount, uint256 liquidationFeeReceiverFactor, uint256 liquidationFeeAmountForFeeReceiver) liquidation, ${BOTH} collateralTokenPrice, uint256 positionFeeFactor, uint256 protocolFeeAmount, uint256 positionFeeReceiverFactor, uint256 feeReceiverAmount, uint256 feeAmountForPool, uint256 positionFeeAmountForPool, uint256 positionFeeAmount, uint256 totalCostAmountExcludingFunding, uint256 totalCostAmount, uint256 totalDiscountAmount, bool balanceWasImproved)`;
export const gmxAbi: Abi = parseAbi([
  `function getAccountPositions(address dataStore, address account, uint256 start, uint256 end) view returns (${POSITION}[])`,
  `function getAccountPositionInfoList(address dataStore, address referralStorage, address account, address[] markets, ${PRICES}[] marketPrices, address uiFeeReceiver, uint256 start, uint256 end) view returns ((bytes32 positionKey, ${POSITION} position, ${FEES} fees, (int256 priceImpactUsd, uint256 executionPrice, bool balanceWasImproved, int256 proportionalPendingImpactUsd, int256 totalImpactUsd, uint256 priceImpactDiffUsd) executionPriceResult, int256 basePnlUsd, int256 uncappedBasePnlUsd, int256 pnlAfterPriceImpactUsd, int256 positionValueInUsd)[])`,
  `function getMarketTokenPrice(address dataStore, (address marketToken, address indexToken, address longToken, address shortToken) market, ${BOTH} indexTokenPrice, ${BOTH} longTokenPrice, ${BOTH} shortTokenPrice, bytes32 pnlFactorType, bool maximize) view returns (int256, (int256 poolValue, int256 longPnl, int256 shortPnl, int256 netPnl, uint256 longTokenAmount, uint256 shortTokenAmount, uint256 longTokenUsd, uint256 shortTokenUsd, uint256 totalBorrowingFees, uint256 borrowingFeePoolFactor, uint256 impactPoolAmount, uint256 lentImpactPoolAmount))`,
  'function getAccountOrders(address dataStore, address account, uint256 start, uint256 end) view returns ((bytes32 orderKey, ((address account, address receiver, address cancellationReceiver, address callbackContract, address uiFeeReceiver, address market, address initialCollateralToken, address[] swapPath) addresses, (uint8 orderType, uint8 decreasePositionSwapType, uint256 sizeDeltaUsd, uint256 initialCollateralDeltaAmount, uint256 triggerPrice, uint256 acceptablePrice, uint256 executionFee, uint256 callbackGasLimit, uint256 minOutputAmount, uint256 uiFeeFactor, uint256 updatedAtTime, uint256 validFromTime, uint256 srcChainId) numbers, (bool isLong, bool shouldUnwrapNativeToken, bool isFrozen, bool autoCancel) flags, bytes32[] dataList) order)[])',
  'function getUint(bytes32) view returns (uint256)', 'function balanceOf(address) view returns (uint256)', 'function depositBalances(address, address) view returns (uint256)', 'function claimable(address) view returns (uint256)',
  'function pendingUnstakeAmount(address) view returns (uint256)', 'function unstakeRequestKeys(address) view returns (bytes32[])', 'function getUnstakeRequest(bytes32) view returns ((uint256 amount, uint256 requestedAt))', 'function unstakeDelay() view returns (uint256)',
  'function balances(address) view returns (uint256)', 'function cumulativeClaimAmounts(address) view returns (uint256)', 'function claimedAmounts(address) view returns (uint256)',
] as string[]);
const ask = reader(gmxAbi), named = (name: string): Hex => keccak256(encodeAbiParameters([{ type: 'string' }], [name]));
const CLAIMABLE = named('CLAIMABLE_FUNDING_AMOUNT'), INSIDE = named('MULTICHAIN_BALANCE'), LEAST = named('MIN_COLLATERAL_USD'), LEAST_PART = named('MIN_COLLATERAL_FACTOR_FOR_LIQUIDATION'), PAYOUT = named('MAX_PNL_FACTOR_FOR_WITHDRAWALS');
/** Where the store keeps a number. */
const key = (name: Hex, ...addresses: string[]): Hex => keccak256(encodeAbiParameters([{ type: 'bytes32' }, ...addresses.map(() => ({ type: 'address' }))], [name, ...addresses as Address[]]));
export const gmxKeys = { claimable: (market: string, token: string, wallet: string) => key(CLAIMABLE, market, token, wallet), inside: (wallet: string, token: string) => key(INSIDE, wallet, token), leastUsd: LEAST, leastPart: (market: string) => key(LEAST_PART, market) };
interface Market { address: Address; name: string; index: Address; long: Address; short: Address; /** Costs of holding for a year, as fractions of the size: funding and the fee for borrowing. Minus: this side receives. */ costLong: number; costShort: number; poolLong: number; poolShort: number }
interface Coin { address: Address; symbol: string; decimals: number }
interface Glv { address: Address; name: string; long: Address; short: Address; markets: { address: string; usd: number }[] }
interface World { markets: Map<string, Market>; coins: Map<string, Coin>; glvs: Glv[] }
interface Price { min: bigint; max: bigint }
type Pair = { min: bigint; max: bigint };
interface RawPosition { addresses: { market: Address; collateralToken: Address }; numbers: { sizeInUsd: bigint; sizeInTokens: bigint; collateralAmount: bigint }; flags: { isLong: boolean } }
interface RawOrder { order: { addresses: { initialCollateralToken: Address }; numbers: { orderType: number; initialCollateralDeltaAmount: bigint } } }
/** Orders to sell or to close take their coins from the trade. All others hold coins of their own until they are filled: swaps, and orders that open a trade or add to one. */
const HOLDS_COINS = new Set([0, 1, 2, 3, 8]);
interface RawInfo { position: RawPosition; fees: { funding: { fundingFeeAmount: bigint; claimableLongTokenAmount: bigint; claimableShortTokenAmount: bigint }; borrowing: { borrowingFeeUsd: bigint }; positionFeeAmount: bigint; totalDiscountAmount: bigint }; executionPriceResult: { totalImpactUsd: bigint }; basePnlUsd: bigint }
const STABLE = /^(USDC|USDT|USDG|USDe|DAI)(\.e)?$/, notCrypto = new Set(EXCHANGES.notCrypto);
const lower = (a: string) => a.toLowerCase() as Address, usd = (value: bigint) => whole(value, USD), total = (all: number[]) => all.reduce((s, x) => s + x, 0);
/** "BTC/USD [WBTC.b-USDC]": what it follows. A pool for swaps only follows nothing. */
const follows = (name: string) => /^([^/\s]+)\/USD/.exec(name)?.[1]?.replace(/\.v\d+$/, '') ?? null;

export function createGmx(service: Ask, clientOf: (chain: GmxChain) => ChainClient, chains: readonly GmxChain[] = gmxChains, now: () => number = Date.now) {
  const keep = EXCHANGES.marketsMinutes * 60_000;
  const worlds = Object.fromEntries(chains.map(id => [id, remember(keep, async (): Promise<World> => {
    const url = CHAINS[id].service, [m, t, g] = await Promise.all([
      service<{ markets: { name: string; marketToken: Address; indexToken: Address; longToken: Address; shortToken: Address; netRateLong: string; netRateShort: string; poolAmountLong: string; poolAmountShort: string }[] }>(`${url}markets/info`),
      service<{ tokens: { symbol: string; address: Address; decimals: number }[] }>(`${url}tokens`), service<{ glvs: { name: string; glvToken: Address; longToken: Address; shortToken: Address; markets: { address: Address; balanceUsd: string }[] }[] }>(`${url}glvs/info`),
    ]);
    const known = new Map(configuredWalletTokens(id).map(x => [x.address.toLowerCase(), x.symbol]));
    return {
      markets: new Map(m.markets.map(x => [lower(x.marketToken), { address: lower(x.marketToken), name: label(x.name), index: lower(x.indexToken), long: lower(x.longToken), short: lower(x.shortToken), costLong: num(x.netRateLong) / 10 ** USD, costShort: num(x.netRateShort) / 10 ** USD, poolLong: num(x.poolAmountLong), poolShort: num(x.poolAmountShort) }])),
      coins: new Map(t.tokens.map(x => [lower(x.address), { address: lower(x.address), symbol: known.get(lower(x.address)) ?? label(x.symbol), decimals: need(x.decimals, label(x.symbol)) }])),
      glvs: g.glvs.map(x => ({ address: lower(x.glvToken), name: label(x.name), long: lower(x.longToken), short: lower(x.shortToken), markets: x.markets.map(y => ({ address: lower(y.address), usd: num(y.balanceUsd) / 10 ** USD })) })),
    };
  }, 3 * keep, now)])) as Record<GmxChain, () => Promise<World>>;

  async function read(id: GmxChain, wallet: Address, miss: (text: string) => void): Promise<{ account: ExchangeAccount | null; shares: ExchangeShare[] }> {
    const c = CHAINS[id], client = clientOf(id), [world, block] = await Promise.all([worlds[id](), client.getBlock()]), at = block.number, markets = [...world.markets.values()], store = (k: Hex): Read => ask(c.store, 'getUint', [k]);
    const inside = [...new Set([...markets.flatMap(m => [m.long, m.short]), ...world.glvs.map(g => g.address), ...markets.map(m => m.address)])], funds = markets.flatMap(m => [...new Set([m.long, m.short])].map(token => ({ market: m.address, token })));
    const pools: { address: Address; name: string }[] = [...markets, ...world.glvs];
    const groups: Read[][] = [
      [ask(c.reader, 'getAccountPositions', [c.store, wallet, 0n, BigInt(HOLDS)]), ask(c.reader, 'getAccountOrders', [c.store, wallet, 0n, BigInt(HOLDS)])], pools.map(p => ask(p.address, 'balanceOf', [wallet])), funds.map(f => store(key(CLAIMABLE, f.market, f.token, wallet))), inside.map(token => store(key(INSIDE, wallet, token))),
      [ask(c.staked, 'depositBalances', [wallet, c.gmx]), ask(c.staked, 'depositBalances', [wallet, c.escrowed]), ask(c.escrowed, 'balanceOf', [wallet]), ask(c.staked, 'claimable', [wallet]), ask(c.router, 'pendingUnstakeAmount', [wallet]), ask(c.extended, 'claimable', [wallet])],
      c.vesters.flatMap(v => [ask(v, 'balances', [wallet]), ask(v, 'cumulativeClaimAmounts', [wallet]), ask(v, 'claimedAmounts', [wallet])]),
    ];
    const [[raw, asked], held, waits, stored, stake, vest] = split(await readAll(client, groups.flat(), at), groups.map(g => g.length)) as [unknown[], (bigint | null)[], (bigint | null)[], (bigint | null)[], (bigint | null)[], (bigint | null)[]];
    if (!raw) throw new Error(`GMX on ${c.name} did not answer`);
    const positions = raw as RawPosition[], big = (x: bigint | null | undefined) => x ?? 0n, unread = [...held, ...waits, ...stored, ...stake, ...vest].filter(x => x === null).length;
    const orders = ((asked ?? []) as RawOrder[]).filter(o => HOLDS_COINS.has(o.order.numbers.orderType) && o.order.numbers.initialCollateralDeltaAmount > 0n); if (asked === null) miss(`Orders on GMX (${c.name}) could not be read. Money that waits in them is not in the total.`);
    if (unread) miss(`${unread} balances on GMX (${c.name}) could not be read. The total may be too low.`);
    const extra = big(stake[5]), turning = total(c.vesters.map((_, i) => whole(big(vest[3 * i]) + big(vest[3 * i + 1]) - big(vest[3 * i + 2]), SHARE)));
    const inAccount = new Map(inside.map((token, i) => [token, big(stored[i])])), poolUnits = pools.map((p, i) => big(held[i]) + (inAccount.get(p.address) ?? 0n)), hasStake = stake.some(x => big(x) > 0n) || turning > 0;
    if (!positions.length && !orders.length && !poolUnits.some(x => x > 0n) && !waits.some(x => big(x) > 0n) && !stored.some(x => big(x) > 0n) && !hasStake) return { account: null, shares: [] };

    // Only now prices are needed. They come with a lower and a higher end, and what the wallet owns counts at the lower one.
    const tickers = new Map((await service<{ tokenAddress: Address; minPrice: string; maxPrice: string }[]>(`${c.service}prices/tickers`)).map((t): [string, Price] => [lower(t.tokenAddress), { min: BigInt(t.minPrice), max: BigInt(t.maxPrice) }]));
    const priceOf = (address: string): Price => { const p = tickers.get(address); if (!p || p.min <= 0n) throw new Error(`GMX has no price for ${world.coins.get(address)?.symbol ?? address}`); return p; }, coinOf = (address: string): Coin => { const x = world.coins.get(lower(address)); if (!x) throw new Error(`GMX does not list ${address}`); return x; };
    const worth = (address: string, amount: bigint) => usd(amount * priceOf(address).min), unit = (address: string) => usd(priceOf(address).min * 10n ** BigInt(coinOf(address).decimals)), triple = (m: Market): { indexTokenPrice: Pair; longTokenPrice: Pair; shortTokenPrice: Pair } => ({ indexTokenPrice: priceOf(m.index), longTokenPrice: priceOf(m.long), shortTokenPrice: priceOf(m.short) });
    const used = [...new Set(positions.map(p => lower(p.addresses.market)))].map(a => { const m = world.markets.get(a); if (!m) throw new Error('GMX does not list a market of this wallet'); return m; }), mine = markets.filter((_, i) => poolUnits[i]! > 0n);
    const swapOnly = (m: Market) => m.index === ZERO, poolPrice = (m: Market) => { const p = swapOnly(m) ? { indexTokenPrice: { min: 0n, max: 0n }, longTokenPrice: priceOf(m.long), shortTokenPrice: priceOf(m.short) } : triple(m); return ask(c.reader, 'getMarketTokenPrice', [c.store, { marketToken: m.address, indexToken: m.index, longToken: m.long, shortToken: m.short }, p.indexTokenPrice, p.longTokenPrice, p.shortTokenPrice, PAYOUT, false]); };
    const more: Read[][] = [
      used.length ? [ask(c.reader, 'getAccountPositionInfoList', [c.store, c.referrals, wallet, used.map(m => m.address), used.map(triple), ZERO, 0n, BigInt(HOLDS)])] : [], [store(LEAST), ...used.map(m => store(key(LEAST_PART, m.address)))], mine.map(poolPrice),
      big(stake[4]) > 0n ? [ask(c.router, 'unstakeRequestKeys', [wallet])] : [], [ask(c.router, 'unstakeDelay')],
    ];
    const [info, least, prices, keys, delay] = split(await readAll(client, more.flat(), at), more.map(g => g.length));

    const list = used.length ? info[0] as RawInfo[] | null : []; if (!list || list.length !== positions.length) throw new Error(`GMX on ${c.name} did not value the positions`);
    const collateral = new Map<string, bigint>(), trades = list.map((p): ExchangeTrade => {
      const n = p.position.numbers, long = p.position.flags.isLong, m = world.markets.get(lower(p.position.addresses.market))!, own = lower(p.position.addresses.collateralToken), token = coinOf(m.index), coin = coinOf(own), mark = usd((long ? priceOf(m.index).min : priceOf(m.index).max) * 10n ** BigInt(token.decimals));
      const size = whole(n.sizeInTokens, token.decimals), entered = usd(n.sizeInUsd), put = worth(own, n.collateralAmount), profit = usd(p.basePnlUsd), borrow = usd(p.fees.borrowing.borrowingFeeUsd), funding = worth(own, p.fees.funding.fundingFeeAmount), claim = worth(m.long, p.fees.funding.claimableLongTokenAmount) + (m.long === m.short ? 0 : worth(m.short, p.fees.funding.claimableShortTokenAmount));
      const fee = worth(own, p.fees.positionFeeAmount - p.fees.totalDiscountAmount), impact = usd(p.executionPriceResult.totalImpactUsd), minimum = least[0] === null ? null : usd(least[0] as bigint), part = least[1 + used.indexOf(m)] as bigint | null, needs = minimum === null || part === null ? null : Math.max(minimum, entered * usd(part));
      if (needs === null) miss(`GMX’s limit for ${m.name} is missing, so the distance to a forced close is not known.`);
      collateral.set(own, (collateral.get(own) ?? 0n) + n.collateralAmount);
      // The price at which the money of the trade, after its fees, falls to the limit. Money in the coin itself moves with it.
      const sameCoin = own === m.index || coin.symbol === token.symbol || !!token.symbol && configuredTokenRegistry[coin.symbol]?.peg?.replace('Savings ', '') === token.symbol, left = (sameCoin ? 0 : put - funding) - borrow - fee + Math.min(0, impact), units = size + (sameCoin ? (long ? 1 : -1) * (put - funding) / mark : 0), close = needs === null || !(units > 0) ? null : long ? (entered + needs - left) / units : (entered - needs + left) / units;
      return {
        id: `${id}:${m.address}:${own}:${long ? 'long' : 'short'}`, market: m.name, coin: follows(m.name) ?? token.symbol, kind: notCrypto.has(follows(m.name) ?? '') ? 'other' : 'crypto', side: long ? 'long' : 'short', size, sizeUsd: size * mark, entryPrice: size ? entered / size : null, markPrice: mark,
        valueUsd: Math.max(-put, profit - borrow - funding), isolatedUsd: Math.max(0, put + profit - borrow - funding), maintenanceUsd: needs, closePrice: close !== null && close > 0 ? close : null, closeWorkedOut: true, leverage: put + profit - borrow - funding > 0 ? size * mark / (put + profit - borrow - funding) : null,
        priceUsd: profit, fundingUsd: claim - funding - borrow, fundingWaits: true, fundingApr: Number.isFinite(long ? m.costLong : m.costShort) ? -(long ? m.costLong : m.costShort) : null, closingCostUsd: Math.max(0, fee - impact), margin: { symbol: coin.symbol, usd: put, stable: STABLE.test(coin.symbol) || STABLE.test(world.coins.get(own)!.symbol), sameCoin },
      };
    }).sort((a, b) => b.sizeUsd - a.sizeUsd);
    const claims = total(list.map(p => { const m = world.markets.get(lower(p.position.addresses.market))!; return worth(m.long, p.fees.funding.claimableLongTokenAmount) + (m.long === m.short ? 0 : worth(m.short, p.fees.funding.claimableShortTokenAmount)); })) + total(funds.map((f, i) => big(waits[i]) > 0n ? worth(f.token, big(waits[i])) : 0));
    const asCoin = (address: string, amount: bigint, backs: number, note?: string): ExchangeCoin => { const x = coinOf(address), value = worth(address, amount); return { symbol: x.symbol, address: x.address, amount: whole(amount, x.decimals), priceUsd: unit(address), valueUsd: value, backs, stable: STABLE.test(x.symbol), ...(note ? { note } : {}) }; };
    const waiting = new Map<string, bigint>(); for (const { order } of orders) { const own = lower(order.addresses.initialCollateralToken); waiting.set(own, (waiting.get(own) ?? 0n) + order.numbers.initialCollateralDeltaAmount); }
    const coins = [...[...waiting].map(([a, n]) => asCoin(a, n, 0, 'Waits in open orders')), ...[...collateral].map(([a, n]) => asCoin(a, n, 1)), ...[...inAccount].filter(([a, n]) => n > 0n && !pools.some(p => p.address === a)).map(([a, n]) => asCoin(a, n, 0))].sort((a, b) => b.valueUsd! - a.valueUsd!);
    const account: ExchangeAccount | null = trades.length || coins.length || claims >= EXCHANGES.smallestUsd ? { id, name: c.name, coins, trades, waitingUsd: claims, equityUsd: equityOf({ coins, trades, waitingUsd: claims }), ownTotalUsd: null, month: null } : null;

    // Shares of the pools that stand against the traders, at the lower of GMX's two prices.
    const parts = (m: Market, value: number) => { const long = worth(m.long, BigInt(Math.round(m.poolLong || 0))), short = m.long === m.short ? 0 : worth(m.short, BigInt(Math.round(m.poolShort || 0))), all = long + short; return !(all > 0) ? [] : [{ address: m.long, usd: value * long / all }, ...(short > 0 ? [{ address: m.short, usd: value * short / all }] : [])]; };
    const mix = (all: { address: Address; usd: number }[]) => { const by = new Map<Address, number>(); for (const p of all) by.set(p.address, (by.get(p.address) ?? 0) + p.usd); return [...by].map(([address, value]) => { const x = coinOf(address); return { symbol: x.symbol, address, usd: value, stable: STABLE.test(x.symbol) }; }); };
    const share = (address: Address, name: string, units: bigint, value: number | null, holds: { address: Address; usd: number }[], inWallet: bigint | null | undefined): ExchangeShare => ({ id: address, name, kind: 'pool', url: `${networkExplorers[c.name]}/token/${address}`, amount: whole(units, SHARE), symbol: name.split(' ')[0]!, coin: 'USDC', valueUsd: value, paidUsd: null, resultUsd: null, wayOut: 'At once, as far as the pool has free coins', waitDays: 0, freeOn: null, notes: [`On ${c.name}. It earns the traders’ fees and stands against their trades.`], holds: mix(holds), ...(inWallet ? { token: { chain: c.name, address } } : {}) });
    const shares: ExchangeShare[] = [];
    const real = (s: ExchangeShare) => { if (s.valueUsd === null || s.valueUsd >= EXCHANGES.smallestUsd) shares.push(s); };
    mine.forEach((m, i) => { const answer = prices[i] as readonly [bigint, unknown] | null, units = poolUnits[markets.indexOf(m)]!, value = answer && answer[0] > 0n ? whole(units, SHARE) * usd(answer[0]) : null; if (value === null) miss(`GM ${m.name} could not be valued. It is left out of the total.`); real(share(m.address, `GM ${m.name}`, units, value, value === null ? [] : parts(m, value), held[markets.indexOf(m)])); });
    world.glvs.forEach((g, i) => { const units = poolUnits[markets.length + i]!; if (units <= 0n) return; const price = tickers.get(g.address), value = price && price.min > 0n ? whole(units, SHARE) * usd(price.min * 10n ** BigInt(SHARE)) : null, all = total(g.markets.map(x => x.usd)); if (value === null) miss(`${g.name} could not be valued. It is left out of the total.`);
      real(share(g.address, g.name, units, value, value === null || !(all > 0) ? [] : g.markets.flatMap(x => { const m = world.markets.get(x.address); return m && x.usd > 0 ? parts(m, value * x.usd / all) : []; }), held[markets.length + i])); });

    if (hasStake) {
      const price = usd(priceOf(lower(c.gmx)).min * 10n ** BigInt(SHARE)), days = delay[0] === null ? null : Math.round(Number(delay[0]) / DAY), asked = whole(big(stake[4]), SHARE), ids = (keys[0] as Hex[] | null) ?? [];
      const requests = ids.length ? (await readAll(client, ids.map(k => ask(c.router, 'getUnstakeRequest', [k])), at)).filter(x => x !== null) as { amount: bigint; requestedAt: bigint }[] : [], free = requests.map(r => Number(r.requestedAt) + Number(delay[0] ?? 0)).sort((a, b) => a - b)[0];
      const row = (part: string, name: string, amount: number, symbol: string, wayOut: string, waitDays: number | null, notes: string[]) => { if (amount * price >= EXCHANGES.smallestUsd) shares.push({ id: `${id}:${part}`, name, kind: 'stake', url: `${APP}/#/stake`, amount, symbol, coin: 'GMX', valueUsd: amount * price, paidUsd: null, resultUsd: null, wayOut, ...(waitDays === null ? {} : { waitDays }), freeOn: null, notes }); };
      const leave = days === null ? 'After a waiting time' : `${days} days after you ask for it`, turns = 'It becomes GMX, one for one, over a year. It can’t be sold before';
      row('staked', `Staked GMX on ${c.name}`, whole(big(stake[0]), SHARE), 'GMX', leave, days, ['GMX collects the rewards and pays them only when GMX costs $90. They are not in the value.', ...(asked > 0 ? [`You asked for ${asked.toLocaleString('en-US', { maximumFractionDigits: 2 })} of your stake back.${free ? ` The first part is free on ${new Date(free * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}.` : ''}`] : [])]);
      row('escrowed', `Staked esGMX on ${c.name}`, whole(big(stake[1]), SHARE), 'esGMX', turns, 365, []); row('escrowed-wallet', `esGMX on ${c.name}`, whole(big(stake[2]) + big(stake[3]), SHARE), 'esGMX', turns, 365, big(stake[3]) > 0n ? ['Rewards that are ready to collect are in it.'] : []);
      row('turning', `esGMX that turns into GMX on ${c.name}`, turning, 'esGMX', 'A part every day, over a year', 365, []); row('rewards', `Rewards of staked GMX on ${c.name}`, whole(extra, SHARE), 'GMX', 'At once', 0, []);
    }
    return { account, shares };
  }

  return async function readGmx(address: string): Promise<ExchangeResult> {
    const result: ExchangeResult = { exchange: 'gmx', url: APP, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] }, miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    const all = await Promise.all(chains.map(id => read(id, address as Address, miss).catch(error => { console.warn(`GMX on ${id}:`, error instanceof Error ? error.message.slice(0, 120) : 'unknown'); return null; })));
    if (all.every(r => r === null)) throw new Error('GMX did not answer');
    all.forEach((r, i) => { if (!r) return miss(`GMX on ${CHAINS[chains[i]!].name} did not answer. What the wallet has there is not in the total.`); if (r.account) result.accounts.push(r.account); result.shares.push(...r.shares); });
    result.shares.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)); return result;
  };
}
