import { expect, it } from 'vitest';
import { loans } from '../server/market-archive/loans.js';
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
