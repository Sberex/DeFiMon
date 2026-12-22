import { expect, it, describe, vi } from 'vitest';
import * as walletPrices from '../server/wallet-prices';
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
  it('values shorts at their intrinsic outcome and uses capital days', () => {
    // Put: 0.05 WBTC, strike 40,000 USDC, 2,000 USDC locked.
    expect(valueShort(true, 0.05, 2000, 1, 44815, 40000, 1)).toMatchObject({ netUsd: 2000, exercised: false });
    expect(valueShort(true, 0.05, 2000, 1, 40000, 40000, 1)).toMatchObject({ netUsd: 2000, exercised: false });
    expect(valueShort(true, 0.05, 2000, 1, 38000, 40000, 1)).toMatchObject({ netUsd: 1900, liabilityUsd: 100 });
    // Covered call: 1 ETH, strike 3,200 USDC.
    expect(valueShort(false, 1, 1, 3100, 3100, 3200 * 0.999, 0.999)).toMatchObject({ netUsd: 3100, exercised: false });
    expect(valueShort(false, 1, 1, 3500, 3500, 3200, 1)).toMatchObject({ netUsd: 3200, liabilityUsd: 300 });
    // Expired: the final oracle decides exercise, the delivered asset is valued at spot.
    expect(valueShort(true, 1, 2800, 1, 2500, 2800, 1, 2700).netUsd).toBe(2500);
    expect(valueShort(true, 1, 2800, null, 2400, 2800, 1).netUsd).toBeNull();
    expect(valueShort(true, 1, 2800, 1, null, 2800, 1).netUsd).toBeNull();
    // Premium / Collateral × seconds per year / (Expiry − Deal time): 6.28929 / 2000 over 435,985 s.
    expect(premiumReturn([{ netUsd: 6.28929, capitalUsd: 2000, seconds: 1798185600 - 1797749615 }])?.apr).toBeCloseTo(0.22746, 4);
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
  function verifiedClient() {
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
    return client;
  }
  it('keeps the verified WBTC put and its valuation when opening logs stall', async () => {
    const client = verifiedClient();
    const owner = getAddress('0x5ca1ab1e0000000000000000000000000000beef');
    const series = getAddress('0x618688881265705f3a46ad7fed08e7b61d0d1626');
    const collateral = getAddress('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48');
    const underlying = getAddress('0x2260fac5e5542a773aa44fbcfedf7c193bc2c599');
    const logs = vi.fn(() => new Promise<never>(() => {}));
    const slow = {
      ...client,
      getBlock: async () => ({ timestamp: 1797789023n }),
      getLogs: logs,
      readContract: async (call: Parameters<ChainClient['readContract']>[0]) => {
        switch (call.functionName) {
          case 'getAccountVaultCounter':
            return 1n;
          case 'getVaultWithDetails':
            return [
              {
                shorts: [series],
                collateral: [collateral],
                quantities: [5000000n],
                balances: [2000000000n],
                longs: [],
                longAmounts: [],
              },
              2n,
              1797749615n,
            ];
          case 'getOtokenDetails':
            return [collateral, underlying, collateral, 4000000000000n, 1798185600n, true, true];
          case 'getOtoken':
            return series;
          case 'decimals':
            return call.address === collateral ? 6 : 8;
          case 'symbol':
            return call.address === collateral ? 'USDC' : 'WBTC';
          default:
            return client.readContract(call);
        }
      },
    } as unknown as ChainClient;
    vi.useFakeTimers();
    try {
      vi.spyOn(walletPrices, 'walletPrices').mockResolvedValue(
        new Map([
          [collateral.toLowerCase(), 0.99987],
          [underlying.toLowerCase(), 46808.6],
        ]),
      );
      const pending = readRysk(slow, owner, 26673194n, 'ethereum');
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(logs).toHaveBeenCalled();
      expect(result.status).toBe('partial');
      expect(result.positions).toHaveLength(1);
      expect(result.positions[0]).toMatchObject({
        series,
        owner,
        put: true,
        locked: 2000,
        quantity: 0.05,
        strike: 40000,
        grossUsd: 1999.74,
        netUsd: 1999.74,
      });
      expect(result.positions[0].premium).toBeUndefined();
      expect(result.warnings.join(' ')).toContain('Verified positions');
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
  it('only declares empty after verified deployment and native counter', async () => {
    const client = verifiedClient();
    const read = () => readRysk(client, getAddress(p.owner), BigInt(deployments.ethereum.block), 'ethereum');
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
    // The primary provider rejects log and receipt reads (e.g. a capped getLogs range); the backup answers.
    const capped = {
      getLogs: async () => Promise.reject(Error('block range too large')),
      getTransactionReceipt: async () => Promise.reject(Error('unavailable')),
    } as unknown as ChainClient;
    const reader =
      i % 2
        ? receiptReader(capped, network, owner, BigInt(receipt.blockNumber), 100, client)
        : receiptReader(client, network, owner, BigInt(receipt.blockNumber), 100);
    if (receipt.kind === 'open') {
      const opening = await reader.opening(vault, 100);
      expect(opening?.payment?.args.value).toBe([13084928n, 20292612n, 129360000n][i]);
      expect(opening?.deposit.amount).toBe([4000000000n, 700000000n, 14000000000000000000n][i]);
      expect(opening?.amount).toBe([10000000n, 50000000n, 1400000000n][i]);
      // A saved opening transaction is verified from its receipt alone, without any log search.
      const saved = receiptReader(
        { ...client, getLogs: async () => Promise.reject(Error('no search')) } as unknown as ChainClient,
        network,
        owner,
        BigInt(receipt.blockNumber),
        100,
      );
      expect(await saved.openingFromTx(receipt.transactionHash as `0x${string}`, vault)).toEqual(opening);
      expect(await saved.openingFromTx(receipt.transactionHash as `0x${string}`, vault + 1n)).toBeUndefined();
    } else {
      const collateral = { ...p.collateral, address: receipt.logs[0].address, decimals: i === 3 ? 8 : 6 };
      const closed = await reader.settlement({ ...p, series, vault: String(vault), owner, collateral });
      expect(closed?.proceeds[0].amount).toBe(i === 3 ? 0.1 : 665);
    }
  },
);
