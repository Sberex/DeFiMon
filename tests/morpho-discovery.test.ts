import { expect, it } from 'vitest';
import { fetchMorphoDiscovery } from '../server/morpho-discovery';
import { FACTORY, IRM, marketRow, morphoServer, OTHER, page, positions, USDC, V1, V2, vaultDetail, WALLET, WETH, type Handler } from './helpers/morpho-api';
const BLUE = `/v0/blue/users/${WALLET}/positions`, HELD_V1 = `/v0/vaults-v1/users/${WALLET}/positions`, HELD_V2 = `/v0/vaults-v2/users/${WALLET}/positions`;
const row = marketRow(), held = (market_id: string = row.market_id, chain_id = 1) => ({ chain_id, market_id, supply_shares: '0', borrow_shares: '5', collateral_assets: '7' });
const oneMarket: Record<string, Handler> = { [BLUE]: () => positions([held()]), '/v0/blue/markets': () => page([row]) };
it('finds held markets and V1/V2 vaults with their tokens and indicative prices, ignoring the balances of the service', async () => {
  const { fetcher } = morphoServer({
    ...oneMarket,
    [HELD_V1]: () => positions([{ chain_id: 1, vault_address: V1, shares: '1' }]), [HELD_V2]: () => positions([{ chain_id: 1, vault_address: V2, shares: '1' }]),
    [`/v0/vaults-v1/1:${V1}`]: () => vaultDetail(V1), [`/v0/vaults-v2/1:${V2}`]: () => vaultDetail(V2),
  });
  const result = await fetchMorphoDiscovery(WALLET, fetcher);
  expect(result).toMatchObject({ successfulFamilies: 3, warnings: [], failures: [] });
  expect(result.markets).toEqual([{ id: row.market_id, loan: { address: USDC, symbol: 'USDC', decimals: 6, priceUsd: 1 }, collateral: { address: WETH, symbol: 'WETH', decimals: 18, priceUsd: 3000 } }]);
  expect(result.vaults.map(v => [v.address, v.version, v.factory, v.name, v.asset.priceUsd])).toEqual([[V1, 1, FACTORY, 'Test vault', 1], [V2, 2, FACTORY, 'Test vault', 1]]);
});
it('asks once for all networks and keeps each network apart', async () => {
  const arb = marketRow(42161, 770000000000000000n);
  const { fetcher, count } = morphoServer({ [BLUE]: () => positions([held(), held(arb.market_id, 42161)]), '/v0/blue/markets': url => page(url.searchParams.get('chain_id') === '1' ? [row] : [arb]) });
  const [ethereum, arbitrum, base] = await Promise.all((['ethereum', 'arbitrum', 'base'] as const).map(n => fetchMorphoDiscovery(WALLET, fetcher, n)));
  expect(ethereum.markets.map(m => m.id)).toEqual([row.market_id]); expect(arbitrum.markets.map(m => m.id)).toEqual([arb.market_id]);
  expect(base).toMatchObject({ markets: [], successfulFamilies: 3, warnings: [] });
  expect(count(BLUE)).toBe(1); expect(count('/v0/chains')).toBe(1);
});
it('does not report an empty wallet on a network that Morpho does not cover', async () => {
  const { fetcher } = morphoServer({}, [1]);
  const result = await fetchMorphoDiscovery(WALLET, fetcher, 'arbitrum');
  expect(result.successfulFamilies).toBe(0); expect(result.warnings).toHaveLength(3);
});
it('reads every page', async () => {
  const second = marketRow(1, 915000000000000000n);
  const { fetcher, requests } = morphoServer({ [BLUE]: url => url.searchParams.get('cursor') ? positions([held(second.market_id)]) : positions([held()], 'next'), '/v0/blue/markets': () => page([row, second]) });
  const result = await fetchMorphoDiscovery(WALLET, fetcher);
  expect(result.markets).toHaveLength(2); expect(result.warnings).toEqual([]);
  expect(requests.filter(u => u.pathname === BLUE).map(u => u.searchParams.get('cursor'))).toEqual([null, 'next']);
});
it('keeps earlier entries and says so when a later page fails or a cursor repeats', async () => {
  for (const later of [() => new Response('private', { status: 500 }), () => positions([], 'next')]) {
    const { fetcher } = morphoServer({ ...oneMarket, [BLUE]: url => url.searchParams.get('cursor') ? later() : positions([held()], 'next') });
    const result = await fetchMorphoDiscovery(WALLET, fetcher);
    expect(result.markets).toHaveLength(1); expect(result.warnings.join(' ')).toContain('Earlier verified entries are retained');
  }
});
it('rejects another wallet, a malformed list and a market whose ID does not match its parameters', async () => {
  for (const body of [positions([held()], null, OTHER), { data: [held()], cursor: null }, { params: { user_address: WALLET }, data: null, cursor: null }]) {
    const result = await fetchMorphoDiscovery(WALLET, morphoServer({ ...oneMarket, [BLUE]: () => body }).fetcher);
    expect(result.successfulFamilies).toBe(2); expect(result.warnings.join(' ')).toContain('market lookup is unavailable');
  }
  for (const market of [{ ...row, oracle_address: IRM }, { ...row, chain_id: 8453 }, { ...row, loan_token: 'x' }]) {
    const result = await fetchMorphoDiscovery(WALLET, morphoServer({ ...oneMarket, '/v0/blue/markets': () => page([market]) }).fetcher);
    expect(result.markets).toEqual([]); expect(result.warnings.join(' ')).toContain('could not be verified');
  }
  const malformed = await fetchMorphoDiscovery(WALLET, morphoServer({ ...oneMarket, [BLUE]: () => positions([held(), { chain_id: 1, market_id: '0x1234' }]) }).fetcher);
  expect(malformed.markets).toHaveLength(1); expect(malformed.warnings.join(' ')).toContain('could not be verified');
});
it('counts a repeated row once and reports it', async () => {
  const result = await fetchMorphoDiscovery(WALLET, morphoServer({ ...oneMarket, [BLUE]: () => positions([held(), held()]) }).fetcher);
  expect(result.markets).toHaveLength(1); expect(result.warnings.join(' ')).toContain('duplicate');
});
it('leaves missing, malformed, zero or negative prices unknown without losing the position', async () => {
  const answers: unknown[] = [null, 0, -1, '1', undefined].map(price => ({ data: { chain_id: 1, address: USDC, price } }));
  for (const answer of [...answers, Response.json({ data: { chain_id: 1, address: USDC, price: null } }, { status: 206 }), new Response('', { status: 503 })]) {
    const result = await fetchMorphoDiscovery(WALLET, morphoServer({ ...oneMarket, [`/v0/tokens/1:${USDC}/price`]: () => answer }).fetcher);
    expect(result.markets).toHaveLength(1); expect(result.markets[0].loan.priceUsd).toBeNull(); expect(result.markets[0].collateral?.priceUsd).toBe(3000);
  }
});
it('reports a held vault that cannot be read instead of dropping it silently', async () => {
  const result = await fetchMorphoDiscovery(WALLET, morphoServer({ [HELD_V2]: () => positions([{ chain_id: 1, vault_address: V2 }]) }).fetcher);
  expect(result.vaults).toEqual([]); expect(result.warnings.join(' ')).toContain('could not be verified');
});
it('keeps the kind of failure without exposing upstream text', async () => {
  const cases: [Handler, string, number?][] = [
    [() => Promise.reject(Object.assign(new Error('https://private-provider/key'), { cause: { code: 'ENOTFOUND' } })), 'network'],
    [() => new Response('private detail', { status: 403 }), 'http', 403], [() => Response.json({ message: 'private detail' }, { status: 400 }), 'schema', 400],
    [() => new Response('<html>private content</html>'), 'response'],
  ];
  for (const [answer, code, httpStatus] of cases) {
    const result = await fetchMorphoDiscovery(WALLET, morphoServer({ [BLUE]: answer, [HELD_V1]: answer, [HELD_V2]: answer }).fetcher);
    expect(result.successfulFamilies).toBe(0); expect(result.failures?.map(f => [f.code, f.httpStatus])).toEqual(Array(3).fill([code, httpStatus]));
    expect(JSON.stringify(result)).not.toContain('private');
  }
});
