import { expect, it } from 'vitest';
import { makeClient, type ChainClient } from '../server/rpc';
import { networks } from '../server/networks';
import { networkNames, networkOrder, hasNativePendle } from '../src/networks';
import { configuredTokenRegistry } from '../server/token-registry';
import { correspondingTokens } from '../server/market-tokens';
import { createRobinhoodStockReader, parseStockPrices } from '../server/robinhood-stocks';
import { exchangeHolidays, feedValidUntil, usEquitiesClosed } from '../server/market-hours';
import { createPriceOracleReader } from '../server/price-oracles';
import { parsePriceOracles } from '../server/price-oracle-config';
import { sparkVaults } from '../server/deployments/spark';
import { listaDeployments, isLegacyListaVault } from '../server/deployments/lista';
import { vaultDeployments } from '../src/morpho-vault-actions';
import { morphoV2Factories } from '../server/morpho-factories';
import { uniswapDeployments } from '../server/uniswap/deployments';
import { pendleChainIds } from '../src/pendle-safety';
import { pendleLpFactories } from '../server/pendle-lp-factories';
import { readWallet } from '../server/wallet';

const at = (iso: string) => Date.parse(iso) / 1000;
const now = Date.parse('2026-12-23T05:33:10Z'), sndk = '0xb90a19ff0af67f7779aff50a882a9cff42446400', plain = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const quote = (over: object = {}) => ({ tokenSymbol: 'SNDK', deployments: [{ contractAddress: '0xB90A19fF0Af67f7779afF50A882A9CfF42446400', chainId: 4663 }], bid: '85.2', ask: '85.4', currency: 'USD', isTradingHalt: false, generatedAt: '2026-12-23T05:33:00.6Z', tokenBid: '681.6', tokenAsk: '683.2', ...over });
const reader = (body: unknown, multiplier: bigint | null = 8n * 10n ** 18n, calls: string[] = []) => createRobinhoodStockReader({
  now: () => now,
  fetcher: (async (url: string) => { calls.push(url); return new Response(JSON.stringify(body)); }) as typeof fetch,
  clientFor: () => ({ multicall: async ({ contracts }: any) => { if (multiplier === null) throw Error('RPC down'); return contracts.map((c: any) => c.address === sndk ? { status: 'success', result: multiplier } : { status: 'failure' }); } }) as unknown as ChainClient,
});

it('uses Robinhood Chain (4663) deployments and exact token contracts', () => {
  expect(networkOrder).toContain('robinhood'); expect(networkNames.robinhood).toBe('Robinhood Chain');
  expect(makeClient('robinhood').chain).toMatchObject({ id: 4663, nativeCurrency: { symbol: 'ETH', decimals: 18 } });
  expect(networks.robinhood.protocolIds).toEqual(['morpho', 'midnight', 'spark', 'lista']);
  expect(vaultDeployments.robinhood?.chainId).toBe(4663); expect(morphoV2Factories[4663]).toBe(vaultDeployments.robinhood?.v2);
  expect(uniswapDeployments.robinhood).toBeDefined(); expect(sparkVaults.robinhood?.some(v => v.address.toLowerCase() === '0xde770c84fe66e063336b31737cfe9790f18c4087')).toBe(true);
  expect(listaDeployments.robinhood?.core).toBe('0xE4153Eb04417bE05b8d6B2222E4Cdd8AE674ee76'); expect(isLegacyListaVault('robinhood', '0xb03518022f7845e901f35ea39c64b0904cd36da8')).toBe(true);
  expect(hasNativePendle('robinhood')).toBe(true); expect(pendleChainIds.robinhood).toBe(4663); expect(pendleLpFactories.robinhood?.length).toBeGreaterThan(0);
  expect(correspondingTokens('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', 'ethereum', 'robinhood')).toEqual(['0xcec185eb182c47d1ba1efc84e6959e18cd620be4']);
});
it('keeps stock tokens apart from coins that share their ticker', () => {
  for (const [stock, coin] of [['GME#cg-gamestop-robinhood-tokenized-stock', 'GME'], ['ANT#cg-anthropic-pbc-robinhood-token', 'ANT'], ['NET#cg-cloudflare-inc-robinhood-token', 'NET#cg-netnet']]) {
    expect(configuredTokenRegistry[stock].category).toBe('Other');
    expect(Object.values(configuredTokenRegistry[coin].addresses)).not.toContain(configuredTokenRegistry[stock].addresses.robinhood);
  }
});
it('prices a stock token by what one token stands for, not by the price of one share', async () => {
  const calls: string[] = [], read = reader({ quotes: [quote()] }, undefined, calls), result = await read('robinhood', [sndk, plain]);
  expect(result.get(sndk)).toMatchObject({ source: { kind: 'robinhood', status: 'ok' } }); expect(result.get(sndk)!.priceUsd).toBeCloseTo(682.4);
  expect(result.has(plain)).toBe(false);
  await read('robinhood', [sndk]); expect(calls).toHaveLength(1);
  expect((await read('ethereum', [sndk])).size).toBe(0);
});
it('leaves a stock token without a price when its quote cannot be trusted, so no share price takes its place', async () => {
  const cases: [unknown, (bigint | null)?][] = [
    [{ quotes: [] }], [{ error: 'down' }], [{ quotes: [quote({ isTradingHalt: true })] }], [{ quotes: [quote({ tokenAsk: '900', ask: '112' })] }], [{ quotes: [quote({ currency: 'EUR' })] }],
    [{ quotes: [quote({ generatedAt: '2026-12-23T04:33:00Z' })] }], [{ quotes: [quote()] }, 4n * 10n ** 18n], [{ quotes: [quote()] }, null],
  ];
  for (const [body, multiplier] of cases) expect((await reader(body, multiplier)('robinhood', [sndk])).get(sndk)).toMatchObject({ priceUsd: null, source: { status: 'unavailable' } });
  expect(parseStockPrices({ quotes: [quote({ deployments: [{ contractAddress: sndk, chainId: 1 }] })] }).size).toBe(0);
});
it('knows when the 24/5 stock market is closed: weekends and exchange holidays, in New York time', () => {
  // Opening and closing times seen in the rounds of the SPY and AAPL feeds.
  for (const [closed, open] of [['2026-09-05T00:30:00Z', '2026-09-04T23:30:00Z'], ['2026-09-07T23:30:00Z', '2026-09-08T00:30:00Z'], ['2026-11-26T01:30:00Z', '2026-11-26T00:30:00Z'], ['2026-11-27T00:30:00Z', '2026-11-27T01:30:00Z'], ['2026-11-30T00:30:00Z', '2026-11-30T01:30:00Z']]) {
    expect(usEquitiesClosed(at(closed)), closed).toBe(true); expect(usEquitiesClosed(at(open)), open).toBe(false);
  }
  expect([...exchangeHolidays(2026)].sort()).toEqual(['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25']);
  expect(exchangeHolidays(2027)).toContain('2027-03-26'); expect(exchangeHolidays(2027)).toContain('2027-12-24'); expect([...exchangeHolidays(2028)].some(d => d.startsWith('2028-01-0'))).toBe(false);
});
it('counts only open hours of a 24/5 feed towards its age', () => {
  const day = 86400, updated = at('2026-12-18T20:00:00Z');
  expect(feedValidUntil({ heartbeatSeconds: day }, updated)).toBe(updated + day + 300);
  expect(feedValidUntil({ heartbeatSeconds: day, marketHours: '24/5' }, updated)).toBe(updated + 3 * day + 300);
  expect(feedValidUntil({ heartbeatSeconds: day, marketHours: '24/5' }, at('2026-12-22T12:00:00Z'))).toBe(at('2026-12-23T12:05:00Z'));
});
it('keeps a stock price over the weekend and drops it when the feed stays silent on a trading day', async () => {
  const source = { ...configuredTokenRegistry.SPY.priceOracles![0] }; expect(source.marketHours).toBe('24/5');
  const updated = BigInt(at('2026-12-18T20:00:00Z'));
  const read = (time: number, oracle = source) => createPriceOracleReader({
    registry: { SPY: { ...configuredTokenRegistry.SPY, priceOracles: [oracle] } } as any, now: () => time * 1000,
    clientFor: () => ({ getChainId: async () => 4663, getBlock: async () => ({ number: 1n, timestamp: BigInt(time) }), readContract: async ({ functionName }: any) => functionName === 'decimals' ? source.decimals : functionName === 'description' ? source.description : [5n, 70000000000n, updated, updated, 5n] }) as unknown as ChainClient,
  }).read('robinhood', [configuredTokenRegistry.SPY.addresses.robinhood!]).then(r => [...r.values()][0].priceUsd);
  const sunday = at('2026-12-20T12:00:00Z');
  expect(await read(sunday)).toBe(700); expect(await read(sunday, { ...source, marketHours: undefined })).toBeNull(); expect(await read(at('2026-12-21T21:00:00Z'))).toBeNull();
  expect(() => parsePriceOracles([{ ...source, marketHours: '24/6' }], 'SPY')).toThrow('Invalid _priceOracles');
});
it('counts native ETH and WETH on Robinhood Chain separately', async () => {
  const weth = networks.robinhood.wrappedNative.toLowerCase();
  const client = {
    getBalance: async () => 10n ** 18n,
    multicall: async ({ contracts }: any) => contracts.map((c: any) => ({ status: 'success', result: c.address.toLowerCase() === weth ? 2n * 10n ** 18n : 0n })),
    readContract: async ({ functionName }: any) => { if (functionName === 'decimals') return 18; if (functionName === 'symbol') return 'WETH'; throw Error('Ordinary ERC20'); },
  } as unknown as ChainClient;
  const result = await readWallet(client, '0x1111111111111111111111111111111111111111', 123n, 'robinhood', [], [], undefined, async () => new Map([[weth, 1500]]));
  expect(result.chain).toBe('Robinhood Chain');
  expect(result.tokens.find(t => t.address === 'native')).toMatchObject({ symbol: 'ETH', balance: 1, valueUsd: 1500 });
  expect(result.tokens.find(t => t.address === weth)).toMatchObject({ balance: 2, valueUsd: 3000 });
});
