import { describe, expect, it } from 'vitest';
import type { Address } from 'viem';
import { readCTokenLender } from '../server/adapters/ctokens';
import { blocksPerYear } from '../server/block-time';
import { clearLosses } from '../server/ctoken-losses';
import { allLent, lostShare } from '../server/ctokens';
import { ctokenLender, ctokenLenders, ctokenProtocols, type CTokenLender } from '../server/deployments/ctoken-lenders';
import { createLiquidityAlertReader } from '../server/liquidity-alert-reader';
import { createCTokenMarketReader } from '../server/market-ctokens';
import { expandTargets } from '../server/market-readers';
import { createMonthRates } from '../server/month-rates';
import { networks } from '../server/networks';
import { applyPeggedRisk } from '../server/risk';
import type { ChainClient } from '../server/rpc';
import { createSavingsRateService } from '../server/savings-rates';
import { configuredTokenRegistry } from '../server/token-registry';
import { createUtilizationAlertReader } from '../server/utilization-alert-reader';
import { marketAlertsSupported } from '../src/alert-support';
import { forcedSaleCost } from '../src/forced-sale';
import { readersWithPlaces } from '../src/merkl-wallet';
import { countPoolLosses, poolLossText } from '../src/pool-loss';
import { positionLinks } from '../src/position-links';
import { badDebtReasons, besideBadDebt } from '../src/risk-assessment';
import { borrowerProtocolId } from '../src/strategy-borrowers';
import type { Asset, NetworkId, Position } from '../src/types';

const wallet = `0x${'1'.repeat(40)}` as const, oracle = `0x${'0'.repeat(39)}c`, E18 = 10n ** 18n, YEAR = 365 * 86_400;
const a = (n: number) => `0x${n.toString(16).padStart(40, 'a')}` as Address, group = (name: string, network: NetworkId) => configuredTokenRegistry[name]!.addresses[network]! as Address;
/** A market lends `coin`. Amounts are whole coins, rates are for a year, the wallet's part is `held` and `owed`. */
interface Market { at: Address; coin: Address | null; symbol: string; decimals: number; price: number; cash: number; loans: number; limit: number; held?: number; owed?: number; bad?: number; closed?: boolean; borrowCap?: bigint }
interface Book { markets: Market[]; entered: Address[]; /** What the lender says the wallet may still borrow, in dollars. */ room: number }
const seconds = 10n, per = (yearly: number) => BigInt(Math.round(yearly * 1e18 / YEAR));
/** A lender with Compound v2's code whose markets charge 4% and pay 2%. What it doesn't have, it refuses, as the real ones do. */
function chain(lender: CTokenLender, book: Book) {
  const raw = (x: number | undefined, m: Market) => BigInt(Math.round((x ?? 0) * 1e6)) * 10n ** BigInt(m.decimals) / 1_000_000n, find = (address: unknown) => book.markets.find(m => m.at.toLowerCase() === String(address).toLowerCase());
  const answer = ({ address, functionName, args = [] }: { address: string; functionName: string; args?: readonly unknown[] }): unknown => {
    const m = find(address), about = find(args[0]) ?? find(args[1]), coin = book.markets.find(x => (x.coin ?? networks[lender.network].wrappedNative).toLowerCase() === address.toLowerCase());
    if (m) switch (functionName) {
      case 'underlying': if (!m.coin) throw Error('This market lends the network’s own coin'); return m.coin;
      case 'accrueInterest': return 0n;
      case 'getAccountSnapshot': return [0n, raw(m.held, m) / 2n, raw(m.owed, m), 2n * E18];
      case 'exchangeRateStored': return 2n * E18;
      case 'getCash': return raw(m.cash, m); case 'totalBorrows': return raw(m.loans, m); case 'totalReserves': return 0n;
      case 'badDebt': if (m.bad === undefined) throw Error('Not counted'); return raw(m.bad, m);
      case 'interestRateModel': return a(999);
      case 'supplyRatePerTimestamp': case 'supplyRatePerBlock': return per(0.02) * (functionName.endsWith('Block') ? seconds : 1n);
      case 'borrowRatePerTimestamp': case 'borrowRatePerBlock': return per(0.04) * (functionName.endsWith('Block') ? seconds : 1n);
      default: throw Error(functionName);
    }
    if (coin) { if (functionName === 'decimals') return coin.decimals; if (functionName === 'symbol') return coin.coin ? coin.symbol : `W${coin.symbol}`; throw Error(functionName); }
    if (address === a(999)) {
      // 2% to start with, 10% at 80% borrowed, 100% when all is borrowed.
      if (functionName === 'kink') return 8n * E18 / 10n;
      if (functionName === 'getBorrowRate') { const [cash, loans] = args as bigint[], use = Number(loans!) / Number(cash! + loans!); return per(use <= 0.8 ? 0.02 + use * 0.1 : 0.1 + (use - 0.8) * 4.5); }
      throw Error(functionName);
    }
    if (functionName === 'getUnderlyingPrice') return BigInt(Math.round(about!.price * 1e6)) * 10n ** BigInt(30 - about!.decimals);
    switch (functionName) {
      case 'getAllMarkets': return book.markets.map(x => x.at); case 'getAssetsIn': return book.entered; case 'oracle': return oracle;
      case 'liquidationIncentiveMantissa': return 11n * E18 / 10n;
      case 'markets': return lender.limits === 'two' ? [true, BigInt(about!.limit * 1e6) * 10n ** 12n / 2n, BigInt(about!.limit * 1e6) * 10n ** 12n] : [true, BigInt(about!.limit * 1e6) * 10n ** 12n];
      case 'getAccountLiquidity': { const room = BigInt(Math.round(book.room * 1e6)) * 10n ** 12n; return [0n, room > 0n ? room : 0n, room < 0n ? -room : 0n]; }
      case 'borrowCaps': return about!.borrowCap ?? (lender.limits === 'one' ? 0n : (1n << 256n) - 1n); case 'supplyCaps': return lender.limits === 'one' ? 0n : (1n << 256n) - 1n;
      case 'isDeprecated': return !!about!.closed; case 'mintGuardianPaused': case 'borrowGuardianPaused': case 'actionPaused': return false;
      default: throw Error(functionName);
    }
  };
  return {
    getChainId: async () => networks[lender.network].id, getBlockNumber: async () => 1_000_000n, getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: blockNumber * seconds }),
    readContract: async (call: never) => answer(call), call: async () => { throw Error('No rewards contract here'); },
    multicall: async ({ contracts, allowFailure }: { contracts: never[]; allowFailure: boolean }) => contracts.map(c => { try { const result = answer(c); return allowFailure ? { status: 'success', result } : result; } catch (error) { if (!allowFailure) throw error; return { status: 'failure', error }; } }),
  } as unknown as ChainClient;
}
const benqi = ctokenLender('benqi', 'avalanche')!, old = ctokenLender('compound-v2', 'ethereum')!, venusEth = ctokenLender('venus', 'ethereum')!, moonwell = ctokenLender('moonwell', 'base')!;
const usdc = (more: Partial<Market> = {}): Market => ({ at: a(1), coin: group('USDC', 'avalanche'), symbol: 'USDC', decimals: 6, price: 1, cash: 600, loans: 400, limit: 0.8, ...more });
const avax = (more: Partial<Market> = {}): Market => ({ at: a(2), coin: null, symbol: 'AVAX', decimals: 18, price: 30, cash: 90, loans: 10, limit: 0.5, ...more });
const usdt = (more: Partial<Market> = {}): Market => ({ at: a(3), coin: group('USDT', 'avalanche'), symbol: 'USDt', decimals: 6, price: 1, cash: 500, loans: 500, limit: 0, ...more });
const read = async (lender: CTokenLender, book: Book) => (await readCTokenLender(chain(lender, book), wallet, 1_000_000n, lender.network, lender.protocol)).positions[0]!;
const held = (p: Position, symbol: string) => p.assets.find(x => x.symbol === symbol)!;

describe('an account at a lender with Compound v2’s code', () => {
  it('counts as collateral only what the wallet switched on, and takes the health factor from the lender', async () => {
    // $100 of USDC carries $80, the AVAX backs nothing. The loan is $40, so $40 more could be lost: a health factor of 2.
    const p = await read(benqi, { markets: [usdc({ held: 100 }), avax({ held: 10 }), usdt({ owed: 40 })], entered: [a(1)], room: 40 });
    expect(p).toMatchObject({ id: 'benqi-main', label: 'Core markets', suppliedUsd: 400, debtUsd: 40, healthFactor: 2, risk: 'lower', liquidationModel: 'linear', collateralValueUsd: 100, receiptTokens: [a(1), a(2), a(3)] });
    expect(held(p, 'USDC')).toMatchObject({ supplied: 100, collateral: true, liquidationThreshold: 0.8, liquidationPriceUsd: 0.5 });
    // The market of the network's own coin is read as the wrapped coin, under the coin's own name.
    expect(held(p, 'AVAX')).toMatchObject({ supplied: 10, address: networks.avalanche.wrappedNative, collateral: false, liquidationThreshold: null }); expect(p.notes.join(' ')).toMatch(/AVAX does not back this loan/);
    expect(held(p, 'USDC').supplyRate!.apr).toBeCloseTo(0.02, 6); expect(held(p, 'USDt').borrowRate!.apr).toBeCloseTo(0.04, 6);
    expect(p.forcedSale!.closes).toBe('half'); expect(p.forcedSale!.allBelow).toBe(0); expect(p.forcedSale!.penalty).toBeCloseTo(0.1, 9);
  });
  it('keeps the lender’s own figure and leaves out liquidation prices when the limits of the coins don’t add up to it', async () => {
    const p = await read(benqi, { markets: [usdc({ held: 100 }), usdt({ owed: 40 })], entered: [a(1)], room: 20 });
    expect(p.healthFactor).toBe(1.5); expect(p.liquidationModel).toBe('unavailable'); expect(held(p, 'USDC').liquidationPriceUsd).toBeNull();
  });
  it('says so when anybody may close the loan, and no milder label replaces it', async () => {
    const p = await read(old, { markets: [usdc({ coin: group('USDC', 'ethereum'), held: 100 }), usdt({ coin: group('USDT', 'ethereum'), owed: 40, closed: true })], entered: [a(1)], room: 40 });
    expect(p).toMatchObject({ healthFactor: 2, risk: 'liquidatable', closableAnyTime: true, forcedSale: { closes: 'all' } }); expect(p.notes.join(' ')).toMatch(/lets anybody close loans in it at any time/);
    const pegged = applyPeggedRisk(p, 'ethereum'); expect(pegged.riskBands).toBe('pegged'); expect(pegged.risk).toBe('liquidatable'); expect(applyPeggedRisk({ ...p, closableAnyTime: undefined }, 'ethereum').risk).toBe('lower');
  });
  it('puts one coin in two markets on one row, and keeps both markets', async () => {
    const coin = group('WBTC', 'ethereum'), p = await read(old, { markets: [usdc({ at: a(11), coin, symbol: 'WBTC', decimals: 8, held: 3, limit: 0.8 }), usdc({ at: a(12), coin, symbol: 'WBTC', decimals: 8, held: 1, limit: 0.4 })], entered: [a(11), a(12)], room: 0 });
    expect(p.assets).toHaveLength(1); expect(p.assets[0]).toMatchObject({ supplied: 4, ctokens: [{ market: a(11), supplied: 3 }, { market: a(12), supplied: 1 }] }); expect(p.assets[0]!.liquidationThreshold).toBeCloseTo(0.7, 9); expect(p.risk).toBe('no-debt');
  });
  it('closes half of a loan at a time, however late it is', () => {
    // Aave closes a loan of $100 at a health factor of 0.9 at once, for $10. Here $50, $25 and $12.50 go: then what is left is healthy again.
    const rule = { penalty: 0.1, closes: 'half' as const }; expect(forcedSaleCost(rule, 0.9, 100, 112.5)).toBeCloseTo(10, 9); expect(forcedSaleCost({ ...rule, allBelow: 0 }, 0.9, 100, 112.5)).toBeCloseTo(8.75, 9);
  });
});
describe('losses that lenders have', () => {
  it('counts a loan as paid only as far as its collateral is worth, also when that lies in a market with losses', () => {
    // Market A and B owe their lenders $100 each. The first borrower owes B $50 with nothing behind it. The second owes A $50 against
    // $60 lent to B, the third owes B $45 against $50 lent to A. With losses a and b: a = (60b − 10) / 100, b = (45 + 50a) / 100.
    const [first, second] = clearLosses([{ held: [0, 0], owed: [0, 50] }, { held: [0, 60], owed: [50, 0] }, { held: [50, 0], owed: [0, 45] }], [100, 100]);
    expect(second).toBeCloseTo(0.4 / 0.7, 6); expect(first).toBeCloseTo(0.6 * 0.4 / 0.7 - 0.1, 6); expect(clearLosses([{ held: [100], owed: [80] }], [100])).toEqual([0]);
  });
  it('reads them from the market’s books, or takes what DeFiMon counted', () => {
    const m = { market: a(1), cash: 100n, borrowed: 500n, reserves: 0n };
    expect(allLent({ ...m, badDebt: 400n })).toBe(1000n); expect(lostShare(venusEth, { ...m, badDebt: 400n })).toBe(0.4); expect(lostShare(benqi, { ...m, badDebt: null })).toBeUndefined();
    const [market, share] = Object.entries(moonwell.losses!.share).find(([, x]) => x > 0.5)!; expect(lostShare(moonwell, { ...m, market: market as Address, badDebt: null })).toBe(share);
    for (const x of Object.values(moonwell.losses!.share)) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
  });
  const lent = (more: Partial<Asset> = {}): Asset => ({ symbol: 'USDC', address: a(1), supplied: 1_000, borrowed: 0, priceUsd: 1, collateral: true, liquidationThreshold: 0.8, liquidationPriceUsd: null, poolLoss: 0.6, poolFree: 0, paperInterest: true, supplyRate: { apr: 0.16, note: '' }, supplyRate30d: 0.15, ...more });
  const account = (assets: Asset[], more: Partial<Position> = {}): Position => ({ id: 'moonwell-main', label: '', suppliedUsd: assets.reduce((s, x) => s + x.supplied * x.priceUsd!, 0), debtUsd: assets.reduce((s, x) => s + x.borrowed * x.priceUsd!, 0), healthFactor: null, risk: 'unknown', notes: [], assets, ...more });
  it('counts the part that can be paid back, and none of the interest that nobody pays', () => {
    const p = countPoolLosses(account([lent()])), row = p.assets[0]!;
    expect(p.suppliedUsd).toBeCloseTo(400, 9); expect(row).toMatchObject({ uncovered: 600, supplyRate: { apr: 0 }, supplyRate30d: 0 }); expect(row.supplyRate!.note).toContain('16%'); expect(poolLossText(row)).toMatch(/40% of it is counted, without the interest/);
    // A deposit that the market can pay out now counts in full, and so does its interest.
    expect(countPoolLosses(account([lent({ poolFree: 1_000 })])).assets[0]).toMatchObject({ supplied: 1_000, supplyRate: { apr: 0.16 } });
    // Where the lost loans were written off, the others still pay.
    expect(countPoolLosses(account([lent({ paperInterest: undefined })])).assets[0]).toMatchObject({ uncovered: 600, supplyRate: { apr: 0.16 } });
  });
  it('is a bad debt when the collateral that is left is worth less than the loan', () => {
    const debt: Asset = { symbol: 'WETH', address: a(2), supplied: 0, borrowed: 0.25, priceUsd: 2_000, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null }, free = lent({ symbol: 'DAI', address: a(5), supplied: 50, collateral: false, liquidationThreshold: null, poolLoss: 0, poolFree: 50 });
    const p = countPoolLosses(account([lent(), debt, free], { healthFactor: 1.6, collateralValueUsd: 1_000 }));
    expect(badDebtReasons('moonwell', p)).toHaveLength(1); expect(besideBadDebt('moonwell', p)!.suppliedUsd).toBeCloseTo(50, 9); expect(badDebtReasons('moonwell', { ...p, collateralValueUsd: undefined })).toHaveLength(1);
    expect(badDebtReasons('moonwell', countPoolLosses(account([lent({ poolLoss: 0.4 }), debt], { collateralValueUsd: 1_000 })))).toEqual([]);
  });
});
it('counts a rate per block with the blocks that the network really makes', async () => {
  // One block in 10 seconds here. The answer is kept, so a second question asks nothing.
  let asked = 0; const client = { getBlock: async ({ blockNumber }: { blockNumber: bigint }) => { asked++; return { number: blockNumber, timestamp: blockNumber * 10n }; } } as unknown as ChainClient;
  expect(await blocksPerYear(client, 'plasma', 10_000_000n, () => 0)).toBeCloseTo(YEAR / 10, 6); await blocksPerYear(client, 'plasma', 10_000_001n, () => 1); expect(asked).toBe(2);
});
it('adds the interest up to the block before it reads a loan’s counter for the last 30 days', async () => {
  const DAY = 86_400n, end = { number: 200n, timestamp: 100n * DAY }, start = { number: 100n, timestamp: 70n * DAY }, orders: string[][] = [];
  const client = { multicall: async ({ contracts, blockNumber }: { contracts: { functionName: string }[]; blockNumber: bigint }) => { orders.push(contracts.map(c => c.functionName)); return contracts.map(c => c.functionName === 'accrueInterest' ? 0n : blockNumber === 200n ? 1_010n : 1_000n); } } as unknown as ChainClient;
  const rate = await createMonthRates(async () => ({ client, start, end }) as never)('avalanche', { kind: 'ctoken', market: a(1) });
  expect(rate).toBeCloseTo(Math.log(1.01) * 365 / 30, 9); expect(orders[0]).toEqual(['accrueInterest', 'borrowIndex']);
});
describe('suggestions', () => {
  const book: Book = { markets: [usdc(), avax(), usdt({ borrowCap: 600n * 10n ** 6n })], entered: [], room: 0 }, USDC = group('USDC', 'avalanche'), USDT = group('USDT', 'avalanche');
  const search = (target: object) => createCTokenMarketReader('benqi')(chain(benqi, book), 'avalanche', 1_000_000n, expandTargets([{ id: 't', network: 'avalanche', ...target } as never], 'avalanche'), () => {});
  it('finds a place to lend and a loan, with what is left under the borrow cap', async () => {
    const [place] = await search({ supplied: USDC, borrowed: null }); expect(place).toMatchObject({ protocol: 'BENQI', market: benqi.comptroller, route: a(1), lltv: null, liquidity: { amount: 600 } }); expect(place!.supplyApr).toBeCloseTo(0.02, 6);
    const [loan] = await search({ supplied: USDC, borrowed: USDT }); expect(loan).toMatchObject({ route: `${a(1)}:${a(3)}`, lltv: 0.8, collateralLtv: 0.8, liquidity: { amount: 100 }, url: benqi.url }); expect(loan!.borrowApr).toBeCloseTo(0.04, 6);
    // USDT has no limit, so it can't back a loan.
    expect(await search({ supplied: USDT, borrowed: USDC })).toEqual([]);
  });
});
describe('alerts', () => {
  const watch = (network: NetworkId, protocol: string) => ({ address: wallet, network, protocol, positionId: `${protocol}-main`, ruleUpdatedAt: '' });
  it('read what is left in the market of the loan, and how much of it is borrowed', async () => {
    const client = chain(benqi, { markets: [usdc({ held: 100 }), avax(), usdt({ owed: 40, borrowCap: 600n * 10n ** 6n })], entered: [a(1)], room: 40 });
    const found = await createLiquidityAlertReader(() => client)(watch('avalanche', 'benqi')); expect(found.status).toBe('ok'); expect(found.readings).toHaveLength(1);
    expect(found.readings[0]).toMatchObject({ symbol: 'USDt', rawAmount: String(100n * 10n ** 6n), marketAddress: a(3) });
    const used = await createUtilizationAlertReader(() => client)({ ...watch('avalanche', 'benqi'), thresholdPercent: 90 }); expect(used.status).toBe('ok'); expect(used.readings[0]!.utilizationPercent).toBeCloseTo(50, 9);
  });
  it('watch the coins that can be taken out when nothing is borrowed, and end with the account', async () => {
    const found = await createLiquidityAlertReader(() => chain(benqi, { markets: [usdc({ held: 100 }), avax()], entered: [], room: 0 }))(watch('avalanche', 'benqi')); expect(found.readings[0]).toMatchObject({ symbol: 'USDC', rawAmount: String(600n * 10n ** 6n) });
    expect((await createLiquidityAlertReader(() => chain(benqi, { markets: [usdc(), avax()], entered: [], room: 0 }))(watch('avalanche', 'benqi'))).status).toBe('inactive');
  });
});
it('every such lender is known to the networks, the alerts, the links, the rewards and the list of borrowers', () => {
  for (const l of ctokenLenders) {
    expect(networks[l.network].protocolIds).toContain(l.protocol); expect(marketAlertsSupported(l.network, l.protocol, `${l.protocol}-main`)).toBe(true); expect(borrowerProtocolId(l.name, l.network)).toBe(l.protocol);
    expect(positionLinks(l.protocol, networks[l.network].name as never, { id: `${l.protocol}-main`, marketAddress: l.comptroller } as never)).toEqual([{ label: 'Controller contract', address: l.comptroller, url: l.url }]);
  }
  expect(readersWithPlaces).toEqual(expect.arrayContaining(ctokenProtocols));
});
it('counts the growth of a coin from its issuer’s price book, and of a staked coin on top of another', async () => {
  const now = 100n * 86_400n, latest = now / 2n, feed = 'slisBNB / BNB Exchange Rate', grown = (block: bigint, share: bigint) => block === latest ? E18 + E18 / share : E18;
  const clientFor = (network: NetworkId) => ({ getChainId: async () => networks[network].id, getBlockNumber: async () => latest, getBlock: async ({ blockNumber = latest }: { blockNumber?: bigint }) => ({ number: blockNumber, timestamp: blockNumber * 2n }),
    readContract: async ({ functionName, args, blockNumber }: { functionName: string; args?: readonly unknown[]; blockNumber: bigint }) => {
      switch (functionName) {
        case 'getAssetPrice': expect(String(args![0]).toLowerCase()).toBe(group('OUSG', 'ethereum').toLowerCase()); return 117n * grown(blockNumber, 100n);
        case 'convertToTokens': return grown(blockNumber, 100n);
        case 'latestRoundData': return [1n, grown(blockNumber, 50n), blockNumber * 2n, blockNumber * 2n, 1n]; case 'decimals': return 18; case 'description': return feed;
        default: throw Error(functionName);
      }
    } }) as unknown as ChainClient;
  const service = createSavingsRateService({ clientFor: clientFor as never, registry: { OUSG: configuredTokenRegistry.OUSG!, asBNB: configuredTokenRegistry.asBNB! } });
  // 1% a month for a share, and 2% for the coin behind it: 1.01 × 1.02.
  expect((await service.quote('OUSG', { network: 'ethereum' })).apr).toBeCloseTo(0.01 * 365 / 30, 9); expect((await service.quote('asBNB', { network: 'bsc' })).apr).toBeCloseTo((1.01 * 1.02 - 1) * 365 / 30, 9);
});
