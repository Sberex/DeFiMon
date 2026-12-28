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
import { useSavedRyskOpenings } from '../server/rysk/saved-openings';
import { deployments } from '../server/rysk/deployments';
const p = r.positions[0];
describe('Rysk direct options', () => {
  it('values shorts at their intrinsic outcome and uses capital days', () => {
    // Put: 0.1 WBTC, strike 40,000 USDC, 4,000 USDC locked.
    expect(valueShort(true, 0.1, 4000, 1, 45000, 40000, 1)).toMatchObject({ netUsd: 4000, exercised: false });
    expect(valueShort(true, 0.1, 4000, 1, 40000, 40000, 1)).toMatchObject({ netUsd: 4000, exercised: false });
    expect(valueShort(true, 0.1, 4000, 1, 38000, 40000, 1)).toMatchObject({ netUsd: 3800, liabilityUsd: 200 });
    // Covered call: 1 ETH, strike 3,200 USDC.
    expect(valueShort(false, 1, 1, 3100, 3100, 3200 * 0.999, 0.999)).toMatchObject({ netUsd: 3100, exercised: false });
    expect(valueShort(false, 1, 1, 3500, 3500, 3200, 1)).toMatchObject({ netUsd: 3200, liabilityUsd: 300 });
    // Expired: the final oracle decides exercise, the delivered asset is valued at spot.
    expect(valueShort(true, 1, 2800, 1, 2500, 2800, 1, 2700).netUsd).toBe(2500);
    expect(valueShort(true, 1, 2800, null, 2400, 2800, 1).netUsd).toBeNull();
    expect(valueShort(true, 1, 2800, 1, null, 2800, 1).netUsd).toBeNull();
    // Premium / Collateral × seconds per year / (Expiry − Deal time): 10 / 4000 over 400,000 s.
    expect(premiumReturn([{ netUsd: 10, capitalUsd: 4000, seconds: 400_000 }])?.apr).toBeCloseTo(0.1971, 4);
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
                quantities: [10000000n],
                balances: [4000000000n],
                longs: [],
                longAmounts: [],
              },
              2n,
              1797740000n,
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
        locked: 4000,
        quantity: 0.1,
        strike: 40000,
        grossUsd: 3999.48,
        netUsd: 3999.48,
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

const [putOpened, , , , callClosed] = receipts;
const eventOf = (receipt: (typeof receipts)[number], event: typeof minted | typeof settled) =>
  parseEventLogs({
    abi: [event],
    logs: receipt.logs.map((l) => ({
      ...l,
      transactionHash: receipt.transactionHash,
      blockNumber: BigInt(receipt.blockNumber),
      blockHash: receipt.blockHash,
    })) as unknown as Log[],
  })[0] as unknown as { args: { owner: `0x${string}`; vault: bigint; series: `0x${string}` } };

it('finds a settlement at any time after expiry from the block that emptied the vault', async () => {
  const event = eventOf(callClosed, settled);
  const { owner, vault, series } = event.args;
  const cleared = BigInt(callClosed.blockNumber),
    head = cleared + 200_000n;
  // One block a second; the option was settled 40 hours after expiry, far from the usual hour.
  const expiry = 1798185600,
    at = (block: bigint) => BigInt(expiry + 40 * 3600) + (block - cleared);
  const row = (full: boolean) => ({ shorts: full ? [series] : [], collateral: full ? [series] : [] });
  const searched: bigint[] = [];
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ timestamp: at(blockNumber) }),
    readContract: async ({ blockNumber }: { blockNumber: bigint }) => [row(blockNumber < cleared), 2n, 1n],
    getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
      searched.push(toBlock - fromBlock);
      if (toBlock - fromBlock > 100n) throw Error('block range too large');
      return fromBlock <= cleared && cleared <= toBlock ? [event] : [];
    },
    getTransactionReceipt: async () => callClosed,
  } as unknown as ChainClient;
  const position = { ...p, expiry, series, owner, vault: String(vault), collateral: { ...p.collateral, address: callClosed.logs[0].address, decimals: 6 } };
  const reader = receiptReader(client, 'hyperevm', owner, head, Number(at(head)));
  const found = await reader.settlement(position);
  expect(found).toMatchObject({ settlementTx: callClosed.transactionHash, proceeds: [{ amount: 665 }] });
  expect(searched).toEqual([99n, 0n]);
  // A saved settlement transaction needs one receipt and is checked just as strictly.
  const hash = callClosed.transactionHash as `0x${string}`;
  expect(await reader.settlementFromTx(hash, position)).toEqual(found);
  expect(await reader.settlementFromTx(hash, { ...position, vault: String(vault + 1n) })).toBeUndefined();
});

it.each([true, false])('an emptied vault is settled even when the receipt search stalls (after expiry: %s)', async (expired) => {
  const { owner, vault, series } = eventOf(putOpened, minted).args;
  const d = deployments.ethereum,
    c = d.contracts,
    expiry = 1798185600;
  const usdc = getAddress('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'),
    wbtc = getAddress('0x2260fac5e5542a773aa44fbcfedf7c193bc2c599');
  const values: Record<string, unknown> = {
    factory: c.OtokenFactory,
    controller: c.Controller,
    marginPool: c.MarginPool,
    mmarket: c.mmarket,
    addressbook: c.book,
    getAccountVaultCounter: vault,
    getVaultWithDetails: [{ shorts: [], collateral: [], quantities: [], balances: [], longs: [], longAmounts: [] }, 2n, 1797740000n],
    getOtokenDetails: [usdc, wbtc, usdc, 4000000000000n, BigInt(expiry), true, true],
    getOtoken: series,
    getExpiryPrice: [4982204518193n, true],
  };
  const client = {
    getChainId: async () => 1,
    getBlock: async () => ({ timestamp: BigInt(expiry + (expired ? 270_000 : -3600)) }),
    getStorageAt: async () => c.operatorImpl,
    getTransactionReceipt: async () => ({
      ...putOpened,
      logs: putOpened.logs.map((l) => ({ ...l, transactionHash: putOpened.transactionHash, blockNumber: 26672566n })),
    }),
    getLogs: () => new Promise<never>(() => {}),
    readContract: async ({ functionName: f, address }: { functionName: string; address: string }) => {
      if (f === 'implementation')
        return address === c.Controller ? c.controllerImpl : address === c.ControllerLogic ? c.logicImpl : c.poolImpl;
      if (f === 'decimals') return address === usdc ? 6 : 8;
      if (f === 'symbol') return address === usdc ? 'USDC' : 'WBTC';
      return values[f] ?? c[f.slice(3) as keyof typeof c];
    },
  } as unknown as ChainClient;
  const id = ['ethereum', owner.toLowerCase(), vault, series.toLowerCase()].join(':');
  useSavedRyskOpenings({
    ryskOpenings: async () => [{ positionId: id, tx: putOpened.transactionHash, block: '26672566', opened: 1797740000 }],
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const pending = readRysk(client, owner, 26729021n, 'ethereum', [vault]);
    // Let every answer that does come arrive before the deadline passes.
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(result.positions).toHaveLength(1);
    expect(result.positions[0]).toMatchObject(expired ? { state: 'settled', netUsd: 0, grossUsd: 0 } : { state: 'unknown', netUsd: null });
    expect(result.positions[0].settlementTx).toBeUndefined();
    expect(ryskTotals([result])).toMatchObject(expired ? { open: 0, missing: 0 } : { open: 1, missing: 1 });
    // The alert waits for the payout instead of saying that the option still awaits settlement.
    const store: RyskStore = { watches: {}, notifications: [] };
    observe(store, id, '2026-01-01', new Date((expiry + 270_000) * 1000).toISOString(), result.positions[0]);
    expect(store.notifications).toEqual([]);
    expect(store.watches[id].settled).toBeUndefined();
  } finally {
    vi.useRealTimers();
    useSavedRyskOpenings(null);
  }
});
