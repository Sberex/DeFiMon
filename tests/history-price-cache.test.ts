import { describe, it, expect, vi } from 'vitest';
import { drivePriceStore, openPriceCache, steps, type Period } from '../server/tx-history/price-cache';
import { loadPrices } from '../server/tx-history/prices';

const day = 86400, start = Date.UTC(2025, 4, 1) / 1000, end = start + 40 * day;
const token = '0x1111111111111111111111111111111111111111';
const other = '0x2222222222222222222222222222222222222222';

function fixture() {
  const files = new Map<string, string>();
  const drive = {
    find: async (name: string) => files.has(name) ? { id: name, version: '1' } : null,
    download: async (id: string) => files.get(id)!,
    upload: async (name: string, text: string) => { expect(files.has(name)).toBe(false); files.set(name,text); return {id:name}; },
    update: async (id: string, text: string) => { files.set(id,text); },
  };
  const calls: { keys: string[]; from: number; last: number; period: Period }[] = [];
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input)), keys = url.pathname.split('/').pop()!.split(',');
    const period = url.searchParams.get('period') as Period, step = steps[period];
    const from = Number(url.searchParams.get('start')), span = Number(url.searchParams.get('span'));
    expect(span * keys.length).toBeLessThanOrEqual(500);
    calls.push({keys, from, last:from+(span-1)*step, period});
    const prices = Array.from({length:span}, (_,i) => ({timestamp:from+i*step+3, price:100+(from+i*step-start)/day}));
    return Response.json({coins:Object.fromEntries(keys.map(k => [k,{prices}]))});
  };
  const run = (from=start, to=end, tokens=[token], read=fetcher) =>
    loadPrices(tokens.map(t=>['ethereum',t]),from,to,{
      priceStore:drivePriceStore(drive), fetcher:read, log:()=>{},
      wrappedNative:()=>'', readsFor:()=>{ throw new Error(); }, blockAt:async()=>0,
    });
  return {files, calls, run, drive, fetcher};
}

describe('persistent historical charts', () => {
  it('reuses prices across wallets, only requesting new dates, earlier months and new tokens', async () => {
    const {files,calls,run} = fixture();
    const cold = await run();
    expect(files.size).toBeGreaterThan(1);
    expect(calls.length).toBeGreaterThan(3);
    calls.length=0;
    const warm = await run();
    expect(calls).toEqual([]);
    expect(warm.price('ethereum',token,start+day)).toBeCloseTo(101,3);
    expect(warm.price('ethereum',token,start+day)).toEqual(cold.price('ethereum',token,start+day));
    await run(start,end+day);
    expect(calls.length).toBe(3);
    expect(calls.every(c=>c.from>end)).toBe(true);
    calls.length=0;
    await run(start-day*30,end);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(c=>c.last<start-day)).toBe(true);
    calls.length=0;
    await run(start,end,[other,token]);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(c=>c.keys.join() === 'ethereum:'+other)).toBe(true);
    calls.length=0;
    await run();
    expect(calls).toEqual([]);
  });
  it('keeps the recent day live, expires absent quotes and never treats them as zero', async () => {
    const {drive} = fixture(), now = Math.floor(Date.now()/1000);
    const open = () => openPriceCache(drivePriceStore(drive),now-10*day,now,()=>{});
    const cache = await open();
    cache.put('1h',token,now-2*day,null);
    cache.put('1h',token,now,[now,42]);
    await cache.flush();
    const warm = await open();
    expect(warm.get('1h',token,now)).toBeUndefined();
    expect(warm.get('1h',token,now-2*day)?.[1]).toBeNull();
    const clock = vi.spyOn(Date,'now').mockReturnValue((now+8*day)*1000);
    try { expect((await open()).get('1h',token,now-2*day)).toBeUndefined(); }
    finally { clock.mockRestore(); }
  });
  it('does not persist HTTP failures and leaves unreadable Drive files alone', async () => {
    const {run,files,calls}=fixture();
    vi.useFakeTimers();
    try {
      const failed = run(start,start+day,[token],async()=>new Response(null,{status:503}));
      await vi.runAllTimersAsync();
      await failed;
    } finally { vi.useRealTimers(); }
    expect(files.size).toBe(0);
    const name='defillama-usd-v1-2025-05.json';
    files.set(name,'broken');
    const book=await run(start,start+day);
    expect(calls.length).toBeGreaterThan(0);
    expect(book.price('ethereum',token,start)).toBeCloseTo(100,3);
    expect(files.get(name)).toBe('broken');
  });
  it('asks again, after a longer pause, when the provider refused a request four times', async () => {
    const { run, fetcher } = fixture(); let refused = 0;
    const busy: typeof fetch = async (input, init) => String(input).includes('period=1d') && refused++ < 4 ? new Response(null, { status: 429 }) : fetcher(input, init);
    vi.useFakeTimers();
    try {
      const book = run(start, end, [token], busy); await vi.runAllTimersAsync();
      expect((await book).price('ethereum', token, start + 20 * day)).toBeCloseTo(120, 3);
      expect((await book).gaps.filter(g => g.filledWith.includes('did not answer'))).toEqual([]);
    } finally { vi.useRealTimers(); }
    expect(refused).toBeGreaterThan(4);
  });
  it('says for which days nobody answered', async () => {
    const { run } = fixture();
    vi.useFakeTimers();
    try {
      const book = run(start, end, [token], async () => new Response(null, { status: 503 })); await vi.runAllTimersAsync();
      const lost = (await book).gaps.filter(g => g.filledWith.includes('did not answer'));
      expect(lost).toHaveLength(1);
      expect(lost[0]).toMatchObject({ token: `ethereum:${token}`, to: end });
    } finally { vi.useRealTimers(); }
  });
  it('fills a month that was wrongly kept as empty, and leaves a real hole alone', async () => {
    const { files, run, drive, fetcher } = fixture(), last = start + 120 * day, id = `ethereum:${token}`;
    const hole = (t: number) => t > start + 30 * day && t < start + 80 * day;
    const empty: typeof fetch = async (input, init) => {
      const body = await (await fetcher(input, init)).json() as { coins: Record<string, { prices: { timestamp: number; price: number }[] }> };
      for (const coin of Object.values(body.coins)) coin.prices = coin.prices.filter(p => !hole(p.timestamp));
      return Response.json(body);
    };
    await run(start, last, [token], empty);
    const before = new Map(files), kept = async () => (await openPriceCache(drivePriceStore(drive), start, last, () => {})).get('1d', id, start + 50 * day);
    expect((await kept())?.[1]).toBeNull();
    // Still nothing: asked again, and no file is written for it.
    let asked = 0; const updates = vi.spyOn(drive, 'update');
    await run(start, last, [token], async (input, init) => { asked++; return empty(input, init); });
    expect(asked).toBeGreaterThan(0);
    expect(updates).not.toHaveBeenCalled();
    expect(files).toEqual(before);
    const book = await run(start, last);
    expect(book.price('ethereum', token, start + 50 * day)).toBeCloseTo(150, 2);
    expect((await kept())?.[1]).toBeCloseTo(150, 2);
  });
});
