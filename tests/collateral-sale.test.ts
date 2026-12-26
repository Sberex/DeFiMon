import { expect, it, vi } from 'vitest';
import { collateralSeller, sellCollateral } from '../server/collateral-sale';
import type { ExitReading } from '../src/exits';
import type { ChainClient } from '../server/rpc';
import type { ExitQuery } from '../server/exits';
const coin = '0x1111111111111111111111111111111111111111', usdc = '0x2222222222222222222222222222222222222222', other = '0x3333333333333333333333333333333333333333', core = '0x4444444444444444444444444444444444444444' as const, loan = { token: usdc, usd: 1 };
const reading = (sale: ExitReading['sale'], redemption: ExitReading['redemption'] = { state: 'unknown', amount: null }): ExitReading => ({ network: 'ethereum', token: coin, checkedAt: '', redemption, sale });
const nobody = {} as ChainClient;
it('asks the exchanges for the whole amount, first in the coin that is owed', async () => {
  const run = vi.fn(async (_q: ExitQuery[]) => [reading({ state: 'quoted', usd: 40 })]);
  expect(await sellCollateral(run, nobody, 'ethereum', core, coin, 1_000, loan)).toEqual({ exchange: 40, issuer: null, unsure: false }); expect(run).toHaveBeenCalledWith([{ network: 'ethereum', token: coin, amount: 1_000, inVault: false, holders: [core], into: usdc }]);
  expect(await sellCollateral(async () => [reading({ state: 'none', usd: null })], nobody, 'ethereum', core, coin, 1_000, loan)).toEqual({ exchange: 0, issuer: null, unsure: false });
  expect(await sellCollateral(async () => [reading({ state: 'unknown', usd: null })], nobody, 'ethereum', core, coin, 1_000, loan)).toEqual({ exchange: null, issuer: null, unsure: true });
});
it('counts a redemption with what the coin it pays in brings', async () => {
  const client = (asset: string) => ({ readContract: async ({ functionName, args }: any) => functionName === 'asset' ? asset : functionName === 'decimals' ? 0 : args[0] * 2n }) as unknown as ChainClient, part = { state: 'part' as const, amount: 100 };
  // The vault pays 100 of 1,000 shares today, two coins for each.
  expect(await sellCollateral(async () => [reading({ state: 'none', usd: null }, part)], client(usdc), 'ethereum', core, coin, 1_000, loan)).toMatchObject({ exchange: 0, issuer: 200 });
  const run = async ([q]: ExitQuery[]) => [q!.token === other ? reading({ state: 'quoted', usd: 5 }) : reading({ state: 'none', usd: null }, part)];
  expect(await sellCollateral(run, client(other), 'ethereum', core, coin, 1_000, loan)).toMatchObject({ exchange: 0, issuer: 5 });
});
it('keeps an answer, and the last one of the day while the exchanges do not answer', async () => {
  let now = 0; const run = vi.fn(async () => [reading({ state: 'quoted', usd: 50 })]), sell = collateralSeller(run, () => now), ask = (coins = 1_000) => sell(nobody, 'ethereum', core, coin, coins, loan);
  expect(await ask()).toBe(50); expect(await ask(1_010)).toBeCloseTo(50.5, 9); expect(run).toHaveBeenCalledTimes(1);
  now = 31 * 60_000; run.mockResolvedValue([reading({ state: 'unknown', usd: null })]); expect(await ask()).toBe(50); expect(run).toHaveBeenCalledTimes(2);
  now += 25 * 60 * 60_000; expect(await ask()).toBeNull(); expect(await ask(0)).toBe(0);
});
