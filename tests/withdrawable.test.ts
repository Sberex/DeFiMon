import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import { createWithdrawableReader } from '../server/withdrawable';
import { utilizationQuote } from '../server/market-liquidity';
import { utilizationBand } from '../src/market-discovery';
import { parseWithdrawableRequest, summarizeWithdrawable, withdrawableTokens, type WithdrawableResult } from '../src/withdrawable';
import type { ChainClient } from '../server/rpc';
import type { Position } from '../src/types';

const wallet = '0x1111111111111111111111111111111111111111';
const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const position = (borrowed = 0): Position => ({ id: 'aave-main', label: 'Aave', suppliedUsd: 3000, debtUsd: borrowed, healthFactor: null, risk: borrowed ? 'lower' : 'no-debt', notes: [], assets: [
  { symbol: 'USDC', address: usdc, supplied: 1000, borrowed: 0, priceUsd: 1, collateral: true, liquidationThreshold: .78, liquidationPriceUsd: null },
  { symbol: 'WETH', address: weth, supplied: 1, borrowed: 0, priceUsd: 2000, collateral: true, liquidationThreshold: .83, liquidationPriceUsd: null },
  { symbol: 'DAI', address: '0x6b175474e89094c44da98b954eedeac495271d0f', supplied: 0, borrowed, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null },
] });
const result = (assets: WithdrawableResult['assets']): WithdrawableResult => ({ network: 'ethereum', protocol: 'aave-v3', positionId: 'aave-main', checkedAt: '2026-12-14T12:00:00Z', blockNumber: '1', assets });

describe('withdrawable now', () => {
  it('caps each supplied asset by market liquidity and never turns unknown into zero', () => {
    expect(withdrawableTokens(position())).toEqual([usdc, weth]);
    const full = summarizeWithdrawable(position(), result([{ token: usdc, status: 'liquidity', amount: 5e6, note: '' }, { token: weth, status: 'liquidity', amount: .25, note: '' }]));
    expect(full.rows.map(r => r.withdrawable)).toEqual([1000, .25]);
    expect(full).toMatchObject({ withdrawableUsd: 1500, suppliedUsd: 3000, partial: false, limited: true, healthFactorLimit: false });
    const partial = summarizeWithdrawable(position(), result([{ token: usdc, status: 'not-lent', amount: null, note: '' }, { token: weth, status: 'unavailable', amount: null, note: '' }]));
    expect(partial).toMatchObject({ withdrawableUsd: 1000, partial: true, limited: false });
    expect(partial.rows[1].withdrawable).toBeNull();
    expect(summarizeWithdrawable(position(), result([])).withdrawableUsd).toBeNull();
    expect(summarizeWithdrawable(position(500), result([{ token: usdc, status: 'wallet', amount: 1000, note: '' }])).healthFactorLimit).toBe(true);
  });
  it('validates requests strictly', () => {
    const ok = { address: wallet, network: 'ethereum', protocol: 'aave-v3', positionId: 'aave-main', tokens: [usdc.toUpperCase().replace('0X', '0x')] };
    expect(parseWithdrawableRequest(ok).tokens).toEqual([usdc]);
    for (const bad of [{ ...ok, tokens: [] }, { ...ok, tokens: [usdc, usdc] }, { ...ok, network: 'mars' }, { ...ok, address: '0x0000000000000000000000000000000000000000' }, { ...ok, extra: 1 }, { ...ok, positionId: 'a b' }, { ...ok, tokens: Array(21).fill(usdc) }])
      expect(() => parseWithdrawableRequest(bad)).toThrow();
  });
  it('reads Aave reserve cash as the lower of aToken cash and virtual balance', async () => {
    const reads: string[] = [];
    const client = { getChainId: async () => 1, getBlockNumber: async () => 100n, readContract: async ({ functionName, args }: { functionName: string; args?: unknown[] }) => {
      reads.push(functionName);
      switch (functionName) {
        case 'getPoolDataProvider': return '0x2222222222222222222222222222222222222222';
        case 'getPool': return '0x3333333333333333333333333333333333333333';
        case 'getReserveTokensAddresses': return ['0x4444444444444444444444444444444444444444', wallet, wallet];
        case 'getConfiguration': return { data: String(args?.[0]).toLowerCase() === weth ? 1n << 60n : 0n };
        case 'balanceOf': return 900_000000n;
        case 'getVirtualUnderlyingBalance': return 400_000000n;
        case 'decimals': return 6; case 'symbol': return 'USDC';
        default: throw Error(functionName);
      }
    } } as unknown as ChainClient;
    const read = createWithdrawableReader(() => client, () => Date.parse('2026-12-14T12:00:00Z'));
    const out = await read({ address: wallet, network: 'ethereum', protocol: 'aave-v3', positionId: 'aave-main', tokens: [usdc, weth] });
    expect(out.blockNumber).toBe('100');
    expect(out.assets[0]).toMatchObject({ token: usdc, status: 'liquidity', amount: 400 });
    expect(out.assets[1]).toMatchObject({ token: weth, status: 'liquidity', amount: 0 });
    const unsupported = await read({ address: wallet, network: 'ethereum', protocol: 'pendle', positionId: 'x', tokens: [usdc] });
    expect(unsupported.assets[0].status).toBe('unavailable');
  });
});

describe('market utilization', () => {
  it('computes borrowed ÷ supplied and keeps unreadable totals unavailable', () => {
    expect(utilizationQuote(90n, 100n, 'n')?.percent).toBeCloseTo(90);
    expect(utilizationQuote(0n, 0n, 'n')?.percent).toBe(0);
    expect(utilizationQuote(5n, 0n, 'n')).toBeNull();
    expect(utilizationQuote(null, 100n, 'n')).toBeNull();
    expect(utilizationBand(99.6).tone).toBe('negative');
    expect(utilizationBand(92).tone).toBe('warning');
    expect(utilizationBand(70)).toEqual({ label: '', tone: 'normal' });
  });
});

describe('withdrawable API', () => {
  const load = vi.fn(async () => result([{ token: usdc, status: 'liquidity', amount: 1, note: '' }]));
  let server: Server, base: string;
  beforeAll(async () => {
    server = createApp(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, load).listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw Error(); base = `http://127.0.0.1:${address.port}`;
  });
  afterAll(() => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())));
  const post = (body: unknown) => fetch(`${base}/api/withdrawable`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  it('rejects invalid input and caches repeated checks briefly', async () => {
    expect((await post({ address: 'bad' })).status).toBe(400);
    const body = { address: wallet, network: 'ethereum', protocol: 'aave-v3', positionId: 'aave-main', tokens: [usdc] };
    const first = await post(body); expect(first.status).toBe(200); expect(first.headers.get('cache-control')).toBe('no-store');
    expect((await first.json()).assets[0].amount).toBe(1);
    await post(body); expect(load).toHaveBeenCalledTimes(1);
  });
});
