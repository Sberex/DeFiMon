import { expect, it } from 'vitest';
import { loans } from '../server/market-archive/loans.js';
import type { Loan } from '../server/market-archive/types.js';
it('uses a pinned block, preserves exact balances and keeps a failed rate null', async () => {
  const client = {
    multicall: async ({ blockNumber, contracts }: { blockNumber: bigint; contracts: { functionName: string }[] }) => {
      expect(blockNumber).toBe(34n);
      const data: Record<string, unknown> = {
        collateralToken: '0xABC',
        debtToken: '0xDEF',
        globalState: [10000000000000000001n, 12n],
        decimals: 18,
      };
      return contracts.map((c) =>
        c.functionName in data ? { status: 'success', result: data[c.functionName] } : { status: 'failure' },
      );
    },
  };
  expect(await loans('ethereum', 'cooler', client as never, { number: 34n, timestamp: 65n }, [])).toMatchObject([
    { lent: '0xdef', borrowed: '10000000000000000001', borrowRate: null, debt: [12, 65] },
  ]);
});
it('gives Fluid prices a scale, knows the decimals of the own coin and leaves the price of a basket without one', async () => {
  const native = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',
    usdc = '0xa0b8',
    eth = 10n ** 18n;
  const vault = (name: string, isSmartCol: boolean) => ({
    vault: name,
    isSmartCol,
    isSmartDebt: false,
    configs: { oraclePriceLiquidate: (1530n * 10n ** 27n * 10n ** 6n) / eth, liquidationThreshold: 9000 },
    constantVariables: { supplyToken: { token0: native }, borrowToken: { token0: usdc } },
    totalSupplyAndBorrow: { totalSupplyVault: 5n, totalBorrowVault: 4n },
    exchangePricesAndRates: { supplyRateVault: 100, borrowRateVault: 200, vaultSupplyExchangePrice: 11n, vaultBorrowExchangePrice: 12n },
  });
  const vaults = { '0x1': vault('0x1', false), '0x2': vault('0x2', true) };
  const client = {
    readContract: async () => Object.keys(vaults),
    multicall: async ({ contracts }: { contracts: { functionName: string; address: string; args: ['0x1' | '0x2'] }[] }) =>
      contracts.map((c) => {
        if (c.functionName !== 'decimals') return { status: 'success', result: vaults[c.args[0]] };
        expect(c.address).toBe(usdc);
        return { status: 'success', result: 6 };
      }),
  };
  const [plain, basket] = (await loans('ethereum', 'fluid', client as never, { number: 34n, timestamp: 65n }, [])) as Loan[];
  expect(plain).toMatchObject({ collateralDecimals: 18, lentDecimals: 6, priceScale: 15, debt: [12, 65], deposit: [11, 65] });
  expect(Number(plain.price) / 10 ** plain.priceScale!).toBeCloseTo(1530);
  expect(basket).toMatchObject({ flags: ['basket'], priceScale: null });
});
