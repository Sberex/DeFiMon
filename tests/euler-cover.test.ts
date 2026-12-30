import { expect, it, describe, vi } from 'vitest';
import type { Address } from 'viem';
import { createEulerCover, eulerBorrowers } from '../server/euler-cover';
import { createEulerReader } from '../server/euler';
import { readEuler } from '../server/adapters/euler';
import { eulerDeployments } from '../server/deployments/euler';
import type { ChainClient } from '../server/rpc';
import { eulerFixture, wallet, debt, deposit } from './fixtures/euler';
const at = (n: number) => `0x${String(n).repeat(40)}` as Address, E18 = 10n ** 18n;
const LENT = at(1), PLEDGE = at(2), USD = at(3), COIN = at(4), ann = at(5), bob = at(6);
interface Vault { asset: Address; cash: bigint; borrowed: bigint; debts?: Record<string, bigint>; shares?: Record<string, bigint>; pledges?: Address[]; health?: [bigint, bigint] }
/** Two loans of 600 and 400 dollars against 1,000 and 500 coins, which Euler still counts as worth a dollar. */
const made = (): Record<string, Vault> => ({
  [LENT]: { asset: USD, cash: 0n, borrowed: 1000n * E18, debts: { [ann]: 600n * E18, [bob]: 400n * E18 }, pledges: [PLEDGE], health: [11n, 10n] },
  [PLEDGE]: { asset: COIN, cash: 1500n * E18, borrowed: 0n, shares: { [ann]: 1000n * E18, [bob]: 500n * E18 } },
});
function test(vaults: Record<string, Vault>, options: { price?: number; priced?: Address[]; accounts?: Address[]; borrowersOf?: () => Promise<Address[]>; sells?: Record<string, number> } = {}) {
  const readContract = async ({ address, functionName, args = [] }: any): Promise<any> => {
    const v = vaults[address], who = String(args[0]);
    switch (functionName) {
      case 'isProxy': return true; case 'EVC': return eulerDeployments.avalanche!.evc;
      case 'asset': return v!.asset; case 'cash': return v!.cash; case 'totalBorrows': return v!.borrowed;
      case 'name': case 'symbol': return address === USD ? 'USD' : 'COIN'; case 'decimals': return 18;
      case 'debtOf': return v!.debts?.[who] ?? 0n; case 'balanceOf': return v!.shares?.[who] ?? 0n; case 'convertToAssets': return args[0];
      case 'getCollaterals': return [PLEDGE, ...Object.keys(vaults).filter(x => x !== PLEDGE && x !== LENT)]; case 'LTVLiquidation': return vaults[address]!.pledges?.includes(args[0]) ? 9000 : 0;
      case 'accountLiquidity': return vaults[address]!.health; case 'maxLiquidationDiscount': return 1500; case 'interestRate': return 0n; case 'interestFee': return 0;
    }
    throw new Error(`Unexpected ${functionName}`);
  };
  const multicall = async ({ contracts }: any) => Promise.all(contracts.map(async (c: any) => { try { return { status: 'success', result: await readContract(c) }; } catch { return { status: 'failure' }; } }));
  const client = { readContract, multicall } as unknown as ChainClient, sell = vi.fn(async (_c: unknown, _n: unknown, _h: unknown, token: string, coins: number) => coins * (options.sells?.[token.toLowerCase()] ?? options.price ?? 1)), borrowersOf = vi.fn(options.borrowersOf ?? (async () => options.accounts ?? [ann, bob]));
  return { cover: createEulerCover(client, 'avalanche', 1n, createEulerReader(client, 'avalanche', 1n), { borrowersOf, prices: async (_c, _n, _b, coins) => new Map(coins.filter(c => (options.priced ?? [USD]).includes(c.address)).map(c => [c.address.toLowerCase(), 1])), sell: sell as never }), borrowersOf, sell };
}
describe('what borrowers of a fully lent Euler vault can pay back', () => {
  it('says nothing where the money can be taken out', async () => {
    const vaults = made(); vaults[LENT]!.cash = 500n * E18; const t = test(vaults, { price: 0 });
    expect(await t.cover(LENT, 100n * E18)).toBeUndefined(); expect(t.borrowersOf).not.toHaveBeenCalled();
    // Without a price Euler lets nobody borrow, but what lies there free is still the owner's.
    expect(await t.cover(LENT, 100n * E18, true)).toBe(1);
  });
  it('counts a sale of the collateral and never Euler’s own price of it', async () => {
    expect(await test(made(), { price: 1 }).cover(LENT, 100n * E18)).toBe(1);
    expect(await test(made(), { price: 0 }).cover(LENT, 100n * E18)).toBe(0);
    // 1,000 coins at 0.5 pay 500 of 600, and 500 coins pay 250 of 400.
    expect(await test(made(), { price: 0.5 }).cover(LENT, 100n * E18)).toBeCloseTo(0.75);
  });
  it('takes the discount of a loan that is under its limit off the sale', async () => {
    const vaults = made(); vaults[LENT]!.health = [9n, 10n];
    expect(await test(vaults, { price: 0.5 }).cover(LENT, 100n * E18)).toBeCloseTo(0.75 * 0.9);
  });
  it('tests a pledge that is itself lent out in a failed vault', async () => {
    const vaults = made(), bad = at(7); vaults[PLEDGE] = { ...vaults[PLEDGE]!, cash: 0n, borrowed: 1500n * E18, debts: { [ann]: 1500n * E18 }, pledges: [bad], health: [11n, 10n] };
    vaults[bad] = { asset: at(8), cash: 0n, borrowed: 0n, shares: { [ann]: 5000n * E18 } };
    expect(await test(vaults, { sells: { [at(8)]: 0 }, priced: [USD, COIN] }).cover(LENT, 100n * E18)).toBe(0);
    expect(await test(vaults, { priced: [USD, COIN] }).cover(LENT, 100n * E18)).toBe(1);
    // The pledged vault can't be judged without a price, and the answer hangs on it.
    expect(await test(vaults).cover(LENT, 100n * E18)).toBeNull();
  });
  it('does not guess when loans are missing from the list or nobody can list them', async () => {
    for (const options of [{ accounts: [ann] }, { accounts: [] }, { borrowersOf: async () => { throw new Error('down'); } }]) {
      const t = test(made(), { ...options, price: 0 }); expect(await t.cover(LENT, 100n * E18)).toBeUndefined(); expect(await t.cover(LENT, 100n * E18, true)).toBeNull(); expect(t.sell).not.toHaveBeenCalled();
    }
  });
});
it('the index is asked about the vault only, and a strange answer is no answer', async () => {
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ data: { trackingVaultBalances: [{ account: ann }, { account: ann }, { account: bob }] } }));
  expect(await eulerBorrowers(fetcher as never)('ethereum', LENT)).toEqual([ann, bob]); expect(fetcher.mock.calls[0]![0]).toContain('euler-simple-mainnet/'); expect(String(fetcher.mock.calls[0]![1].body)).toContain(LENT);
  for (const body of [{ errors: [] }, { data: { trackingVaultBalances: [{ account: '0x12' }] } }]) await expect(eulerBorrowers((async () => Response.json(body)) as never)('base', LENT)).rejects.toThrow('Euler’s index');
});
it('a claim that borrowers can’t pay back leaves the deposit and the collateral, on the wallet’s side only', async () => {
  const f = eulerFixture(), result = await readEuler(f.client, wallet, 321n, 'ethereum', f.prices, async () => .1);
  const loan = result.positions.find(p => p.marketAddress?.toLowerCase() === debt)!, lent = result.positions.find(p => p.marketAddress?.toLowerCase() === deposit)!;
  expect(lent).toMatchObject({ suppliedUsd: 50, covered: { part: .1, claim: 500 } }); expect(lent.assets[0]).toMatchObject({ supplied: 50, uncovered: 450 });
  expect(loan).toMatchObject({ suppliedUsd: 600, debtUsd: 1000, healthFactor: 4.8, covered: { part: .1, claim: 2 } }); expect(loan.assets.find(a => a.symbol === 'WETH')).toMatchObject({ supplied: .2, collateralSupplied: 2 });
  // Euler still counts all of it, so its liquidation price stays: 3,000 dollars at a health factor of 4.8.
  expect(loan.assets.find(a => a.symbol === 'WETH')!.liquidationPriceUsd).toBeCloseTo(625); expect(loan.notes.join()).toContain('The health factor is Euler’s own.');
  const unknown = await readEuler(f.client, wallet, 321n, 'ethereum', f.prices, async () => null); expect(unknown.positions.every(p => p.suppliedUsd === null)).toBe(true); expect(unknown.status).toBe('ok');
});
