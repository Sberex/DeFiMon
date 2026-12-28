import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, getAddress, parseAbi, type Abi, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { curvanceMarketAbi, curvanceReaderAbi, curvanceTokenAbi } from '../server/abis/curvance';
import { readCurvance } from '../server/adapters/curvance';
import { createCoverTest } from '../server/covered-part';
import { curvanceReaders } from '../server/deployments/curvance';
import { curvanceContracts } from '../server/deployments/curvance-contracts';
import { curvanceLoanRate } from '../server/loan-rate-models';
import { createMonthRates } from '../server/month-rates';
import { perSecondApr } from '../server/rates';
import type { ChainClient } from '../server/rpc';
import { applyPeggedRisk } from '../server/risk';
import { configuredTokenRegistry } from '../server/token-registry';
import { protocolDeployment } from '../server/tx-history/protocol-deployments';
import { failedDeposit } from '../src/covered-part';
import { forcedSaleCost } from '../src/forced-sale';
import { fullPool, rateAfter } from '../src/loan-rate';
import { walletHoldings } from '../src/merkl-wallet';
import { positionLinks } from '../src/position-links';
import { badDebtReasons, overviewProtocols } from '../src/risk-assessment';
import type { Portfolio, ProtocolResult } from '../src/types';

const group = (name: string) => configuredTokenRegistry[name]!.addresses.monad!, wallet = `0x${'1'.repeat(40)}` as Address, WAD = 10n ** 18n, DAY = 86_400, NOW = 1_800_000_000;
const a = (n: number) => `0x${n.toString(16).padStart(40, 'c')}` as Address, wad = (n: number) => BigInt(Math.round(n * 1e9)) * 10n ** 9n, per = (yearly: number) => BigInt(Math.round(yearly / perSecondApr(WAD) * 1e18));
/** One coin of a market. Amounts are whole coins, `limit` is the part of its value that a loan may reach, `mine` what the wallet holds, of which `pledged`. */
interface Coin { symbol: string; at: number; decimals: number; price: number; limit: number; lent: number; loans: number; mine?: number; pledged?: number; owed?: number; closed?: boolean }
interface Market { at: number; buffer?: number; coins: [Coin, Coin]; /** What the lender itself says, when that isn't what its limits give. */ health?: number; wait?: number }
const vault = (c: Coin) => a(c.at), underlying = (c: Coin) => a(c.at + 1), raw = (n: number, c: Coin) => BigInt(Math.round(n * 1e6)) * 10n ** BigInt(c.decimals) / 1_000_000n;
/** The helper contract of Curvance, asked through the multicall. `asked` keeps the order of the questions. */
function chain(markets: Market[], more: { asked?: string[]; silent?: string } = {}) {
  const reader = curvanceReaders.monad!, multicall = parseAbi(['struct C { address target; bool allowFailure; bytes callData; }', 'function aggregate3(C[] calls) payable returns ((bool success, bytes returnData)[])']);
  const counted = (m: Market) => m.coins.reduce((s, c) => s + (c.pledged ?? 0) * c.price * c.limit, 0) * (m.buffer ?? 9_990) / 10_000, debt = (m: Market) => m.coins.reduce((s, c) => s + (c.owed ?? 0) * c.price, 0);
  const facts = markets.map(m => ({ _address: a(m.at), adapters: [], cooldownLength: 1_200n, tokens: m.coins.map(c => ({
    _address: vault(c), name: `Curvance ${c.symbol}`, symbol: `c${c.symbol}`, decimals: c.decimals, asset: { _address: underlying(c), name: c.symbol, symbol: c.symbol, decimals: c.decimals, totalSupply: 0n }, collateralCap: 0n, debtCap: 0n,
    isListed: true, mintPaused: !!c.closed, collateralizationPaused: !!c.closed, borrowPaused: !!c.closed, isBorrowable: true, collRatio: 0n, maxLeverage: 0n, collReqSoft: BigInt(Math.round(10_000 / c.limit)), collReqHard: BigInt(Math.round(9_800 / c.limit)),
    liqIncBase: 10_200n, liqIncCurve: 200n, liqIncMin: 0n, liqIncMax: 0n, closeFactorBase: 4_000n, closeFactorCurve: 6_000n, closeFactorMin: 0n, closeFactorMax: 0n, adapters: [0n, 0n], irmTargetRate: 0n, irmMaxRate: 0n, irmTargetUtilization: 0n, interestFee: 0n })) }));
  const today = markets.map(m => ({ _address: a(m.at), tokens: m.coins.map(c => ({ _address: vault(c), totalSupply: raw(c.lent, c), exchangeRate: WAD, totalAssets: raw(c.lent, c), collateral: 0n, debt: raw(c.loans, c), sharePrice: 0n, assetPrice: c.symbol === more.silent ? 0n : wad(c.price), sharePriceLower: 0n, assetPriceLower: 0n, borrowRate: per(0.08), predictedBorrowRate: 0n, utilizationRate: 0n, supplyRate: per(0.05), liquidity: 0n })) }));
  const user = { locks: [], markets: markets.map(m => ({ _address: a(m.at), collateral: 0n, maxDebt: 0n, debt: wad(debt(m)), positionHealth: debt(m) ? wad(m.health ?? counted(m) / debt(m)) : 2n ** 256n - 1n, cooldown: BigInt(m.wait ?? 0), errorCodeHit: false,
    tokens: m.coins.map(c => ({ _address: vault(c), userAssetBalance: raw(c.mine ?? 0, c), userShareBalance: raw(c.mine ?? 0, c), userUnderlyingBalance: 0n, userCollateral: raw(c.pledged ?? 0, c), userDebt: raw(c.owed ?? 0, c), liquidationPrice: 0n })) })) };
  const answer = (target: string, data: Hex): Hex => {
    const abi = (target.toLowerCase() === reader.toLowerCase() ? curvanceReaderAbi : markets.some(m => a(m.at) === target.toLowerCase()) ? curvanceMarketAbi : curvanceTokenAbi) as Abi, { functionName } = decodeFunctionData({ abi, data });
    more.asked?.push(functionName);
    const result = functionName === 'getStaticMarketData' ? facts : functionName === 'getDynamicMarketData' ? today : functionName === 'getUserData' ? user : functionName === 'AUCTION_BUFFER' ? BigInt(markets.find(m => a(m.at) === target.toLowerCase())!.buffer ?? 9_990) : WAD;
    return encodeFunctionResult({ abi, functionName, result } as never);
  };
  return {
    call: async ({ data, gas }: { data: Hex; gas: bigint }) => {
      // By default a node gives too little gas for all markets at once.
      expect(gas).toBeGreaterThan(30_000_000n); const { args } = decodeFunctionData({ abi: multicall, data }) as unknown as { args: [{ target: Address; callData: Hex }[]] };
      return { data: encodeAbiParameters([{ type: 'tuple[]', components: [{ type: 'bool', name: 'success' }, { type: 'bytes', name: 'returnData' }] }], [args[0].map(c => ({ success: true, returnData: answer(c.target, c.callData) }))]) };
    },
    readContract: async ({ functionName, address }: { functionName: string; address: string }) => { const c = markets.flatMap(m => m.coins).find(x => underlying(x) === address.toLowerCase())!; if (functionName === 'decimals') return c.decimals; if (functionName === 'balanceOf') return raw(c.lent - c.loans, c); throw Error(functionName); },
  } as unknown as ChainClient;
}
/** Savings dollars at $1.10 against dollars, with a limit of 95%. */
const savings = (c: Partial<Coin> = {}): Coin => ({ symbol: 'wsrUSD', at: 0x10, decimals: 18, price: 1.1, limit: 0.95, lent: 40_000_000, loans: 0, ...c }), dollars = (c: Partial<Coin> = {}): Coin => ({ symbol: 'USDC', at: 0x20, decimals: 6, price: 1, limit: 0.9, lent: 43_000_000, loans: 39_000_000, ...c });
const read = (markets: Market[], more: Parameters<typeof chain>[1] = {}, sell?: (coins: number) => number) => { const client = chain(markets, more); return readCurvance(client, wallet, 1n, 'monad', core => createCoverTest(client, 'monad', 1n, core, { loansOf: async () => null, listed: async () => false, prices: async () => new Map(), sell: async (_c, _n, _core, _token, coins) => { if (!sell) throw Error('no sale was needed'); return sell(coins); } })); };
const one = async (m: Market, sell?: (coins: number) => number) => (await read([m], {}, sell)).positions[0]!;
const portfolio = (protocol: ProtocolResult): Portfolio => ({ address: wallet, chain: 'Monad', blockNumber: '1', updatedAt: '', protocols: [{ ...protocol, chain: 'Monad' }] });

describe('a loan at Curvance', () => {
  const loop: Market = { at: 1, coins: [savings({ mine: 1_000_000, pledged: 1_000_000 }), dollars({ owed: 950_000 })] };
  it('has the lender’s own health factor, and its limit with the part that an auction takes off', async () => {
    const p = await one(loop);
    expect(p).toMatchObject({ label: 'wsrUSD / USDC market', marketAddress: getAddress(a(1)), suppliedUsd: 1_100_000, debtUsd: 950_000, liquidationModel: 'linear', risk: 'high' }); expect(p.healthFactor).toBeCloseTo(1.1 * 0.95 * 0.999 / 0.95, 6);
    expect(p.assets[0]!.liquidationThreshold).toBeCloseTo(0.94905, 4); expect(p.assets[0]!.liquidationPriceUsd).toBeCloseTo(0.95 / (0.95 * 0.999), 3); expect(p.assets[1]!.borrowRate!.apr).toBeCloseTo(0.08, 9); expect(p.assets[0]!.supplyRate!.apr).toBeCloseTo(0.05, 9);
    expect(p.notes.join(' ')).toContain('0.1% lower'); expect(p.notes.join(' ')).not.toContain('less than 20 minutes');
    // Both coins are dollars, so the pegged limits of the risk label count.
    const dollar = { ...p, assets: p.assets.map((x, i) => ({ ...x, address: [group('wsrUSD'), group('USDC')][i]! })) }; expect(applyPeggedRisk(dollar, 'monad').risk).toBe('lower');
  });
  it('adds the open interest first, in the same request', async () => {
    const asked: string[] = []; await read([loop], { asked });
    expect(asked.slice(-4)).toEqual(['exchangeRateUpdated', 'exchangeRateUpdated', 'getDynamicMarketData', 'getUserData']);
    expect(await read([{ at: 1, coins: [savings(), dollars()] }], { asked: [] })).toMatchObject({ status: 'ok', positions: [] });
  });
  it('is closed in parts that grow, and so does what it costs', async () => {
    const rule = (await one(loop)).forcedSale!; expect(rule).toMatchObject({ closes: 'rising', first: 0.4 }); expect(rule.penalty).toBeCloseTo(0.04, 9); expect((rule.grows as { from: number }).from).toBeCloseTo(0.02, 9); expect((rule.grows as { fullAt: number }).fullAt).toBeCloseTo(0.98, 3);
    const exact = { penalty: 0.04, closes: 'rising' as const, first: 0.4, grows: { from: 0.02, fullAt: 0.98 } }, limit = 0.5, cost = (hf: number, owed = 1_000) => forcedSaleCost(exact, hf, owed, hf * owed / limit);
    // Right at the limit 40% is closed at 2%. Halfway down 70% at 3%. From 0.98 down all of it at 4%.
    expect(cost(0.99999)).toBeCloseTo(8, 1); expect(cost(0.99)).toBeCloseTo(1_000 * 0.7 * 0.03, 6); expect(cost(0.98)).toBeCloseTo(40, 6); expect(cost(0.5)).toBeCloseTo(40, 6);
    // Near a limit of 95% the first part isn't enough, so more follow, but never more than all of it at 4%.
    const tight = forcedSaleCost(exact, 0.985, 1_000, 985 / 0.95); expect(tight).toBeGreaterThan(1_000 * 0.85 * 0.035); expect(tight).toBeLessThan(40);
  });
  it('counts only the pledged coins behind the loan', async () => {
    const p = await one({ at: 1, coins: [savings({ mine: 1_000_000, pledged: 600_000 }), dollars({ owed: 500_000 })] });
    expect(p).toMatchObject({ suppliedUsd: 1_100_000, collateralValueUsd: 660_000, liquidationModel: 'linear' }); expect(p.assets[0]).toMatchObject({ supplied: 1_000_000, collateralSupplied: 600_000 }); expect(p.healthFactor).toBeCloseTo(1.1 * 0.6 * 0.95 * 0.999 / 0.5, 5);
  });
  it('says when its own figure can’t be explained, when a price is missing, and when coins are held for 20 minutes', async () => {
    const odd = await one({ ...loop, health: 1.5 }); expect(odd).toMatchObject({ healthFactor: 1.5, liquidationModel: 'unavailable' }); expect(odd.assets[0]!.liquidationPriceUsd).toBeNull(); expect(odd.notes.join(' ')).toContain('liquidation prices are left out');
    const silent = await read([loop], { silent: 'wsrUSD' }); expect(silent).toMatchObject({ status: 'partial', message: 'Curvance’s price sources give no price for wsrUSD now.' }); expect(silent.positions[0]!.suppliedUsd).toBeNull(); expect(silent.positions[0]!.forcedSale).toBeUndefined();
    expect((await one({ ...loop, wait: Math.floor(Date.now() / 1000) + 600 })).notes.join(' ')).toContain('less than 20 minutes');
  });
  it('finds Merkl’s programmes by the coin’s vault, and links to the lender', async () => {
    const result = await read([loop]), holdings = walletHoldings(portfolio(result)); expect(JSON.stringify(holdings)).toContain(`token:143:${a(0x10)}|supply`);
    expect(positionLinks('curvance', 'Monad', result.positions[0]!)).toEqual([{ label: 'Market contract', address: getAddress(a(1)), url: 'https://app.curvance.com/portfolio' }]);
  });
});

describe('a deposit in a market that can’t pay back', () => {
  /** As on 28 December 2026: every WBTC is lent out against a coin that nobody buys for more than $844, and nobody can use the market any more. */
  const failed = (wbtc: Partial<Coin>, ebtc: Partial<Coin> = {}): Market => ({ at: 1, coins: [{ symbol: 'eBTC', at: 0x10, decimals: 10, price: 48_000, limit: 0.9, lent: 550, loans: 0, closed: true, ...ebtc }, { symbol: 'WBTC', at: 0x20, decimals: 8, price: 48_000, limit: 0.9, lent: 32, loans: 32, closed: true, ...wbtc }] });
  const buyers = (coins: number) => Math.min(844, coins * 40_000);
  it('counts with what a sale of the collateral brings, also when the coins are pledged', async () => {
    for (const pledged of [0, 5]) {
      const p = await one(failed({ mine: 5, pledged }), buyers), part = p.covered!.part!; expect(p.covered).toMatchObject({ claim: 5, symbol: 'WBTC' }); expect(part).toBeGreaterThan(0.0004); expect(part).toBeLessThan(0.0006);
      expect(p.suppliedUsd).toBeCloseTo(5 * 48_000 * part, 6); expect(p.assets[0]).toMatchObject({ supplied: 5 * part, uncovered: 5 * (1 - part) }); expect(p.assets[0]!.supplyRate!.apr).toBe(0); expect(failedDeposit(p)).toBe(true); expect(badDebtReasons('curvance', p)).toEqual([]);
      expect(p.notes.join(' ')).toContain('closed this market');
    }
  });
  it('a loan against such a deposit is a bad debt, although the lender calls it healthy', async () => {
    const p = await one(failed({ mine: 3, pledged: 3 }, { owed: 1 }), buyers); expect(p.healthFactor).toBeCloseTo(2.7 * 0.999, 3); expect(p.assets.find(x => x.symbol === 'WBTC')!.collateralSupplied).toBe(3);
    expect(badDebtReasons('curvance', p)).toHaveLength(1); expect(overviewProtocols([{ id: 'curvance', name: 'Curvance', status: 'ok', coverage: '', positions: [p] }])[0]!.positions).toEqual([]);
  });
  it('is unknown without an answer about the sale, and whole where coins are free', async () => {
    expect(await one(failed({ mine: 5 }), () => { throw Error('no answer'); })).toMatchObject({ suppliedUsd: null, covered: { part: null } });
    const free = await one({ at: 1, coins: [savings(), dollars({ mine: 1_000 })] }); expect(free.covered).toBeUndefined(); expect(free).toMatchObject({ depositOnly: true, suppliedUsd: 1_000, risk: 'no-debt', healthFactor: null });
  });
});

describe('the rate of a Curvance loan', () => {
  const TARGET = 0.9, model = (use: number, times = 1.5, rate = use <= TARGET ? use * 0.05 : TARGET * 0.05 + (use - TARGET) * 2 * times) => curvanceLoanRate({ multicall: async ({ contracts }: { contracts: { functionName: string }[] }) => contracts.map(({ functionName }) => ({
    IRM: a(9), assetsHeld: BigInt(Math.round((1 - use) * 1e12)), marketOutstandingDebt: BigInt(Math.round(use * 1e12)), ratesConfig: [per(0.05), per(2), wad(TARGET), 95_000n, 85_000n, 500n, 200n, wad(10)], vertexMultiplier: wad(times), ADJUSTMENT_RATE: 600n,
  })[functionName]) } as unknown as ChainClient, 'monad', a(0x20), 6, rate, 1n);
  it('rises with the use, and only the steep part gets steeper with time', async () => {
    const m = (await model(0.8))!; expect(rateAfter(0.04, m, 100_000)).toBeCloseTo(0.045, 6); expect(rateAfter(0.04, m, 200_000)).toBeCloseTo(0.045 + 0.1 * 2 * 1.5, 6);
    // 5% up less 2% down every ten minutes: ten times the usual steepness is reached within half a day.
    const steps = Math.log(10 / 1.5) / Math.log(1.03), hours = steps / 6; expect(hours).toBeLessThan(12); expect(rateAfter(0.04, m, 200_000, hours / 24)).toBeCloseTo(0.045 + 0.1 * 2 * 10, 2); expect(rateAfter(0.04, m, 200_000, hours / 48)).toBeCloseTo(0.045 + 0.1 * 2 * Math.sqrt(1.5 * 10), 2);
    // Up to the target the rate stays, whatever the time.
    expect(rateAfter(0.04, m, 100_000, 30)).toBeCloseTo(0.045, 6);
  });
  it('knows what a full pool costs', async () => {
    const full = fullPool(0.04, (await model(0.8))!)!; expect(full.rateAt(0)).toBeCloseTo(0.345, 6); expect(full.highest).toBeCloseTo(2.045, 6); expect(full.rateAt(7)).toBeCloseTo(2.045, 6);
    let sum = 0; for (let i = 0; i < 10_000; i++) sum += full.rateAt((i + 0.5) * 7 / 10_000); expect(full.interestTo(7)).toBeCloseTo(sum * 7 / 10_000 / 365, 5);
  });
  it('is refused when it misses today’s rate', async () => { expect(await model(0.95)).not.toBeNull(); expect(await model(0.95, 1.5, 0.5)).toBeNull(); });
  it('has a 30-day average from the lender’s own counter, which moves only when the market is used', async () => {
    const index = (rate: number, days: number) => BigInt(Math.round(1e15 * Math.exp(rate * days / 365))) * 1_000n, then = [0n, 0n, BigInt(NOW - 32 * DAY), index(0, 0)], now = [0n, 0n, BigInt(NOW), index(0.07, 32)];
    const client = { multicall: async ({ contracts, blockNumber }: { contracts: { functionName: string }[]; blockNumber: bigint }) => contracts.map(c => c.functionName === 'exchangeRateUpdated' ? WAD : blockNumber === 1n ? then : now) } as unknown as ChainClient;
    const rates = createMonthRates(async () => ({ client, chainName: 'Monad', start: { number: 1n, timestamp: BigInt(NOW - 30 * DAY) }, end: { number: 2n, timestamp: BigInt(NOW) } }) as never); expect(await rates('monad', { kind: 'curvance', market: a(0x20) })).toBeCloseTo(0.07, 5);
  });
});

it('names Curvance’s contracts in History', () => {
  expect(new Set(curvanceContracts).size).toBe(curvanceContracts.length); expect(curvanceContracts.every(x => /^0x[\da-f]{40}$/.test(x))).toBe(true);
  for (const address of [curvanceContracts[0], curvanceContracts.at(-1)!]) expect(protocolDeployment('monad', address)).toMatchObject({ protocol: 'Curvance', kind: 'Lending', status: 'overview' }); expect(protocolDeployment('ethereum', curvanceContracts[0])).toBeUndefined();
});
