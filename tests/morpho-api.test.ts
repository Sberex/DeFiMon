import { afterEach, expect, it, vi } from 'vitest';
import { morphoApi } from '../server/morpho-api';
import { marketRow, morphoServer, page, positions, USDC, WALLET, WETH } from './helpers/morpho-api';
afterEach(() => { vi.useRealTimers(); });
it('stops asking after a refusal, for at most ten minutes, instead of risking a longer block', async () => {
  vi.useFakeTimers();
  let refuse = true;
  const { fetcher, requests } = morphoServer({ [`/v0/tokens/1:${USDC}`]: () => refuse ? new Response('', { status: 429, headers: { 'Retry-After': '604800' } }) : { data: { chain_id: 1, address: USDC, name: 'USDC', symbol: 'USDC', decimals: 6 } } });
  const api = morphoApi(fetcher);
  await expect(api.token(1, USDC)).rejects.toMatchObject({ code: 'http', info: { httpStatus: 429 } });
  await expect(api.token(1, WETH)).rejects.toMatchObject({ info: { httpStatus: 429 } });
  expect(requests).toHaveLength(1);
  refuse = false; vi.advanceTimersByTime(601_000);
  await expect(api.token(1, USDC)).resolves.toMatchObject({ symbol: 'USDC' });
});
it('keeps at most six requests open and finishes them all', async () => {
  let open = 0, most = 0;
  const fetcher = (async (input: string) => { most = Math.max(most, ++open); await new Promise(r => setTimeout(r, 2)); open--; const address = new URL(input).pathname.split(':')[1]; return Response.json({ data: { chain_id: 1, address, name: 'T', symbol: 'T', decimals: 18 } }); }) as unknown as typeof fetch;
  const api = morphoApi(fetcher), addresses = Array.from({ length: 30 }, (_, i) => `0x${String(i + 1).padStart(40, '0')}` as const);
  expect(await Promise.all(addresses.map(a => api.token(1, a)))).toHaveLength(30); expect(most).toBe(6);
});
it('does not remember a failed answer', async () => {
  let calls = 0;
  const { fetcher } = morphoServer({ [`/v0/tokens/1:${USDC}/price`]: () => ++calls === 1 ? new Response('', { status: 500 }) : { data: { chain_id: 1, address: USDC, price: 0.99 } } });
  expect(await morphoApi(fetcher).price(1, USDC)).toBeNull(); expect(await morphoApi(fetcher).price(1, USDC)).toBe(0.99); expect(await morphoApi(fetcher).price(1, USDC)).toBe(0.99);
  expect(calls).toBe(2);
});
it('puts Morpho’s listed markets first when a search is cut short, and says it was cut', async () => {
  const good = marketRow(1, 945000000000000000n), rest = [marketRow(1, 1n), marketRow(1, 2n)];
  const { fetcher } = morphoServer({ '/v0/blue/markets': url => page(url.searchParams.get('listed') === 'true' ? [good] : [...rest, good]) });
  expect(await morphoApi(fetcher).searchMarkets(1, { loans: [USDC] }, 2)).toEqual({ ids: [good.market_id, rest[0].market_id], complete: false });
  expect(await morphoApi(fetcher).searchMarkets(1, { loans: [USDC] }, 3)).toMatchObject({ complete: true });
  await expect(morphoApi(fetcher).searchMarkets(56, { loans: [USDC] }, 3)).rejects.toThrow();
});
it('looks up loans and the largest holdings of a wallet with dust in hundreds of vaults, and says the list was cut', async () => {
  const id = (i: number) => `0x${String(i).padStart(40, '0')}`, market = (i: number) => `0x${String(i).padStart(64, '0')}`;
  const vaults = Array.from({ length: 250 }, (_, i) => ({ chain_id: 1, vault_address: id(i + 1), shares: String(i + 1) }));
  const markets = [...Array.from({ length: 150 }, (_, i) => ({ chain_id: 1, market_id: market(i + 1), supply_shares: '9', borrow_shares: '0', collateral_assets: '0' })), { chain_id: 1, market_id: market(999), supply_shares: '0', borrow_shares: '1', collateral_assets: '1' }];
  const { fetcher } = morphoServer({ [`/v0/vaults-v1/users/${WALLET}/positions`]: () => positions(vaults), [`/v0/blue/users/${WALLET}/positions`]: () => positions(markets) });
  const held = await morphoApi(fetcher).positions('vaults-v1', WALLET, 1), blue = await morphoApi(fetcher).positions('blue', WALLET, 1);
  expect(held).toMatchObject({ complete: false }); expect(held.rows).toHaveLength(100); expect(held.rows[0]).toMatchObject({ shares: '250' });
  expect(blue.rows).toHaveLength(100); expect(blue.rows[0]).toMatchObject({ market_id: market(999) });
});
it('stops before Morpho’s own limit, which would block the server for a week', async () => {
  vi.useFakeTimers();
  let asked = 0;
  const fetcher = (async (input: string) => { asked++; const address = new URL(input).pathname.split(':')[1]; return Response.json({ data: { chain_id: 1, address, name: 'T', symbol: 'T', decimals: 18 } }); }) as unknown as typeof fetch;
  const api = morphoApi(fetcher), token = (i: number) => api.token(1, `0x${String(i).padStart(40, '0')}`);
  for (let i = 1; i <= 700; i++) await token(i);
  await expect(token(701)).rejects.toMatchObject({ info: { httpStatus: 429 } }); expect(asked).toBe(700);
  await vi.advanceTimersByTimeAsync(601_000);
  await expect(token(701)).resolves.toMatchObject({ decimals: 18 });
});
it('stops asking for more pages when Morpho is slow, and keeps what it has', async () => {
  vi.useFakeTimers();
  let pages = 0;
  const { fetcher } = morphoServer({ [`/v0/vaults-v2/users/${WALLET}/positions`]: async () => { const n = ++pages; await new Promise(r => setTimeout(r, 7_000)); return positions([{ chain_id: 1, vault_address: USDC, shares: '1' }], `page-${n}`); } });
  const held = morphoApi(fetcher).positions('vaults-v2', WALLET, 1);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await held).toMatchObject({ complete: false }); expect(pages).toBe(3);
});
