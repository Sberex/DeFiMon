import { networks } from '../server/networks';
import type { NetworkId } from '../src/types';
import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, keccak256, parseAbiParameters, type Address, type Hex } from 'viem';
import { morphoHealth, morphoSharesToAssets, readMorpho } from '../server/adapters/morpho';
import { MORPHO_BLUE, type MorphoDiscovery, type MorphoMarketRef, type MorphoToken, type MorphoVaultRef } from '../server/morpho-discovery';
import { morphoCoreAbi as coreAbi, morphoMulticallAbi as multiAbi, morphoVaultAbi as vaultAbi } from '../server/abis/morpho';
import type { ChainClient } from '../server/rpc';
import { badDebtReasons, isBadDebtPosition, overviewProtocols } from '../src/risk-assessment';
import { createCoverTest, type LoansOf } from '../server/covered-part';
import { coveredText, failedDeposit } from '../src/covered-part';
import { positionMonthlyInterest, protocolMonthlyInterest } from '../src/monthly-interest';
import { pieces } from '../src/losses';
import { positionHealth } from '../src/health';
import type { Portfolio } from '../src/types';
const wallet = '0x1111111111111111111111111111111111111111';
const USDC = '0x2222222222222222222222222222222222222222';
const ETH = '0x3333333333333333333333333333333333333333';
const ORACLE = '0x4444444444444444444444444444444444444444';
const IRM = '0x5555555555555555555555555555555555555555';
const V1 = '0x6666666666666666666666666666666666666666';
const V2 = '0x7777777777777777777777777777777777777777';
const FACTORY = '0x8888888888888888888888888888888888888888';
const E18 = 10n ** 18n; const E6 = 10n ** 6n;
const loan: MorphoToken = { address: USDC, symbol: 'USDC', decimals: 6, priceUsd: 1 };
const collateral: MorphoToken = { address: ETH, symbol: 'WETH', decimals: 18, priceUsd: 3000 };
function fixture(options: { network?: NetworkId; emptyVault?: boolean; vaults?: boolean; market?: boolean; noDebt?: boolean; noCollateral?: boolean; closed?: boolean; oracleFail?: boolean; oracleZero?: boolean; loanSupply?: bigint; missingLoanPrice?: boolean; missingCollateralPrice?: boolean; sameAsset?: boolean; unregistered?: boolean; invalidId?: boolean; metadataMismatch?: boolean; failSimulation?: boolean; loanPrice?: number; /** Everything is lent out. */ full?: boolean; loans?: Awaited<ReturnType<LoansOf>>; listed?: boolean; sale?: (coins: number) => number | null; collateralUsd?: number | null; /** WETH in Morpho's contract. */ held?: bigint } = {}) {
  const coreAddress = networks[options.network ?? 'ethereum'].morphoBlue!;
  const params = { loanToken: USDC, collateralToken: options.sameAsset ? USDC : ETH, oracle: ORACLE, irm: IRM, lltv: 860000000000000000n } as const;
  const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'), [params.loanToken, params.collateralToken, params.oracle, params.irm, params.lltv]));
  const marketRef: MorphoMarketRef = { id: options.invalidId ? `0x${'a'.repeat(64)}` : id, loan: { ...loan, priceUsd: options.missingLoanPrice ? null : options.loanPrice ?? 1 }, collateral: options.sameAsset ? { ...loan } : { ...collateral, priceUsd: options.missingCollateralPrice ? null : options.collateralUsd === undefined ? 3000 : options.collateralUsd } };
  const v1: MorphoVaultRef = { address: V1, name: 'Vault one', factory: FACTORY, version: 1, asset: loan };
  const v2: MorphoVaultRef = { address: V2, name: 'Vault two', factory: FACTORY, version: 2, asset: loan };
  const discovery: MorphoDiscovery = { markets: options.market === false ? [] : [marketRef], vaults: options.vaults ? [v1, v2] : [], successfulFamilies: 3, warnings: [] };
  const blocks: bigint[] = []; const simulated: string[][] = []; const calls: string[] = [];
  const client = {
    readContract: async ({ address, functionName, blockNumber }: { address: Address; functionName: string; blockNumber: bigint }) => {
      blocks.push(blockNumber); calls.push(`${address}:${functionName}`);
      switch (functionName) {
        case 'idToMarketParams': return params;
        case 'symbol': return address === ETH ? 'WETH' : 'USDC';
        case 'decimals': return options.metadataMismatch ? 8 : address === ETH ? 18 : 6;
        case 'price': if (options.oracleFail) throw new Error('secret provider details'); return options.oracleZero ? 0n : options.sameAsset ? 10n ** 36n : 3000n * 10n ** 24n;
        case 'isMetaMorpho': case 'isVaultV2': return !options.unregistered;
        case 'MORPHO': return coreAddress;
        case 'owner': case 'curator': return wallet;
        case 'totalAssets': return options.emptyVault ? 0n : 1000n * E6;
        case 'asset': return USDC;
        case 'balanceOf': if (address === ETH) return (options.held ?? 1000n) * E18; return options.closed || options.emptyVault ? 0n : 2n * E18;
        case 'convertToAssets': return 120n * E6;
        default: throw new Error(functionName);
      }
    },
    call: async ({ data, blockNumber }: { data: Hex; blockNumber: bigint }) => {
      blocks.push(blockNumber);
      if (options.failSimulation) throw new Error('secret provider details');
      const decoded = decodeFunctionData({ abi: multiAbi, data });
      expect(decoded.functionName).toBe('aggregate3');
      const batch = decoded.args[0]; expect(batch.every(c => c.allowFailure === false)).toBe(true);
      let output: Hex[];
      if (batch[0].target.toLowerCase() === coreAddress.toLowerCase()) {
        const names = batch.map(c => decodeFunctionData({ abi: coreAbi, data: c.callData }).functionName);
        simulated.push(names); expect(names).toEqual(['accrueInterest', 'market', 'position']);
        const market = { totalSupplyAssets: 1_000_000n * E6, totalSupplyShares: 1_000_000n * E6 * 1_000_000n, totalBorrowAssets: (options.full ? 1_000_000n : 500_000n) * E6, totalBorrowShares: (options.full ? 1_000_000n : 500_000n) * E6 * 1_000_000n, lastUpdate: 123n, fee: 0n };
        const position = { supplyShares: options.closed ? 0n : (options.loanSupply ?? 500n) * E6 * 1_000_000n, borrowShares: options.noDebt || options.closed ? 0n : 2000n * E6 * 1_000_000n, collateral: options.closed || options.noCollateral ? 0n : options.sameAsset ? 10000n * E6 : 2n * E18 };
        output = ['0x', encodeFunctionResult({ abi: coreAbi, functionName: 'market', result: market }), encodeFunctionResult({ abi: coreAbi, functionName: 'position', result: position })];
      } else {
        const names = batch.map(c => decodeFunctionData({ abi: vaultAbi, data: c.callData }).functionName);
        simulated.push(names); expect(names).toEqual(['accrueInterest', 'balanceOf', 'totalSupply', '_totalAssets', 'virtualShares']);
        output = ['0x', encodeFunctionResult({ abi: vaultAbi, functionName: 'balanceOf', result: options.closed || options.emptyVault ? 0n : 100n * E18 }), encodeFunctionResult({ abi: vaultAbi, functionName: 'totalSupply', result: options.emptyVault ? 0n : 1000n * E18 }), encodeFunctionResult({ abi: vaultAbi, functionName: '_totalAssets', result: options.emptyVault ? 0n : 1000n * E6 }), encodeFunctionResult({ abi: vaultAbi, functionName: 'virtualShares', result: 10n ** 12n })];
      }
      return { data: encodeFunctionResult({ abi: multiAbi, functionName: 'aggregate3', result: output.map(returnData => ({ success: true, returnData })) }) };
    },
  } as unknown as ChainClient;
  return { client, discovery, blocks, simulated, calls, read: () => readMorpho(client, wallet, 123n, async () => discovery, options.network, undefined, createCoverTest(client, options.network ?? 'ethereum', 123n, coreAddress, { loansOf: async () => options.loans ?? null, prices: async () => new Map(), listed: async () => options.listed ?? false, sell: async (_c, _n, _h, _t, coins) => options.sale ? options.sale(coins) : options.collateralUsd === null ? null : coins * (options.collateralUsd ?? 3000) })) };
}
describe('Morpho Blue markets', () => {
  it('checks market collateral oracles even for a supply-only deposit with no wallet borrowing', async () => {
    const r = await fixture({ noDebt: true, noCollateral: true, oracleFail: true, full: true }).read();
    expect(r.positions[0].assets[0].supplied).toBe(500);
    expect(r.positions[0].collateralOracleChecks?.[0].status).toBe('unavailable');
    // Nobody lists the loans, and the contract holds enough for all of them: what they pay back is not known.
    expect(r.positions[0]).toMatchObject({ suppliedUsd: null, covered: { part: null, claim: 500 } });
    expect(badDebtReasons('morpho', r.positions[0])).toHaveLength(1);
    // With half of the market's money free, this small deposit can leave whole.
    const free = (await fixture({ noDebt: true, noCollateral: true, oracleFail: true }).read()).positions[0]; expect(free).toMatchObject({ suppliedUsd: 500, covered: { part: 1 } }); expect(badDebtReasons('morpho', free)).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('secret provider details');
  });
  /** One loan of 990,000 USDC with 5 WETH behind it, one of 10,000 with 10 WETH. */
  const loans = [{ shares: 990_000n * E6 * 1_000_000n, collateral: 5n * E18 }, { shares: 10_000n * E6 * 1_000_000n, collateral: 10n * E18 }], lender = { noDebt: true, noCollateral: true, full: true, loans };
  it('counts a deposit in a failed market with the part its borrowers can pay back, and none of its interest', async () => {
    // 5 WETH bring 15,000 / 1.0438 = 14,370. With the other loan 24,370 of 1,000,000 USDC come back.
    const part = (15_000 / (1 / (.3 * .86 + .7)) + 10_000) / 1_000_000;
    for (const silent of [false, true]) {
      const r = await fixture({ ...lender, oracleFail: silent }).read(), p = r.positions[0]!;
      expect(p.covered).toMatchObject({ claim: 500, symbol: 'USDC' }); expect(p.covered!.part).toBeCloseTo(part, 9);
      expect(p.suppliedUsd).toBeCloseTo(500 * part, 6); expect(p.assets[0]).toMatchObject({ supplyRate: { apr: 0 } }); expect(p.assets[0]!.supplied + p.assets[0]!.uncovered!).toBeCloseTo(500, 9);
      expect(positionMonthlyInterest(p).nplUsd).toBe(0); expect(failedDeposit(p)).toBe(true);
      // It is no Bad debt: the part that comes back is in the totals.
      expect(badDebtReasons('morpho', p)).toEqual([]); expect(protocolMonthlyInterest(r).netValueUsd).toBeCloseTo(500 * part, 6);
      expect(coveredText(p)).toContain('500 USDC is owed to you on paper. The borrowers can pay back about 2.44% of it');
      const [piece] = pieces({ address: wallet, chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: [r] } as unknown as Portfolio); expect(positionHealth([piece!], null)[0]).toMatchObject({ state: 'impaired', reasons: ['The borrowers can pay back only 2.4% of this deposit'] });
    }
  });
  it('counts what exchanges pay for all of the collateral at once, not a price that holds for a small sale', async () => {
    // 1,000,000 USDC are owed against 400 WETH. A price list says 3,000, exchanges pay 1,000 for the first and a tenth of it when all are sold.
    const sold: number[] = [], sale = (coins: number) => { sold.push(coins); return coins * (coins > 1 ? 100 : 1_000); }, loans = [{ shares: 1_000_000n * E6 * 1_000_000n, collateral: 400n * E18 }], kept = 1 / (.3 * .86 + .7);
    const p = (await fixture({ ...lender, loans, sale }).read()).positions[0]!; expect(p.covered!.part).toBeCloseTo(40_000 / kept / 1_000_000, 9);
    // The first sale is worth about $1,000, the second is everything.
    expect(sold).toEqual([1_000 / 3_000, 400]);
    // A loan that its collateral covers at the exchanges' price is not sold: the borrower has something to lose. Only the other one is.
    const two = [{ shares: 600_000n * E6 * 1_000_000n, collateral: 700n * E18 }, { shares: 400_000n * E6 * 1_000_000n, collateral: 200n * E18 }]; sold.length = 0;
    expect((await fixture({ ...lender, loans: two, sale }).read()).positions[0]!.covered!.part).toBeCloseTo((600_000 + 20_000 / kept) / 1_000_000, 9); expect(sold[1]).toBe(200);
  });
  it('takes the exchanges’ word that nobody buys a coin, except on the lender’s own list, and never guesses when they do not answer', async () => {
    const covered = [{ shares: 1_000_000n * E6 * 1_000_000n, collateral: 500n * E18 }], part = async (o: Parameters<typeof fixture>[0]) => (await fixture({ ...lender, loans: covered, ...o }).read()).positions[0]!.covered!.part;
    // Nobody buys it and no list knows a price.
    expect(await part({ collateralUsd: null, sale: () => 0 })).toBe(0);
    // A price without a buyer proves nothing, unless Morpho lists the market: then its issuer pays that price.
    expect(await part({ sale: () => 0 })).toBeNull(); expect(await part({ sale: () => 0, listed: true })).toBe(1); expect(await part({ sale: () => 0, listed: true, collateralUsd: 1_000 })).toBeCloseTo(500_000 * .958 / 1_000_000, 9);
    // The exchanges can't be asked: a sound market stays sound, a failed one is Unknown.
    expect(await part({ sale: () => null })).toBe(1); expect(await part({ sale: () => null, collateralUsd: 1_000 })).toBeNull();
    // The small sale was answered and the large one was not.
    expect(await part({ sale: coins => coins > 1 ? null : coins * 100 })).toBeNull();
  });
  it('believes the contract when the books name more collateral than it holds, and an unpriced coin that is not there', async () => {
    const p = (await fixture({ ...lender, held: 1n }).read()).positions[0]!; expect(p.covered!.part).toBeCloseTo(3_000 * .958 / 1_000_000, 9);
    const none = (await fixture({ ...lender, collateralUsd: null, loans: [{ shares: 1_000_000n * E6 * 1_000_000n, collateral: 1n }] }).read()).positions[0]!; expect(none).toMatchObject({ suppliedUsd: 0, covered: { part: 0 }, assets: [{ supplied: 0, uncovered: 500 }] });
    const unknown = (await fixture({ ...lender, collateralUsd: null }).read()).positions[0]!; expect(unknown).toMatchObject({ suppliedUsd: null, covered: { part: null } }); expect(isBadDebtPosition('morpho', unknown)).toBe(true); expect(coveredText(unknown)).toContain('its value is Unknown');
  });
  it('counts a full market in full when its loans are covered, and tests one whose lender price is far from the market', async () => {
    const good = [{ shares: 1_000_000n * E6 * 1_000_000n, collateral: 500n * E18 }];
    expect((await fixture({ ...lender, loans: good }).read()).positions[0]).toMatchObject({ suppliedUsd: 500, covered: { part: 1 } });
    // WETH trades at 2,000 while the lender still counts 3,000: loans at their limit of 86% are not covered. The deposit is larger than what is free.
    const p = (await fixture({ noDebt: true, noCollateral: true, loanSupply: 600_000n, collateralUsd: 2_000, loans: [{ shares: 500_000n * E6 * 1_000_000n, collateral: 100n * E18 }] }).read()).positions[0]!;
    expect(p.covered!.part).toBeCloseTo(500 / 600, 6);
    expect((await fixture({ noDebt: true, noCollateral: true, loanSupply: 600_000n, collateralUsd: 2_900 }).read()).positions[0]).not.toHaveProperty('covered');
  });
  it('leaves out only the loan and its collateral when the loan is a bad debt', async () => {
    // $2,000 owed against 2 WETH that the market now pays $900 for: $1,800. The 500 USDC lent beside it back nothing and still count.
    const r = await fixture({ collateralUsd: 900 }).read(); expect(badDebtReasons('morpho', r.positions[0]!)).toHaveLength(1);
    const [left] = overviewProtocols([r])[0]!.positions; expect(left).toMatchObject({ suppliedUsd: 500, debtUsd: 0, healthFactor: null, assets: [{ symbol: 'USDC', supplied: 500, borrowed: 0 }] });
    expect(protocolMonthlyInterest(r).netValueUsd).toBe(500); expect(overviewProtocols(overviewProtocols([r]))[0]!.positions).toHaveLength(1);
  });
  it('simulates interest before reading shares and uses raw oracle scaling for risk and liquidation boundaries', async () => {
    const m = fixture(); const r = await m.read(); const p = r.positions[0];
    expect(r.status).toBe('ok'); expect(p.suppliedUsd).toBe(6500); expect(p.debtUsd).toBe(2000);
    expect(p.healthFactor).toBe(2.58); expect(p.risk).toBe('lower');
    expect(p.assets.find(a => a.symbol === 'WETH')?.liquidationPriceUsd).toBeCloseTo(1162.79069767);
    expect(p.liquidationQuote?.current).toBeCloseTo(3000); expect(p.liquidationQuote?.unit).toBe('USDC per WETH');
    expect(m.simulated).toEqual([['accrueInterest', 'market', 'position']]);
    expect(m.blocks.every(b => b === 123n)).toBe(true);
  });
  it('counts loan supply in net value but never uses it as borrowing protection', async () => {
    const result = await fixture({ loanSupply: 100000n }).read(); const p = result.positions[0];
    expect(p.suppliedUsd).toBe(106000); expect(p.healthFactor).toBe(2.58);
    expect(p.assets.find(a => a.symbol === 'USDC')).toMatchObject({ supplied: 100000, borrowed: 2000, collateral: false });
  });
  it('separates debt-free collateral deposits from liquidation-risk positions', async () => {
    const p = (await fixture({ noDebt: true }).read()).positions[0];
    expect(p.risk).toBe('no-debt'); expect(p.healthFactor).toBeNull(); expect(p.debtUsd).toBe(0);
    expect(p.assets.every(a => a.liquidationPriceUsd === null)).toBe(true);
    expect(p.morphoMarket?.supplyOnly).toBe(false);
  });
  it('classifies loan-token-only supply as a deposit and retains the market collateral without inventing a personal holding', async () => {
    const p = (await fixture({ noDebt: true, noCollateral: true }).read()).positions[0];
    expect(p.morphoMarket).toEqual({ supplyOnly: true, loanAsset: { address: USDC, symbol: 'USDC' }, collateralAsset: { address: ETH, symbol: 'WETH' } });
    expect(p.label).toContain('Morpho lending deposit · USDC · WETH / USDC');
    expect(p.label).not.toContain('no collateral'); expect(p.vault).toBeUndefined();
    expect(p.assets).toHaveLength(1); expect(p.assets[0]).toMatchObject({ symbol: 'USDC', supplied: 500, borrowed: 0, collateral: false });
    expect(p.suppliedUsd).toBe(500); expect(p.debtUsd).toBe(0); expect(p.healthFactor).toBeNull();
  });
  it('retains quantities and oracle risk when either indicative USD price is missing', async () => {
    for (const opts of [{ missingLoanPrice: true }, { missingCollateralPrice: true }]) {
      const r = await fixture(opts).read(); const p = r.positions[0];
      expect(r.status).toBe('partial'); expect(p.suppliedUsd).toBeNull(); expect(p.healthFactor).toBe(2.58);
      expect(p.liquidationQuote?.threshold).toBeCloseTo(1162.79069767);
      if ('missingLoanPrice' in opts) { expect(p.debtUsd).toBeNull(); expect(p.assets.find(a => a.collateral)?.liquidationPriceUsd).toBeNull(); }
    }
  });
  it('does not assume the debt token trades at a dollar peg or use spot prices to determine health', async () => {
    const p = (await fixture({ loanPrice: .92 }).read()).positions[0];
    expect(p.debtUsd).toBe(1840); expect(p.healthFactor).toBe(2.58);
    expect(p.assets.find(a => a.collateral)?.liquidationPriceUsd).toBeCloseTo(1162.79069767 * .92);
  });
  it('withholds risk when the oracle reverts but respects an actual zero oracle value in protocol health', async () => {
    const failed = await fixture({ oracleFail: true }).read();
    expect(failed.status).toBe('partial'); expect(failed.positions[0].risk).toBe('unknown');
    expect(failed.positions[0].debtUsd).toBe(2000); expect(failed.positions[0].liquidationQuote).toBeUndefined();
    expect(JSON.stringify(failed)).not.toContain('secret provider details');
    const zero = await fixture({ oracleZero: true }).read();
    expect(zero.positions[0].healthFactor).toBe(0); expect(zero.positions[0].risk).toBe('liquidatable');
    expect(zero.positions[0].assets.every(a => a.liquidationPriceUsd === null)).toBe(true);
  });
  it('rejects market identity and token precision mismatches rather than showing incorrect balances', async () => {
    for (const options of [{ invalidId: true }, { metadataMismatch: true }]) {
      const r = await fixture(options).read(); expect(r.status).toBe('partial'); expect(r.positions[0].suppliedUsd).toBeNull(); expect(r.positions[0].risk).toBe('unknown');
    }
  });
  it('merges identical collateral/loan tokens without counting the loan deposit as extra collateral', async () => {
    const p = (await fixture({ sameAsset: true }).read()).positions[0];
    expect(p.assets[0].lltv).toBe(.86);
    expect(p.assets).toHaveLength(1); expect(p.suppliedUsd).toBe(10500); expect(p.debtUsd).toBe(2000); expect(p.healthFactor).toBe(4.3);
    expect(p.assets[0].liquidationThreshold).toBeCloseTo(8600 / 10500);
    expect(p.assets[0].liquidationPriceUsd).toBeNull();
  });
});
describe('Morpho vault deposits', () => {
  it('converts vault V1 shares once and includes simulated V2 accrual/fee minting before valuing shares', async () => {
    const m = fixture({ market: false, vaults: true }); const r = await m.read();
    expect(r.status).toBe('ok'); expect(r.positions).toHaveLength(2);
    expect(r.positions.map(p => p.suppliedUsd)).toEqual([120, 100]);
    expect(r.positions.every(p => p.debtUsd === 0 && p.risk === 'no-debt' && p.healthFactor === null)).toBe(true);
    expect(m.calls).not.toContain(`${V2}:balanceOf`); // V2 balance is read after accrual inside the same simulation.
    expect(m.blocks.every(b => b === 123n)).toBe(true);
  });
  it('does not count a vault’s underlying loans a second time', async () => {
    const r = await fixture({ vaults: true }).read();
    expect(r.positions).toHaveLength(3);
    expect(r.positions.reduce((sum, p) => sum + p.suppliedUsd!, 0)).toBe(6720);
    expect(r.positions.reduce((sum, p) => sum + p.debtUsd!, 0)).toBe(2000);
  });
  it('rejects unregistered vaults and preserves unknown balances instead of a fake empty deposit', async () => {
    const r = await fixture({ market: false, vaults: true, unregistered: true }).read();
    expect(r.status).toBe('partial'); expect(r.positions).toHaveLength(2);
    expect(r.positions.every(p => p.suppliedUsd === null && p.risk === 'unknown')).toBe(true);
  });
});
it('distinguishes unavailable discovery, verified empty references, and closed on-chain positions', async () => {
  const m = fixture();
  await expect(readMorpho(m.client, wallet, 123n, async () => ({ markets: [], vaults: [], warnings: ['unavailable'], successfulFamilies: 0 }))).rejects.toThrow('discovery unavailable');
  expect((await fixture({ closed: true, vaults: true }).read()).positions).toEqual([]);
  expect((await readMorpho(m.client, wallet, 123n, async () => ({ markets: [], vaults: [], warnings: [], successfulFamilies: 3 }))).status).toBe('ok');
});
it('keeps successful discovery families while clearly marking incomplete coverage', async () => {
  const m = fixture(); m.discovery.successfulFamilies = 1; m.discovery.warnings.push('Vault lookup unavailable');
  const r = await m.read(); expect(r.status).toBe('partial'); expect(r.positions[0].suppliedUsd).toBe(6500);
});
it('prevents duplicate entries from inflating balances', async () => {
  const m = fixture({ vaults: true }); m.discovery.markets.push(m.discovery.markets[0]); m.discovery.vaults.push(m.discovery.vaults[0]);
  const r = await m.read(); expect(r.positions).toHaveLength(3); expect(r.status).toBe('partial');
});
it('rounds supply down and debt up with virtual assets/shares, including small positions', () => {
  expect(morphoSharesToAssets(1n, 0n, 0n)).toBe(0n);
  expect(morphoSharesToAssets(1n, 0n, 0n, true)).toBe(1n);
  expect(morphoSharesToAssets(1_000_000n, 10n, 1_000_000n)).toBe(5n);
  expect(morphoSharesToAssets(1_000_000n, 10n, 1_000_000n, true)).toBe(6n);
});
it('matches both protocol floor operations rather than overstating dust collateral capacity', () => {
  expect(morphoHealth(3n, 1n, 5n * 10n ** 35n, 800000000000000000n)).toBe(0);
  expect(morphoHealth(2n * E18, 2000n * E6, 3000n * 10n ** 24n, 860000000000000000n)).toBe(2.58);
  expect(morphoHealth(E18, 0n, null, E18)).toBeNull();
});

it('uses Arbitrum’s distinct Morpho core for market and vault verification, without reading Ethereum core data', async () => {
  const m = fixture({ network: 'arbitrum', vaults: true });
  const result = await m.read();
  expect(result.coverage).toContain('Arbitrum'); expect(result.positions).toHaveLength(3);
  expect(result.positions[0].healthFactor).toBe(2.58);
  expect(m.calls.some(call => call.startsWith(`${networks.arbitrum.morphoBlue}:idToMarketParams`))).toBe(true);
  expect(m.calls.some(call => call.startsWith(`${MORPHO_BLUE}:`))).toBe(false);
  expect(m.blocks.every(block => block === 123n)).toBe(true);
});


describe('associated Morpho vaults with zero personal deposits', () => {
  it('keeps both versions for creators/current curators/owners without counting managed assets as personal deposits on Ethereum and Arbitrum', async () => {
    for (const network of ['ethereum', 'arbitrum'] as const) {
      const m = fixture({ network, market: false, vaults: true, closed: true });
      m.discovery.vaults[0].roles = ['creator', 'curator', 'owner']; m.discovery.vaults[1].roles = ['curator', 'owner'];
      const result = await m.read();
      expect(result.positions).toHaveLength(2);
      expect(result.positions.every(p => p.suppliedUsd === 0 && p.debtUsd === 0 && p.assets[0].supplied === 0)).toBe(true);
      expect(result.positions.map(p => p.vault?.totalAssets)).toEqual([1000, 1000]);
      expect(result.positions[0].vault?.roles).toEqual([{ role: 'creator', source: 'api' }, { role: 'curator', source: 'onchain' }, { role: 'owner', source: 'onchain' }]);
      expect(result.positions[1].vault?.roles).toEqual([{ role: 'curator', source: 'onchain' }, { role: 'owner', source: 'onchain' }]);
    }
  });
  it('still omits zero-share vaults without an associated role and removes stale indexed roles that no longer match on chain', async () => {
    expect((await fixture({ market: false, vaults: true, closed: true }).read()).positions).toEqual([]);
    const m = fixture({ market: false, vaults: true, closed: true });
    m.discovery.vaults.forEach(v => { v.roles = ['owner']; });
    const client = { ...m.client, readContract: async (args: any) => args.functionName === 'owner' ? USDC : m.client.readContract(args) } as unknown as ChainClient;
    const result = await readMorpho(client, wallet, 123n, async () => m.discovery);
    expect(result.positions).toEqual([]); expect(result.status).toBe('partial'); expect(result.message).toContain('roles changed');
  });
  it('keeps a labeled indexed role when its on-chain lookup fails without turning personal zero balances into managed assets', async () => {
    const m = fixture({ market: false, vaults: true, closed: true });
    m.discovery.vaults.forEach(v => { v.roles = ['curator']; });
    const client = { ...m.client, readContract: async (args: any) => { if (args.functionName === 'curator') throw new Error('private-provider-secret'); return m.client.readContract(args); } } as unknown as ChainClient;
    const result = await readMorpho(client, wallet, 123n, async () => m.discovery);
    expect(result.positions).toHaveLength(2); expect(result.status).toBe('partial');
    expect(result.positions.every(p => p.vault?.roles[0].source === 'api' && p.suppliedUsd === 0)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private-provider-secret');
  });
});

it('shows associated vaults that have no deposits from anyone, with known zero personal balances', async () => {
  const m = fixture({ market: false, vaults: true, emptyVault: true });
  m.discovery.vaults.forEach(v => { v.roles = ['owner']; });
  const result = await m.read();
  expect(result.positions).toHaveLength(2);
  expect(result.positions.every(p => p.suppliedUsd === 0 && p.vault?.totalAssets === 0 && p.vault?.totalAssetsUsd === 0)).toBe(true);
});

it('reports verified personal discovery separately from associated-vault warnings', async () => {
  const { client } = fixture({ market: false });
  const result = await readMorpho(client, wallet, 123n, async () => ({ markets: [], vaults: [], successfulFamilies: 6, holdingsComplete: true, warnings: ['Morpho V2 curator vault discovery is unavailable.', 'Morpho V2 owner vault discovery is unavailable.'] }), 'arbitrum');
  expect(result.status).toBe('partial'); expect(result.positions).toEqual([]);
  expect(result.balanceDiscoveryComplete).toBe(true);
  expect(result.message).toContain('curator');
});
