import { expect, it } from 'vitest';
import { readEuler, eulerSubaccounts } from '../server/adapters/euler';
import { readEulerMarkets } from '../server/market-euler';
import { createEulerReader, resolveEulerCap, eulerBorrowApy, EULER_YEAR_SECONDS } from '../server/euler';
import { protocolMonthlyInterest, totalMonthlyInterest } from '../src/monthly-interest';
import { expandTargets } from '../server/market-readers';
import { eulerFixture, wallet, subaccount, collateral, debt, deposit, WETH, USDC } from './fixtures/euler';
import { badDebtReasons } from '../src/risk-assessment';
it('detects failing Euler collateral routes even when external token USD prices are available', async () => {
  const f = eulerFixture({ collateralOracleFailure: true });
  const result = await readEuler(f.client, wallet, 321n, 'ethereum', f.prices);
  const loan = result.positions.find(p => p.marketAddress?.toLowerCase() === debt)!;
  expect(loan.suppliedUsd).toBe(6000);
  expect(badDebtReasons('euler', loan)).toHaveLength(1);
  expect(protocolMonthlyInterest(result).netValueUsd).toBe(500);
  expect(JSON.stringify(loan.collateralOracleChecks)).not.toContain('private-provider-key');
});
it('derives all 256 EVC subaccounts without crossing the owner prefix', () => {
  const accounts = eulerSubaccounts(wallet);
  expect(new Set(accounts.map(a => a.toLowerCase())).size).toBe(256);
  expect(accounts.every(a => a.slice(0, -2).toLowerCase() === wallet.slice(0, -2))).toBe(true);
  expect(accounts.map(a => a.toLowerCase())).toContain(subaccount);
});
it.each(['ethereum', 'arbitrum', 'plasma', 'base'] as const)('reads isolated loans, collateral, passive deposits and instant rates on %s', async network => {
  const f = eulerFixture({ network });
  const result = await readEuler(f.client, wallet, 321n, network, f.prices);
  expect(result.status).toBe('ok'); expect(result.balanceDiscoveryComplete).toBe(true);
  expect(result.positions).toHaveLength(2);
  const loan = result.positions.find(p => p.marketAddress?.toLowerCase() === debt)!;
  expect(loan).toMatchObject({ suppliedUsd: 6000, debtUsd: 1000, healthFactor: 4.8, risk: 'lower' });
  // At most 15% off the collateral, and only what the loan is short.
  expect(loan.forcedSale).toMatchObject({ closes: 'all', grows: 'late' }); expect(loan.forcedSale!.penalty).toBeCloseTo(1 / .85 - 1);
  expect(result.positions.find(p => p !== loan)).not.toHaveProperty('forcedSale');
  expect(loan.assets.find(a => a.address.toLowerCase() === WETH)).toMatchObject({ supplied: 2, liquidationThreshold: .8, collateral: true });
  expect(loan.assets.find(a => a.address.toLowerCase() === USDC)?.borrowRate?.apr).toBeCloseTo(.031556952);
  expect(loan.receiptTokens?.map(a => a.toLowerCase())).toEqual([debt, collateral]);
  expect(protocolMonthlyInterest(result).netValueUsd).toBe(5500);
  expect(f.calls.filter(c => c.name === 'getControllers')).toHaveLength(256);
  expect(f.calls.filter(c => c.name === 'getAccountOwner')).toHaveLength(1);
});
it('counts main-account collateral and direct deposit shares once without duplicating either in another position', async () => {
  const f = eulerFixture({ mainLoan: true });
  const result = await readEuler(f.client, wallet, 321n, 'ethereum', f.prices);
  expect(result.positions).toHaveLength(2);
  expect(result.positions.reduce((s, p) => s + p.suppliedUsd!, 0)).toBe(6500);
  expect(result.positions.reduce((s, p) => s + p.debtUsd!, 0)).toBe(1000);
  expect(result.positions.filter(p => p.receiptTokens?.some(a => a.toLowerCase() === collateral))).toHaveLength(1);
});
it('retains readable positions but withholds complete NPL when registry or wallet balance discovery fails', async () => {
  for (const options of [{ badBalance: true }, { missingSlice: true }, { badFactory: true }]) {
    const f = eulerFixture(options);
    const result = await readEuler(f.client, wallet, 321n, 'ethereum', f.prices);
    expect(result.status).toBe('partial'); expect(result.balanceDiscoveryComplete).toBe(false);
    expect(totalMonthlyInterest([result]).nplUsd).toBeNull();
    expect(JSON.stringify(result)).not.toContain('private-provider-key');
  }
});
it('keeps balances and NPL when liquidation health is unknown, without inventing liquidation prices', async () => {
  const f = eulerFixture({ oracleFailure: true });
  const result = await readEuler(f.client, wallet, 321n, 'ethereum', f.prices);
  const loan = result.positions.find(p => p.marketAddress?.toLowerCase() === debt)!;
  expect(loan.risk).toBe('unknown'); expect(loan.healthFactor).toBeNull();
  expect(loan.assets.every(a => a.liquidationPriceUsd === null)).toBe(true);
  expect(totalMonthlyInterest([result]).nplUsd).not.toBeNull();
});
it('keeps unknown APRs unknown and uses only verified Euler USD-unit oracle routes as a price fallback', async () => {
  const f = eulerFixture({ rateFailure: true });
  const result = await readEuler(f.client, wallet, 321n, 'ethereum', f.prices);
  expect(result.positions[0].suppliedUsd).not.toBeNull(); expect(totalMonthlyInterest([result]).nplUsd).toBeNull();
  const fallback = eulerFixture({ usdOracle: true });
  const priced = await readEuler(fallback.client, wallet, 321n, 'ethereum', async () => new Map());
  expect(priced.positions[0].assets.every(a => a.priceSource === 'euler-oracle')).toBe(true);
  expect(priced.positions.find(p => p.marketAddress?.toLowerCase() === debt)?.suppliedUsd).toBe(6000);
});
it('resolves raw Euler caps and limits market liquidity to cash and borrowing headroom', async () => {
  expect(resolveEulerCap(0)).toBeNull(); expect(resolveEulerCap(1)).toBe(0n);
  expect(resolveEulerCap((100 << 6) | 6)).toBe(1000000n);
  const f = eulerFixture();
  const liquidity = await createEulerReader(f.client, 'ethereum', 321n).liquidity(debt);
  expect(liquidity).toMatchObject({ amount: 2000, symbol: 'USDC' });
});
it.each(['ethereum', 'arbitrum', 'plasma', 'base'] as const)('searches exact Euler pairs, deposits and hook restrictions on %s', async network => {
  const targets = expandTargets([{ id: 'loan', network, supplied: WETH, borrowed: USDC }, { id: 'supply', network, supplied: USDC }], network);
  const f = eulerFixture({ network }); const warnings: string[] = [];
  const result = await readEulerMarkets(f.client, network, 321n, targets, message => warnings.push(message));
  expect(warnings).toEqual([]);
  const loans = result.filter(r => r.targetId === 'loan');
  expect(loans).toHaveLength(1); expect(loans[0]).toMatchObject({ protocol: 'Euler', lltv: .8, market: expect.any(String), route: collateral, liquidity: { amount: 2000, symbol: 'USDC' } });
  expect(loans[0].borrowApr).toBeCloseTo(.031556952);
  expect(loans[0].borrowApy).toBeCloseTo(Math.expm1(EULER_YEAR_SECONDS * Math.log1p(1e-9)), 10);
  expect(loans[0].collateralVault?.address.toLowerCase()).toBe(collateral);
  expect(loans[0].collateralVault?.url.toLowerCase()).toBe(`https://app.euler.finance/vault/${collateral}?network=${network}`);
  expect(loans[0].url.toLowerCase()).toBe(`https://app.euler.finance/vault/${debt}?network=${network}`);
  expect(result.filter(r => r.targetId === 'supply')).toHaveLength(2);
  const paused = eulerFixture({ paused: true, network });
  expect(await readEulerMarkets(paused.client, network, 321n, targets, () => {})).toEqual([]);
});

it('matches Euler compounded APY using its 365.2425-day year without changing APR into APY', async () => {
  // The screenshot's rounded 6.93% APR is approximately 7.18% APY.
  const ray = BigInt(Math.round(.0693 / (365 * 86400) * 1e27));
  expect((eulerBorrowApy(ray)! * 100).toFixed(2)).toBe('7.18');
  expect(eulerBorrowApy(0n)).toBe(0);
  expect(eulerBorrowApy(-1n)).toBeNull();
  expect(eulerBorrowApy(10n ** 40n)).toBeNull();
  const f = eulerFixture();
  const rates = await createEulerReader(f.client, 'ethereum', 321n).interest(debt);
  expect(rates.borrowRate.apr).toBeCloseTo(.031556952, 12);
  expect(rates.supplyRate.apr).toBeCloseTo(.031556952 * (1 / 3) * .9, 12);
  expect(rates.borrowApy).toBeGreaterThan(rates.borrowRate.apr!);
});

it('finds all eligible Euler collateral vaults for an unrestricted supply filter without using ticker names',async()=>{
 const f=eulerFixture();const t={...expandTargets([{id:'discovery',network:'ethereum',supplied:WETH,borrowed:USDC}],'ethereum')[0],discovery:true,anySupply:true,supplies:[]};
 const rows=await readEulerMarkets(f.client,'ethereum',321n,[t],()=>{});
 expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({marketTokens:{supplied:WETH.toLowerCase(),borrowed:USDC.toLowerCase()},route:collateral});
});
it('finds deposits in side accounts that back no loan, and says so when a wallet has too many of them', async () => {
  const f = eulerFixture({ besideLoan: true }), result = await readEuler(f.client, wallet, 321n, 'ethereum', f.prices);
  const beside = result.positions.find(p => p.id === `euler-${eulerSubaccounts(wallet)[1]}-${deposit}`)!;
  expect(beside).toMatchObject({ suppliedUsd: 70, debtUsd: 0, risk: 'no-debt' }); expect(beside.label).toContain('· account 0x111111…'); expect(result.status).toBe('ok'); expect(protocolMonthlyInterest(result).netValueUsd).toBe(5570);
  // A side account without a loan or collateral is never searched, unless Euler has judged a loan there before.
  const searched = (calls: typeof f.calls) => new Set(calls.filter(c => c.name === 'balanceOf').map(c => String(c.args[0]).toLowerCase())).size;
  expect(searched(f.calls)).toBe(2);
  const old = eulerFixture({ mainLoan: true, usedAccounts: 3, besideLoan: true }), after = await readEuler(old.client, wallet, 321n, 'ethereum', old.prices); expect(searched(old.calls)).toBe(4); expect(after.positions.some(p => p.suppliedUsd === 70)).toBe(true);
  const many = eulerFixture({ usedAccounts: 200 }), partial = await readEuler(many.client, wallet, 321n, 'ethereum', many.prices);
  expect(partial).toMatchObject({ status: 'partial', balanceDiscoveryComplete: false }); expect(partial.message).toContain('more Euler accounts'); expect(searched(many.calls)).toBeLessThan(200);
});
