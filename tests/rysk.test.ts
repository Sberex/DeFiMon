import { expect, it, describe } from 'vitest';
import { getAddress } from 'viem';
import { ryskFixture as r } from '../e2e/fixtures/rysk';
import { ryskTotals } from '../src/rysk';
import { example } from '../src/example';
import { portfolioTotals } from '../src/portfolio-totals';
import { networkNetValues } from '../src/network-net-values';
import { compactPortfolio } from '../src/wallet-snapshot-compact';
import { parsePositionAlertInput } from '../src/alert-rules';
import { observe, type RyskStore } from '../server/rysk/alerts';
import { premiumReturn, valueShort } from '../server/rysk/valuation';
import { readRysk } from '../server/rysk/reader';
import type { ChainClient } from '../server/rpc';
import { deployments } from '../server/rysk/deployments';
const p = r.positions[0];
describe('Rysk direct options', () => {
  it('uses capital days, and never treats intrinsic as a fair mark', () => {
    expect(valueShort(false, 1, 1, 3100, 3100, 3200, 90).netUsd).toBe(3010);
    expect(valueShort(true, 1, 2800, 0.99, 2400, 2800 * 0.99)).toMatchObject({
      netUsd: null,
      intrinsicUsd: 372,
      grossUsd: 2772,
    });
    const rate = (netUsd: number, capitalUsd: number, d: number) => ({ capitalUsd, netUsd, seconds: d * 86400 });
    expect(premiumReturn([rate(60, 3000, 14)])?.apr).toBeCloseTo(0.5214, 4);
    expect(premiumReturn([rate(50, 2800, 7)])?.apr).toBeCloseTo(0.93112, 4);
    expect(premiumReturn([rate(50, 2800, 0)])).toBeNull();
    expect(premiumReturn([rate(60, 3000, 14), rate(50, 2800, 7)])?.apr).toBeCloseTo((110 * 365) / 61600);
  });
  it('counts only marked net, once, across overview, snapshots and network totals', () => {
    const marked = { ...r, status: 'ok' as const, positions: [{ ...p, netUsd: 3010, liabilityUsd: 90 }] };
    const portfolio = { ...example, rysk: [marked] };
    const before = portfolioTotals(example, null),
      after = portfolioTotals(portfolio, null);
    expect(after.netPortfolioValue).toBe(before.netPortfolioValue! + 3010);
    expect(after.totalInterest).toEqual(before.totalInterest);
    expect(after.supplied).toBe(before.supplied);
    expect(after.partialApr).toBe(true);
    expect(ryskTotals([marked, marked]).valueUsd).toBe(3010);
    expect(networkNetValues(portfolio)[0].netValueUsd).toBe(networkNetValues(example)[0].netValueUsd + 3010);
    expect(compactPortfolio(portfolio).rysk).toEqual([marked]);
    expect(ryskTotals([r])).toMatchObject({ valueUsd: 0, missing: 1, partial: true });
    expect(ryskTotals([{ ...r, positions: [{ ...p, state: 'settled', netUsd: 0 }] }]).open).toBe(0);
  });
  it('only declares empty after verified deployment and native counter', async () => {
    const d = deployments.ethereum,
      c = d.contracts;
    const client = {
      getChainId: async () => 1,
      getBlock: async () => ({ timestamp: 1n }),
      getStorageAt: async () => c.operatorImpl,
      readContract: async ({ functionName: f, address }: { functionName: string; address: string }) => {
        if (f === 'getAccountVaultCounter') return 0n;
        if (f === 'implementation')
          return address === c.Controller
            ? c.controllerImpl
            : address === c.ControllerLogic
              ? c.logicImpl
              : c.poolImpl;
        return (
          (
            {
              factory: c.OtokenFactory,
              controller: c.Controller,
              marginPool: c.MarginPool,
              mmarket: c.mmarket,
              addressbook: c.book,
            } as Record<string, string>
          )[f] ?? c[f.slice(3) as keyof typeof c]
        );
      },
    } as unknown as ChainClient;
    const read = () => readRysk(client, getAddress(p.owner), BigInt(d.block), 'ethereum');
    expect((await read()).status).toBe('ok');
    client.getChainId = async () => 999;
    expect((await read()).status).toBe('error');
  });
  it('validates option preferences, deduplicates observations, tolerates missing data and reports recovery', () => {
    const a = parsePositionAlertInput({
      network: 'ethereum',
      protocol: 'rysk',
      positionId: p.id,
      rules: { rysk: { enabled: true } },
    });
    expect(parsePositionAlertInput(a)).toEqual(a);
    expect(() => parsePositionAlertInput({ ...a, network: 'base' })).toThrow();
    const s: RyskStore = { watches: {}, notifications: [] };
    const tick = (i: number, position?: typeof p) =>
      observe(s, p.id, '2026-01-01', new Date((p.expiry - 3000 + i) * 1000).toISOString(), position);
    tick(1, p);
    tick(1, p);
    tick(2);
    tick(3);
    tick(4, p);
    tick(5, p);
    expect(s.notifications.filter((n) => n.text.includes('Expiry within'))).toHaveLength(1);
    expect(s.notifications.some((n) => n.text.includes('restored'))).toBe(true);
    expect(s.notifications.every((n) => /^[0-9a-f]{64}$/.test(n.id))).toBe(true);
  });
});

import receipts from './fixtures/rysk-receipts.json' with { type: 'json' };
import { minted, settled } from '../server/rysk/abis';
import { parseEventLogs, type Log } from 'viem';
import { receiptReader } from '../server/rysk/receipts';
it.each(receipts.map((receipt, i) => ({ receipt, i })))(
  'checks recorded Rysk receipt $i against indexed owner and raw amounts',
  async ({ receipt, i }) => {
    const network = receipt.network as 'ethereum' | 'hyperevm';
    const event = receipt.kind === 'open' ? minted : settled;
    const logs = receipt.logs.map((l) => ({
      ...l,
      transactionHash: receipt.transactionHash,
      blockNumber: BigInt(receipt.blockNumber),
      blockHash: receipt.blockHash,
    }));
    const events = parseEventLogs({ abi: [event], logs: logs as unknown as Log[] });
    expect(events).toHaveLength(1);
    const { owner, vault, series } = events[0].args;
    const client = {
      getLogs: async () => events,
      getTransactionReceipt: async () => receipt,
    } as unknown as ChainClient;
    const reader = receiptReader(client, network, owner, BigInt(receipt.blockNumber), 100);
    if (receipt.kind === 'open') {
      const opening = await reader.opening(vault, 100);
      expect(opening?.payment?.args.value).toBe([13084928n, 20292612n, 129360000n][i]);
      expect(opening?.deposit.amount).toBe([4000000000n, 700000000n, 14000000000000000000n][i]);
      expect(opening?.amount).toBe([10000000n, 50000000n, 1400000000n][i]);
    } else {
      const collateral = { ...p.collateral, address: receipt.logs[0].address, decimals: i === 3 ? 8 : 6 };
      const closed = await reader.settlement({ ...p, series, vault: String(vault), owner, collateral });
      expect(closed?.proceeds[0].amount).toBe(i === 3 ? 0.1 : 665);
    }
  },
);
