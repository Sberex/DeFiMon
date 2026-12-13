import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import { createPeggedCatalogReader, isPeggedSavingsAsset } from '../server/pegged-catalog';
import { configuredTokenRegistry } from '../server/token-registry';
import { peggedCatalogAssets } from '../src/pegged-catalog';
import type { IntrinsicRate } from '../src/types';
const quote = (apr: number | null, kind: IntrinsicRate['source']['kind'] = 'chainlink'): IntrinsicRate => ({ apr, estimated: true, note: 'Verified', source: { chain: 'Ethereum', oracle: '0x1111111111111111111111111111111111111111', kind, windowDays: 30 } });
describe('pegged assets catalog', () => {
  it('lists every Savings ETH asset before every Savings BTC asset, with their configured networks', () => {
    const expected = Object.entries(configuredTokenRegistry).filter(([, t]) => t.peg === 'Savings ETH' || t.peg === 'Savings BTC');
    expect(peggedCatalogAssets).toHaveLength(expected.length);
    const firstBtc = peggedCatalogAssets.findIndex(a => a.peg === 'Savings BTC');
    expect(firstBtc).toBeGreaterThan(0);
    expect(peggedCatalogAssets.slice(firstBtc).every(a => a.peg === 'Savings BTC')).toBe(true);
    const weeth = peggedCatalogAssets.find(a => a.id === 'weETH')!;
    expect(weeth.networks[0]).toBe('ethereum');
    expect(weeth.networks).toHaveLength(Object.keys(configuredTokenRegistry.weETH.addresses).length);
    expect(peggedCatalogAssets.filter(a => a.lido).map(a => a.id)).toEqual(['wstETH']);
  });
  it('uses the configured 30-day source, Lido for wstETH, and reports missing sources without a read', async () => {
    const calls: string[] = []; let lidoCalls = 0;
    const read = createPeggedCatalogReader(async (group, context) => { calls.push(`${group}:${context.network}`); return quote(.03); }, async () => { lidoCalls++; return quote(.027, 'lido'); });
    expect((await read('weETH')).quote?.apr).toBe(.03);
    expect(calls).toEqual(['weETH:base']);
    expect((await read('yoBTC')).quote?.apr).toBe(.03);
    expect((await read('wstETH')).quote?.source.kind).toBe('lido');
    expect(lidoCalls).toBe(1);
    const missing = await read('tETH');
    expect(missing.quote).toBeNull(); expect(missing.reason).toMatch(/No verified intrinsic-rate source/);
    expect(calls).toHaveLength(2);
    await expect(read('sUSDai')).rejects.toThrow();
    expect(isPeggedSavingsAsset('USDC')).toBe(false);
  });
});
let server: Server, base: string, fail = false;
beforeAll(async () => {
  server = createApp(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, async group => { if (fail) throw Error('private-provider-url'); return { group, checkedAt: new Date().toISOString(), quote: quote(.04) }; }).listen(0, '127.0.0.1');
  await new Promise<void>(r => server.once('listening', r)); const a = server.address(); if (!a || typeof a === 'string') throw Error(); base = `http://127.0.0.1:${a.port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
describe('pegged assets API', () => {
  it('reads Savings ETH and Savings BTC rates without a wallet and rejects other assets', async () => {
    for (const group of ['weETH', 'yoBTC']) { const r = await fetch(`${base}/api/pegged-assets/${group}`); expect(r.status).toBe(200); expect((await r.json()).quote.apr).toBe(.04); }
    expect((await fetch(`${base}/api/pegged-assets/sUSDai`)).status).toBe(404);
    expect((await fetch(`${base}/api/pegged-assets/USDC`)).status).toBe(404);
  });
  it('isolates failures without leaking provider errors', async () => { fail = true; const r = await fetch(`${base}/api/pegged-assets/weETH`); expect(r.status).toBe(503); expect(JSON.stringify(await r.json())).not.toContain('private-provider-url'); fail = false; });
});
