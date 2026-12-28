import { parseAbi, zeroAddress, type Address, type Hex } from 'viem';
import { agrees, fluidPool, linesThrough, movingCurve, useOf, v4Pool, type LoanRateModel, type RateStretch } from '../src/loan-rate.js';
import type { NetworkId } from '../src/types.js';
import { curvanceRateAbi, curvanceTokenAbi } from './abis/curvance.js';
import { dolomiteAbi, dolomiteRateAbi } from './abis/dolomite.js';
import { fluidUtilizationAbi } from './abis/fluid-utilization.js';
import { allLent, type CTokenMarket } from './ctokens.js';
import { ctokenLender } from './deployments/ctoken-lenders.js';
import type { DolomiteMarketToday } from './dolomite.js';
import { LIDO_LEND } from './deployments/lido-lend.js';
import { EULER_YEAR_SECONDS } from './euler.js';
import { loanRateDescription, type LoanRateDescription } from './protocol-descriptions.js';
import { normalizeMarketToken } from './market-tokens.js';
import { blocksPerYear } from './block-time.js';
import { YEAR_SECONDS, perSecondApr, rayApr } from './rates.js';
import type { ChainClient } from './rpc.js';
/**
 * Reads the rate model of one market (src/loan-rate.ts). Numbers that are the same in every market and the contracts they
 * belong to come from the protocol descriptions (config/protocols), the others from the chain at the same block as the
 * rate. Null means the rate after a loan is unknown: a model that can't be read, or gives neither today's rate nor the rate
 * its contract would set now, is never used.
 */
type Model = LoanRateModel | null;
/** Contracts count in a coin's smallest unit, loans are in whole coins. Every model leaves this file in whole coins. */
const inCoins = (model: Model, decimals: number): Model => model && { ...model, borrowed: model.borrowed / 10 ** decimals, supplied: model.supplied / 10 ** decimals };
const whenRead = (decimals: number, work: () => Promise<Model>): Promise<Model> => work().then(model => inCoins(model, decimals)).catch(() => null);
const checked = (model: LoanRateModel, rateNow = model.today): Model => agrees(model, rateNow) ? model : null;
const flat = (rate: number): RateStretch[] => [{ a: rate }];
const isOneOf = (d: LoanRateDescription, network: NetworkId, address: string) => !!d.contracts?.[network]?.includes(address.toLowerCase());
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const aaveAbi = parseAbi([
  'function getInterestRateStrategyAddress(address) view returns (address)', 'function getVirtualUnderlyingBalance(address) view returns (uint128)',
  'function getInterestRateDataBps(address) view returns ((uint16 target,uint32 start,uint32 slope1,uint32 slope2))',
  'function getReserveTokensAddresses(address) view returns (address,address,address)', 'function balanceOf(address) view returns (uint256)',
  'function OPTIMAL_USAGE_RATIO() view returns (uint256)', 'function getBaseVariableBorrowRate() view returns (uint256)', 'function getVariableRateSlope1() view returns (uint256)', 'function getVariableRateSlope2() view returns (uint256)',
]);
/** Two lines from the target use, the rate at 0% and the two rises. */
const twoLines = (target: number, start: number, rise1: number, rise2: number) => linesThrough([[0, start], [target, start + rise1], [1, start + rise1 + rise2]]);
/** Aave v3 and its horizon market count their free coins themselves, SparkLend holds one rate contract for each coin and counts the coins it has. */
export const aaveLoanRate = (client: ChainClient, network: NetworkId, { data, pool, token, decimals, ownCount }: { data: Address; pool: Address; token: Address; decimals: number; ownCount: boolean }, debt: bigint, rateNow: number, blockNumber: bigint) => whenRead(decimals, async () => {
  const strategy = await client.readContract({ address: data, abi: aaveAbi, functionName: 'getInterestRateStrategyAddress', args: [token], blockNumber });
  let curve: RateStretch[], free: bigint;
  if (ownCount) {
    const [d, cash] = await Promise.all([
      client.readContract({ address: strategy, abi: aaveAbi, functionName: 'getInterestRateDataBps', args: [token], blockNumber }),
      client.readContract({ address: pool, abi: aaveAbi, functionName: 'getVirtualUnderlyingBalance', args: [token], blockNumber }),
    ]);
    curve = twoLines(d.target / 1e4, d.start / 1e4, d.slope1 / 1e4, d.slope2 / 1e4); free = cash;
  } else {
    const read = (functionName: 'OPTIMAL_USAGE_RATIO' | 'getBaseVariableBorrowRate' | 'getVariableRateSlope1' | 'getVariableRateSlope2') => client.readContract({ address: strategy, abi: aaveAbi, functionName, blockNumber });
    const [target, start, slope1, slope2, [receipt]] = await Promise.all([read('OPTIMAL_USAGE_RATIO'), read('getBaseVariableBorrowRate'), read('getVariableRateSlope1'), read('getVariableRateSlope2'), client.readContract({ address: data, abi: aaveAbi, functionName: 'getReserveTokensAddresses', args: [token], blockNumber })]);
    curve = twoLines(rayApr(target), rayApr(start), rayApr(slope1), rayApr(slope2));
    free = await client.readContract({ address: token, abi: aaveAbi, functionName: 'balanceOf', args: [receipt], blockNumber });
  }
  return { model: 'lines', pool: `aave3:${network}:${pool}:${token}`.toLowerCase(), borrowed: Number(debt), supplied: Number(free + debt), today: rateNow, curve };
});

const v4Abi = parseAbi(['function getInterestRateData(uint256) view returns ((uint16 target,uint32 start,uint32 slope1,uint32 slope2))']);
export interface V4Pool { strategy: Address; decimals: number; free: bigint; reinvested: bigint; drawn: number }
/** The hub's rate, before the surcharge for the collateral. */
export const v4LoanRate = (client: ChainClient, network: NetworkId, hub: Address, assetId: number, asset: V4Pool, rateNow: number, blockNumber: bigint) => whenRead(asset.decimals, async () => {
  const d = await client.readContract({ address: asset.strategy, abi: v4Abi, functionName: 'getInterestRateData', args: [BigInt(assetId)], blockNumber });
  return { model: 'lines', pool: v4Pool(network, hub, assetId), borrowed: asset.drawn, supplied: Number(asset.free + asset.reinvested) + asset.drawn, today: rateNow, curve: twoLines(d.target / 1e4, d.start / 1e4, d.slope1 / 1e4, d.slope2 / 1e4) };
});

const compoundAbi = parseAbi(['function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)', 'function totalBorrow() view returns (uint256)', 'function borrowKink() view returns (uint256)', 'function borrowPerSecondInterestRateBase() view returns (uint256)', 'function borrowPerSecondInterestRateSlopeLow() view returns (uint256)', 'function borrowPerSecondInterestRateSlopeHigh() view returns (uint256)']);
export const compoundLoanRate = (client: ChainClient, network: NetworkId, market: Address, rateNow: number, blockNumber: bigint) => whenRead(0, async () => {
  const read = (functionName: Exclude<typeof compoundAbi[number]['name'], 'decimals'>) => client.readContract({ address: market, abi: compoundAbi, functionName, blockNumber });
  const [decimals, supplied, borrowed, kink, start, low, high] = await Promise.all([client.readContract({ address: market, abi: compoundAbi, functionName: 'decimals', blockNumber }), read('totalSupply'), read('totalBorrow'), read('borrowKink'), read('borrowPerSecondInterestRateBase'), read('borrowPerSecondInterestRateSlopeLow'), read('borrowPerSecondInterestRateSlopeHigh')]);
  const target = Number(kink) / 1e18, base = perSecondApr(start), slow = perSecondApr(low), steep = perSecondApr(high);
  return inCoins({ model: 'lines', pool: `comet:${network}:${market}`.toLowerCase(), borrowed: Number(borrowed), supplied: Number(supplied), today: rateNow, curve: twoLines(target, base, slow * target, steep * (1 - target)) }, decimals);
});

const cometSupplyAbi = parseAbi(['function supplyKink() view returns (uint256)', 'function supplyPerSecondInterestRateBase() view returns (uint256)', 'function supplyPerSecondInterestRateSlopeLow() view returns (uint256)', 'function supplyPerSecondInterestRateSlopeHigh() view returns (uint256)']);
/** Compound sets what lenders get with a curve of its own: it doesn't follow from what borrowers pay. */
export const compoundSupplyRate = (client: ChainClient, network: NetworkId, market: Address, rateNow: number, blockNumber: bigint) => whenRead(0, async () => {
  const loan = await compoundLoanRate(client, network, market, rateNow, blockNumber); if (!loan) return null;
  const read = (functionName: typeof cometSupplyAbi[number]['name']) => client.readContract({ address: market, abi: cometSupplyAbi, functionName, blockNumber });
  const [kink, base, low, high] = await Promise.all([read('supplyKink'), read('supplyPerSecondInterestRateBase'), read('supplyPerSecondInterestRateSlopeLow'), read('supplyPerSecondInterestRateSlopeHigh')]), target = Number(kink) / 1e18;
  return checked({ ...loan, today: rateNow, curve: twoLines(target, perSecondApr(base), perSecondApr(low) * target, perSecondApr(high) * (1 - target)) });
});

const ctokenRateAbi = parseAbi(['function kink() view returns (uint256)', 'function KINK_1() view returns (uint256)', 'function KINK_2() view returns (uint256)', 'function getBorrowRate(uint256 cash, uint256 borrows, uint256 reserves) view returns (uint256)']);
const ctokenLossRateAbi = parseAbi(['function getBorrowRate(uint256 cash, uint256 borrows, uint256 reserves, uint256 badDebt) view returns (uint256)']);
/** Lenders with Compound v2's code: straight lines between the points where the rate contract itself says that they bend. Unpaid loans that Venus writes off no longer count as borrowed. */
export const ctokenLoanRate = (client: ChainClient, network: NetworkId, protocol: string, m: CTokenMarket, blockNumber: bigint) => whenRead(m.decimals, async () => {
  const lender = ctokenLender(protocol, network), address = m.rateModel; if (!lender || !address || m.borrowApr === null) return null;
  const all = allLent(m), counts = lender.limits === 'two', total = counts && all === 0n || all === 0n ? 10n ** 18n : all;
  const [bends, perYear] = await Promise.all([client.multicall({ contracts: (['kink', 'KINK_1', 'KINK_2'] as const).map(functionName => ({ address, abi: ctokenRateAbi, functionName })), blockNumber, allowFailure: true, batchSize: 0 }), lender.clock === 'block' ? blocksPerYear(client, network, blockNumber) : YEAR_SECONDS]);
  const uses = [...new Set([0n, ...bends.flatMap(b => b.status === 'success' && b.result > 0n && b.result < 10n ** 18n ? [b.result] : []), 10n ** 18n])], asked = uses.map(use => { const borrowed = total * use / 10n ** 18n; return [total - borrowed, borrowed, 0n] as const; });
  const rates = await client.multicall({ contracts: asked.map(args => counts ? { address, abi: ctokenLossRateAbi, functionName: 'getBorrowRate' as const, args: [...args, 0n] as const } : { address, abi: ctokenRateAbi, functionName: 'getBorrowRate' as const, args }) as never[], blockNumber, allowFailure: false, batchSize: 0 }) as bigint[];
  return checked({ model: 'lines', pool: `ctoken:${network}:${m.market}`.toLowerCase(), borrowed: Number(m.borrowed), supplied: Number(all), today: m.borrowApr, curve: linesThrough(uses.map((use, i) => [Number(use) / 1e18, Number(rates[i]!) / 1e18 * perYear] as const)) });
});

/** Dolomite: two lines. The second one ends when all deposits are lent out. More can be lent then, because Dolomite's own share of the interest lies there too, and the rate stays the same. */
export const dolomiteLoanRate = (client: ChainClient, network: NetworkId, margin: Address, m: DolomiteMarketToday, blockNumber: bigint) => whenRead(0, async () => {
  const setter = await client.readContract({ address: margin, abi: dolomiteAbi, functionName: 'getMarketInterestSetter', args: [m.id], blockNumber });
  const lines = await client.readContract({ address: setter, abi: dolomiteRateAbi, functionName: 'getSettingsByToken', args: [m.token], blockNumber }), [atBend, rise, bend] = [lines.lowerOptimalPercent, lines.upperOptimalPercent, lines.optimalUtilization].map(n => Number(n) / 1e18) as [number, number, number];
  return checked({ model: 'lines', pool: `dolomite:${network}:${m.token}`.toLowerCase(), borrowed: m.borrowed, supplied: m.supplied, today: m.borrowApr, curve: twoLines(bend, 0, atBend, rise), cap: atBend + rise });
});
/**
 * Curvance: two lines, and a multiplier on the second one. Every ten minutes the multiplier can go one step up while the pool is
 * nearly full, and one step down otherwise. It moves only when somebody uses the market, so this is the fastest it can get.
 */
export const curvanceLoanRate = (client: ChainClient, network: NetworkId, market: Address, decimals: number, rateNow: number, blockNumber: bigint) => whenRead(decimals, async () => {
  const token = { address: market, abi: curvanceTokenAbi } as const, [address, held, borrowed] = await client.multicall({ contracts: [{ ...token, functionName: 'IRM' }, { ...token, functionName: 'assetsHeld' }, { ...token, functionName: 'marketOutstandingDebt' }], blockNumber, allowFailure: false, batchSize: 0 });
  const rates = { address, abi: curvanceRateAbi } as const, [[base, steep, bend, up, down, step, decay, most], times, seconds] = await client.multicall({ contracts: [{ ...rates, functionName: 'ratesConfig' }, { ...rates, functionName: 'vertexMultiplier' }, { ...rates, functionName: 'ADJUSTMENT_RATE' }], blockNumber, allowFailure: false, batchSize: 0 });
  // The two outer bends are counted in thousandths of a percent, the steps in hundredths of a percent.
  const target = Number(bend) / 1e18, multiplier = Number(times) / 1e18, atBend = target * perSecondApr(base), rise = perSecondApr(steep), fall = Number(decay) / 1e4, jump = Number(step) / 1e4;
  const aYear = (change: number) => Math.log(1 + change) * YEAR_SECONDS / Number(seconds), speed = aYear(jump - fall);
  return checked({
    model: 'moving', pool: `curvance:${network}:${market}`.toLowerCase(), borrowed: Number(borrowed), supplied: Number(held + borrowed), today: rateNow, curve: linesThrough([[0, 0], [target, atBend], [1, atBend + (1 - target) * rise * multiplier]]),
    moves: { target, speed, atTarget: multiplier, lowest: 1, highest: Math.max(multiplier, Number(most) / 1e18), above: target, pace: [[0, aYear(-jump - fall)], [Number(down) / 1e5, aYear(-jump - fall)], [target, aYear(-fall)], [Number(up) / 1e5, aYear(-fall)], [1, speed]] },
  });
});

interface MorphoState { totalSupplyAssets: bigint; totalBorrowAssets: bigint }
/** How many times the rate at the target a moving curve charges at this use. */
const timesTarget = (use: number, target: number, steepness: number) => use > target ? 1 + (steepness - 1) * (use - target) / (1 - target) : 1 + (1 - 1 / steepness) * (use - target) / target;
/** Two lines that move. The rate at the target follows from today's rate, unless a floor or a ceiling hides it: then `stored` is used. */
function moving(d: LoanRateDescription, pool: string, state: MorphoState, rateNow: number, limits: { floor?: number; cap?: number; lowest?: number; highest?: number } = {}, stored?: number): Model {
  const { target, steepness, speedPerYear: speed, lowestAtTarget, highestAtTarget } = d.parameters!, borrowed = Number(state.totalBorrowAssets), supplied = Number(state.totalSupplyAssets);
  const hidden = limits.cap !== undefined && rateNow >= limits.cap * (1 - 1e-6) || !!limits.floor && rateNow <= limits.floor * (1 + 1e-6);
  const atTarget = hidden ? stored : rateNow / timesTarget(useOf(borrowed, supplied), target!, steepness!);
  if (atTarget === undefined) return null;
  const highest = Math.min(highestAtTarget!, limits.highest ?? Infinity), lowest = Math.min(highest, Math.max(lowestAtTarget!, limits.lowest ?? 0));
  return { model: d.id, pool, borrowed, supplied, today: rateNow, curve: movingCurve(atTarget, target!, steepness!), ...(limits.floor ? { floor: limits.floor } : {}), ...(limits.cap === undefined ? {} : { cap: limits.cap }), moves: { target: target!, speed: speed!, atTarget, lowest, highest } };
}
/** Morpho's own rate contract works alike in all its markets, so today's rate and use say everything: nothing more is read. */
export function morphoLoanRate(network: NetworkId, core: string, id: string, irm: string, state: MorphoState, decimals: number, rateNow: number): Model {
  const pool = `morpho:${network}:${core}:${id}`.toLowerCase();
  if (same(irm, zeroAddress)) return inCoins({ model: loanRateDescription('morpho', 'none').id, pool, borrowed: Number(state.totalBorrowAssets), supplied: Number(state.totalSupplyAssets), today: rateNow, curve: flat(0) }, decimals);
  const d = loanRateDescription('morpho', 'moving');
  return isOneOf(d, network, irm) ? inCoins(moving(d, pool, state, rateNow), decimals) : null;
}

const irmAbi = parseAbi(['function marketIrm(bytes32) view returns (address)', 'function marketCurveConfig(bytes32) view returns (address)', 'function rateAtTarget(bytes32) view returns (int256)', 'function rateCap(bytes32) view returns (uint256)', 'function rateFloor(bytes32) view returns (uint256)']);
export const lidoLoanRate = (client: ChainClient, state: MorphoState, rateNow: number, blockNumber: bigint) => whenRead(18, async () => {
  const d = loanRateDescription('lido-lend', 'moving'), [irm] = d.contracts!.ethereum as [Address], id = LIDO_LEND.id;
  const [active, settings, stored] = await Promise.all([
    client.readContract({ address: LIDO_LEND.irm, abi: irmAbi, functionName: 'marketIrm', args: [id], blockNumber }),
    client.readContract({ address: irm, abi: irmAbi, functionName: 'marketCurveConfig', args: [id], blockNumber }),
    client.readContract({ address: irm, abi: irmAbi, functionName: 'rateAtTarget', args: [id], blockNumber }),
  ]);
  // Lido can point the market to another rate contract or to other settings. The described numbers don't hold there.
  if (!same(active, irm) || !isOneOf(d, 'ethereum', settings)) return null;
  const model = moving(d, `morpho:ethereum:${LIDO_LEND.core}:${id}`.toLowerCase(), state, rateNow, { cap: d.parameters!.cap! }, perSecondApr(stored));
  return model && checked(model);
});
export const listaLoanRate = (client: ChainClient, network: NetworkId, core: string, id: Hex, irm: Address, state: MorphoState, decimals: number, rateNow: number, blockNumber: bigint) => whenRead(decimals, async () => {
  const pool = `morpho:${network}:${core}:${id}`.toLowerCase(), fixed = loanRateDescription('lista', 'fixed'), d = loanRateDescription('lista', 'moving');
  if (isOneOf(fixed, network, irm)) return { model: fixed.id, pool, borrowed: Number(state.totalBorrowAssets), supplied: Number(state.totalSupplyAssets), today: rateNow, curve: flat(rateNow) };
  if (!isOneOf(d, network, irm)) return null;
  const read = (functionName: 'rateCap' | 'rateFloor' | 'rateAtTarget') => client.readContract({ address: irm, abi: irmAbi, functionName, args: [id], blockNumber });
  const [ownCap, ownFloor, stored] = await Promise.all([read('rateCap'), read('rateFloor'), read('rateAtTarget')]);
  const cap = ownCap ? perSecondApr(ownCap) : d.parameters!.defaultCap!, floor = perSecondApr(ownFloor), steepness = d.parameters!.steepness!;
  const model = moving(d, pool, state, rateNow, { cap, floor, lowest: floor * steepness, highest: cap / steepness }, perSecondApr(stored));
  return model && checked(model);
});

const numbers = ['baseRate', 'slope1', 'slope2', 'kink', 'slope', 'shape', 'cutoff', 'TARGET_UTILIZATION', 'MIN_RATE_AT_TARGET', 'MAX_RATE_AT_TARGET', 'CURVE_STEEPNESS', 'ADJUSTMENT_SPEED'] as const;
const eulerAbi = parseAbi(['function interestRateModel() view returns (address)', 'function computeInterestRateView(address vault,uint256 cash,uint256 borrows) view returns (uint256)', 'function computeRateAtTargetView(address vault,uint256 cash,uint256 borrows) view returns (uint256)']);
const numberAbi = parseAbi(['function baseRate() view returns (uint256)', 'function slope1() view returns (uint256)', 'function slope2() view returns (uint256)', 'function kink() view returns (uint256)', 'function slope() view returns (uint256)', 'function shape() view returns (uint256)', 'function cutoff() view returns (uint256)', 'function TARGET_UTILIZATION() view returns (int256)', 'function MIN_RATE_AT_TARGET() view returns (int256)', 'function MAX_RATE_AT_TARGET() view returns (int256)', 'function CURVE_STEEPNESS() view returns (int256)', 'function ADJUSTMENT_SPEED() view returns (int256)']);
type EulerNumbers = Partial<Record<typeof numbers[number], number>>;
/** A rate contract is of the kind whose numbers it can all give. */
const eulerKinds = { lines: ['baseRate', 'slope1', 'slope2', 'kink'], steep: ['baseRate', 'slope', 'shape', 'kink', 'cutoff'], moving: ['TARGET_UTILIZATION', 'MIN_RATE_AT_TARGET', 'MAX_RATE_AT_TARGET', 'CURVE_STEEPNESS', 'ADJUSTMENT_SPEED'] } as const;
const kindOf = (n: EulerNumbers) => (Object.keys(eulerKinds) as (keyof typeof eulerKinds)[]).find(kind => eulerKinds[kind].every(name => n[name] !== undefined));
/** The numbers of a rate contract are fixed when it is made, so each one is asked once. A contract that didn't give all of them is asked again next time. */
const eulerNumbers = new Map<string, EulerNumbers>();
async function readEulerNumbers(client: ChainClient, network: NetworkId, irms: Address[], blockNumber: bigint): Promise<Map<string, EulerNumbers>> {
  const wanted = [...new Set(irms.map(irm => irm.toLowerCase() as Address))], key = (irm: string) => `${network}:${irm}`, unread = wanted.filter(irm => !eulerNumbers.has(key(irm)));
  const found = new Map(wanted.flatMap(irm => eulerNumbers.has(key(irm)) ? [[irm as string, eulerNumbers.get(key(irm))!]] : []));
  if (!unread.length) return found;
  const rows = await client.multicall({ contracts: unread.flatMap(address => numbers.map(functionName => ({ address, abi: numberAbi, functionName }))), blockNumber, allowFailure: true, batchSize: 8192 });
  if (eulerNumbers.size > 2000) eulerNumbers.clear();
  unread.forEach((irm, i) => {
    const n: EulerNumbers = Object.fromEntries(numbers.flatMap((name, k) => { const row = rows[i * numbers.length + k]; return row?.status === 'success' ? [[name, Number(row.result)]] : []; }));
    found.set(irm, n); if (kindOf(n)) eulerNumbers.set(key(irm), n);
  });
  return found;
}
/** Where a rate contract of an unknown kind is asked for its rate: most of them near 100%, where rates climb. */
const ASKED_AT = [0, 25, 50, 70, 80, 85, 90, 93, 95, 97, 99, 100];
const pointsAt = (borrowed: bigint, supplied: bigint) => [...ASKED_AT.map(percent => supplied * BigInt(percent) / 100n), borrowed];
export interface EulerVault { address: Address; decimals: number; cash: bigint; borrowed: bigint; rateNow: number }
/** All vaults of one search together: their rate contracts and those contracts' numbers take one request each. */
export async function eulerLoanRates(client: ChainClient, network: NetworkId, vaults: EulerVault[], blockNumber: bigint): Promise<Model[]> {
  if (!vaults.length) return [];
  try {
    const irms = await client.multicall({ contracts: vaults.map(({ address }) => ({ address, abi: eulerAbi, functionName: 'interestRateModel' as const })), blockNumber, allowFailure: true, batchSize: 8192 });
    const known = await readEulerNumbers(client, network, irms.flatMap(row => row.status === 'success' && !same(row.result, zeroAddress) ? [row.result] : []), blockNumber);
    return await Promise.all(vaults.map((vault, i) => { const row = irms[i]; return row?.status === 'success' ? eulerModel(client, network, vault, row.result, known.get(row.result.toLowerCase()) ?? {}, blockNumber) : null; }));
  } catch { return vaults.map(() => null); }
}
const eulerModel = (client: ChainClient, network: NetworkId, { address: vault, decimals, cash, borrowed, rateNow }: EulerVault, irm: Address, n: EulerNumbers, blockNumber: bigint) => whenRead(decimals, async () => {
  const all = cash + borrowed;
  const base = { pool: `euler:${network}:${vault}`.toLowerCase(), borrowed: Number(borrowed), supplied: Number(all), today: rateNow }, year = (perSecondRay: number) => perSecondRay / 1e27 * EULER_YEAR_SECONDS;
  if (same(irm, zeroAddress)) return checked({ ...base, model: 'none', curve: flat(0) });
  const FULL = 2 ** 32 - 1, kind = kindOf(n);
  if (kind === 'lines') {
    const target = n.kink! / FULL, model = checked({ ...base, model: 'lines', curve: twoLines(target, year(n.baseRate!), year(n.slope1! * n.kink!), year(n.slope2! * (FULL - n.kink!))) });
    if (model) return model;
  } else if (kind === 'steep') {
    const k = n.kink! / FULL, slope = year(n.slope! * FULL), start = year(n.baseRate!), bent = slope * (1 - k) * (1 + n.shape!);
    const model = checked({ ...base, model: 'steep', cap: year(n.cutoff!), curve: [{ to: k, a: start, m: slope }, { a: start + k * slope * (1 + n.shape!) - bent, m: -slope * n.shape!, b: bent * (1 - k), c: 1 }] });
    if (model) return model;
  } else if (kind === 'moving') {
    // The vault keeps its old rate until someone uses it. The loan does, so the model starts from the refreshed one.
    const ask = (functionName: 'computeRateAtTargetView' | 'computeInterestRateView') => client.readContract({ address: irm, abi: eulerAbi, functionName, args: [vault, cash, borrowed], blockNumber });
    const [target, steepness, atTarget, fresh] = [n.TARGET_UTILIZATION! / 1e18, n.CURVE_STEEPNESS! / 1e18, ...(await Promise.all([ask('computeRateAtTargetView'), ask('computeInterestRateView')])).map(x => year(Number(x)))] as [number, number, number, number];
    const yearly = (perSecond: number) => perSecond / 1e18 * EULER_YEAR_SECONDS;
    const model = checked({ ...base, model: 'moving', curve: movingCurve(atTarget, target, steepness), moves: { target, speed: yearly(n.ADJUSTMENT_SPEED!), atTarget, lowest: yearly(n.MIN_RATE_AT_TARGET!), highest: yearly(n.MAX_RATE_AT_TARGET!) } }, fresh);
    if (model) return model;
  }
  if (!all) return null;
  const points = await Promise.all(pointsAt(borrowed, all).map(async debt => [useOf(Number(debt), Number(all)), year(Number(await client.readContract({ address: irm, abi: eulerAbi, functionName: 'computeInterestRateView', args: [vault, all - debt, debt], blockNumber })))] as const));
  return { ...base, model: 'asked', curve: linesThrough(points), estimated: true };
});

/** All Fluid vaults of a network draw a coin from one pool, so each coin is read once. */
export function createFluidLoanRates(client: ChainClient, network: NetworkId, blockNumber: bigint) {
  const d = loanRateDescription('fluid', 'lines'), resolver = d.contracts?.[network]?.[0] as Address | undefined, pools = new Map<string, Promise<Model>>();
  const read = (token: Address) => whenRead(0, async () => {
    if (!resolver) return null;
    const [q, decimals] = await Promise.all([
      client.readContract({ address: resolver, abi: fluidUtilizationAbi, functionName: 'getOverallTokenData', args: [token], blockNumber }),
      client.readContract({ address: normalizeMarketToken(token, network) as Address, abi: compoundAbi, functionName: 'decimals', blockNumber }),
    ]);
    const one = q.rateData.rateDataV1, two = q.rateData.rateDataV2, share = (x: bigint) => Number(x) / 1e4;
    const points = q.rateData.version === 1n ? [[one.kink, one.rateAtUtilizationKink] as const] : q.rateData.version === 2n ? [[two.kink1, two.rateAtUtilizationKink1] as const, [two.kink2, two.rateAtUtilizationKink2] as const] : null;
    if (!points) return null;
    const ends = q.rateData.version === 1n ? one : two;
    lenders.set(token.toLowerCase(), share(q.supplyRate));
    return inCoins(checked({ model: d.id, pool: fluidPool(network, token), borrowed: Number(q.totalBorrow), supplied: Number(q.totalSupply), today: share(q.borrowRate), curve: linesThrough([[0, share(ends.rateAtUtilizationZero)], ...points.map(([use, rate]) => [share(use), share(rate)] as const), [1, share(ends.rateAtUtilizationMax)]]) }), decimals);
  });
  /** What the pool pays its lenders, from the same reading. */
  const lenders = new Map<string, number>();
  /** The coin's pool itself, with its own rate. */
  const poolOf = (token: Address) => { const key = token.toLowerCase(); if (!pools.has(key)) pools.set(key, read(token)); return pools.get(key)!; };
  /** `rateNow`: what the vault charges. A vault that lends one coin multiplies the pool's rate, one that lends a pair adds to it. */
  return Object.assign(async (token: Address, rateNow: number, vault: { pair: boolean; magnifier: number; withoutInterest: boolean }): Promise<Model> => {
    const pool = await poolOf(token); if (!pool) return null;
    if (vault.withoutInterest && pool.today > 1e-9) return { ...pool, today: rateNow, curve: flat(rateNow) };
    return vault.pair ? { ...pool, today: rateNow, surcharge: rateNow - pool.today } : checked({ ...pool, today: rateNow, factor: vault.magnifier / 1e4 });
  }, { pool: poolOf, /** Known once the pool was read. */ supplyRate: (token: Address) => lenders.get(token.toLowerCase()) ?? null });
}

const policyAbi = parseAbi(['function monetary_policy() view returns (address)', 'function future_rate(address controller,int256 reserves,int256 debt) view returns (uint256)', 'function future_rate(int256 reserves,int256 debt) view returns (uint256)']);
/** Curve's rate contracts say what the rate would be after a change. Their answers give the curve: one rate, an exponential, or a hyperbola. Every other answer has to lie on it. */
export function curveThrough(points: readonly (readonly [use: number, rate: number])[]): { model: string; curve: RateStretch[]; estimated?: true } | null {
  const at = (use: number) => points.find(p => Math.abs(p[0] - use) < 1e-9)?.[1], start = at(0), near = at(.9), end = at(1);
  if (start === undefined || near === undefined || end === undefined || points.some(p => !Number.isFinite(p[1]) || p[1] < 0)) return null;
  const fits = (rate: (use: number) => number) => points.every(([use, asked]) => Math.abs(rate(use) - asked) <= 1e-4 * Math.max(asked, 1e-6));
  if (fits(() => start)) return { model: 'fixed', curve: flat(start) };
  const k = start > 0 ? Math.log(end / start) : NaN;
  if (Number.isFinite(k) && fits(use => start * Math.exp(k * use))) return { model: 'exponential', curve: [{ a: start, k }] };
  const q = (near - start) / (end - start), c = .9 * (1 - q) / (.9 - q), b = (end - start) * c * (c - 1), a = start - b / c;
  if (c > 1 && fits(use => a + b / (c - use))) return { model: 'steep', curve: [{ a, b, c }] };
  return { model: 'asked', curve: linesThrough(points), estimated: true };
}
export interface CurveMarket { controller: Address; version: 1 | 2; decimals: number; borrowed: bigint; supplied: bigint; rateNow: number }
/** Four levels and today's use tell the known shapes apart and leave at least one answer to check them with. The rest is asked only when none fits. */
const CURVE_ASKED_FIRST = [0, 70, 90, 100];
/** All markets of one search together. `closed`: Curve stopped new loans in this market. Its rate contract refuses every question about more debt with these words. */
export async function curveLoanRates(client: ChainClient, network: NetworkId, markets: CurveMarket[], blockNumber: bigint): Promise<{ model: Model; closed: boolean }[]> {
  if (!markets.length) return [];
  const results = markets.map(() => ({ model: null as Model, closed: false }));
  try {
    const policies = await client.multicall({ contracts: markets.map(({ controller }) => ({ address: controller, abi: policyAbi, functionName: 'monetary_policy' as const })), blockNumber, allowFailure: true, batchSize: 8192 });
    const answers = new Map<number, (readonly [use: number, rate: number])[]>(), failed = new Set<number>();
    const ask = async (which: number[], levels: number[], alsoNow: boolean) => {
      const questions = which.flatMap(i => {
        const { controller, version, borrowed, supplied } = markets[i]!, address = policies[i]!.result as Address;
        return [...levels.map(percent => supplied * BigInt(percent) / 100n), ...(alsoNow ? [borrowed] : [])].map(debt => ({ i, use: useOf(Number(debt), Number(supplied)), call: { address, abi: policyAbi, functionName: 'future_rate', args: version === 1 ? [controller, 0n, debt - borrowed] : [0n, debt - borrowed] } }));
      });
      const rows = await client.multicall({ contracts: questions.map(q => q.call) as never[], blockNumber, allowFailure: true, batchSize: 8192 }) as { status: string; result?: unknown; error?: unknown }[];
      questions.forEach(({ i, use }, k) => {
        const row = rows[k];
        if (row?.status === 'success') answers.set(i, [...(answers.get(i) ?? []), [use, perSecondApr(row.result as bigint)]]);
        else { results[i]!.closed ||= /borrowing disabled/i.test(String(row?.error)); failed.add(i); }
      });
    };
    const asked = markets.flatMap((m, i) => m.supplied > 0n && policies[i]?.status === 'success' ? [i] : []);
    if (asked.length) await ask(asked, CURVE_ASKED_FIRST, true);
    const found = (i: number) => failed.has(i) ? null : curveThrough(answers.get(i) ?? []), unknown = asked.filter(i => found(i)?.estimated);
    if (unknown.length) await ask(unknown, ASKED_AT.filter(level => !CURVE_ASKED_FIRST.includes(level)), false);
    for (const i of asked) {
      // The market keeps its old rate until someone uses it, so today's rate can be far off the curve. The answers are what it would set now.
      const { controller, decimals, borrowed, supplied, rateNow } = markets[i]!, curve = found(i);
      if (curve) results[i]!.model = inCoins({ ...curve, pool: `curve:${network}:${controller}`.toLowerCase(), borrowed: Number(borrowed), supplied: Number(supplied), today: rateNow }, decimals);
    }
  } catch { /* What could not be read stays unknown. */ }
  return results;
}
