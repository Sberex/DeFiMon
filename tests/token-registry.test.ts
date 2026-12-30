import { expect, it } from 'vitest';
import { parseTokenRegistry, configuredTokenRegistry, configuredWalletTokens } from '../server/token-registry';
import { parseTokenMatches, correspondingTokens } from '../server/market-tokens';
import { createTokenDiscovery } from '../server/token-discovery';
import { readWallet } from '../server/wallet';
import type { ChainClient } from '../server/rpc';
const first = '0x1111111111111111111111111111111111111111';
const second = '0x2222222222222222222222222222222222222222';
it('accepts EVM chains outside the dashboard and keeps categories out of address matches', () => {
  const input = { TEST: { _category: 'Savings stablecoin', ethereum: first, base: second } };
  expect(parseTokenRegistry(input).TEST).toMatchObject({ category: 'Savings stablecoin', addresses: { ethereum: first, base: second } });
  expect(parseTokenMatches(input).TEST).toEqual({ ethereum: first, base: second });
  expect(parseTokenRegistry({ OLD: { ethereum: first } }).OLD.category).toBe('Other');
});
it('rejects ambiguous contract ownership, unknown chains, metadata typos and native placeholders', () => {
  for (const value of [
    { A: { _category: 'Savings', ethereum: first } }, { A: { _category: 'Stablecoin' } },
    { A: { moon: first } }, { A: { base: first }, B: { base: first.toUpperCase().replace('0X', '0x') } },
    { A: { ethereum: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' } }, { A: { ethereum: first, _cmc: 'not-a-chain' } },
  ]) expect(() => parseTokenRegistry(value)).toThrow();
});
it('retains confirmed stablecoin identities separately from yield assets and depegged USTC', () => {
  expect(configuredTokenRegistry.USDC.category).toBe('Stablecoin');
  expect(configuredTokenRegistry.sUSDai.category).toBe('Savings stablecoin');
  expect(configuredTokenRegistry.sUSDS.category).toBe('Savings stablecoin');
  expect(configuredTokenRegistry.USDY.category).toBe('Savings stablecoin');
  expect(configuredTokenRegistry.vBUSD.category).toBe('Savings stablecoin');
  expect(configuredTokenRegistry.GUSD.category).toBe('Savings stablecoin');
  expect(configuredTokenRegistry['GUSD#3306'].category).toBe('Stablecoin');
  expect(configuredTokenRegistry.USTC.category).toBe('Other');
  expect(configuredTokenRegistry.USDT.addresses.plasma).toBe('0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb');
});
it.each(['ethereum', 'arbitrum', 'plasma', 'base'] as const)('discovers configured balances on %s without custom token input or assumed stablecoin prices', async network => {
  const token = configuredTokenRegistry.sUSDai.addresses[network]!;
  const usdc = configuredTokenRegistry.USDC.addresses[network]!;
  const scanned: string[] = [], blocks: bigint[] = [];
  const client = {
    getBalance: async () => 0n,
    multicall: async ({ contracts, blockNumber }: any) => {
      blocks.push(blockNumber);
      return contracts.map((c: any) => { const a = c.address.toLowerCase(); scanned.push(a); return { status: 'success', result: a === token ? 2n * 10n ** 18n : a === usdc ? 5_000000n : 0n }; });
    },
    readContract: async ({ functionName, address, blockNumber }: any) => {
      blocks.push(blockNumber);
      if (functionName === 'getPoolDataProvider' || functionName === 'getPool') return first;
      if (functionName === 'getAllATokens' || functionName === 'getAllFTokens') return [];
      if (functionName === 'symbol') return address.toLowerCase() === token ? 'sUSDai' : 'USDC';
      if (functionName === 'isMoolahVault') return false;
      if (functionName === 'decimals') return address.toLowerCase() === token ? 18 : 6;
      throw new Error('Unsupported fixture method');
    },
  } as unknown as ChainClient;
  const priceReader = async () => new Map([[token, 1.21], [usdc, .98]]);
  const result = await readWallet(client, first, 123n, network, [], [], undefined, priceReader);
  expect(result.tokens.find(t => t.address.toLowerCase() === token)).toMatchObject({ symbol: 'sUSDai', category: 'Savings stablecoin', balance: 2, priceUsd: 1.21, valueUsd: 2.42 });
  expect(result.tokens.find(t => t.address.toLowerCase() === usdc)).toMatchObject({ category: 'Stablecoin', balance: 5, valueUsd: 4.9 });
  expect(result.pricedValueUsd).toBeCloseTo(7.32);
  expect(new Set(scanned).size).toBe(scanned.length);
  expect(scanned.filter(a => a === token)).toHaveLength(1);
  expect(configuredWalletTokens(network).every(t => scanned.includes(t.address))).toBe(true);
  expect(blocks.every(b => b === 123n)).toBe(true);
});

it('keeps stored non-dashboard chains out of recommendation reports without requesting external discovery', async () => {
  const manual = parseTokenMatches({ TEST: { _category: 'Stablecoin', ethereum: first, linea: second } });
  const discovery = createTokenDiscovery({ manual, fetcher: (async () => { throw new Error('Unexpected external request'); }) as typeof fetch });
  const result = await discovery.resolve([{ id: 'deposit', network: 'ethereum', supplied: first }]);
  expect(result.reports[0]).toMatchObject({ status: 'manual', matches: { ethereum: first } });
  expect(Object.keys(result.reports[0].matches)).toEqual(['ethereum']);
  expect(result.matches.TEST.linea).toBe(second);
});

it('validates inline intrinsic oracles as metadata and keeps them out of wallet and cross-chain token addresses', () => {
  const source = { network: 'ethereum', kind: 'chainlink', address: second, token: first, description: 'TEST/USD', decimals: 18, label: 'TEST oracle' };
  const input = { RENAMED: { _category: 'Savings stablecoin', ethereum: first, _intrinsicOracles: [source] } };
  expect(parseTokenRegistry(input).RENAMED.intrinsicOracles).toEqual([source]);
  expect(parseTokenRegistry(input).RENAMED.addresses).toEqual({ ethereum: first });
  expect(parseTokenMatches(input)).toEqual({ RENAMED: { ethereum: first } });
  for (const oracles of [[], [source, source], [{ ...source, address: 'bad' }], [{ ...source, token: second }], [{ ...source, network: 'moon' }], [{ ...source, kind: 'guess' }], [{ ...source, decimals: 37 }], [{ ...source, computed: true }], [{ ...source, kind: 'erc4626' }], [{ ...source, unexpected: true }]]) {
    expect(() => parseTokenRegistry({ RENAMED: { _category: 'Savings stablecoin', ethereum: first, _intrinsicOracles: oracles } })).toThrow('_intrinsicOracles');
  }
});

it('permits explicitly identified timestamp-free NAV adapters without relaxing ordinary oracle validation', () => {
  const source = { network: 'ethereum', kind: 'chainlink', address: second, token: first, description: 'Native NAV', decimals: 18, computed: true, tokenGetter: 'token', computedTimestamp: 'none', label: 'Canonical computed NAV' };
  expect(parseTokenRegistry({ NAV: { _category: 'Savings stablecoin', ethereum: first, _intrinsicOracles: [source] } }).NAV.intrinsicOracles?.[0]).toEqual(source);
  for (const invalid of [{ ...source, computed: false }, { ...source, tokenGetter: undefined }, { ...source, computedTimestamp: 'guess' }, { ...source, description: undefined }, { ...source, history: 'rounds' }]) {
    expect(() => parseTokenRegistry({ NAV: { _category: 'Savings stablecoin', ethereum: first, _intrinsicOracles: [invalid] } })).toThrow('_intrinsicOracles');
  }
});


it('validates Pharos Safety Score metadata without treating its URL as a contract match', () => {
  const url = 'https://pharos.watch/stablecoin/susdai-usd-ai/';
  const input = { RENAMED: { _category: 'Savings stablecoin', ethereum: first, 'Safety Score': url } };
  expect(parseTokenRegistry(input).RENAMED.safetyScore).toBe(url);
  expect(parseTokenRegistry(input).RENAMED.addresses).toEqual({ ethereum: first });
  expect(parseTokenMatches(input)).toEqual({ RENAMED: { ethereum: first } });
  for (const invalid of [1, {}, null, 'https://evil.example/stablecoin/test/', 'http://pharos.watch/stablecoin/test/', 'https://pharos.watch@evil.example/stablecoin/test/', 'https://pharos.watch/stablecoin/test/?redirect=bad']) {
    expect(() => parseTokenRegistry({ TOKEN: { ethereum: first, 'Safety Score': invalid } })).toThrow('Safety Score');
  }
});

it('keeps gold labels independent of contract matching, denomination and backing', () => {
  for (const group of ['PAXG', 'KAU', 'GGBR', 'XAUT0']) {
    expect(configuredTokenRegistry[group]).toMatchObject({ category: 'Other', peg: 'GOLD' });
  }
  for (const group of ['KAG', 'XAGM', 'USDKG', 'GLDON', 'AGLD']) {
    expect(configuredTokenRegistry[group].peg).toBeUndefined();
  }
  expect(parseTokenMatches({ METAL: { _peg: 'GOLD', ethereum: first } })).toEqual({ METAL: { ethereum: first } });
  expect(() => parseTokenRegistry({ METAL: { _peg: 'gold', ethereum: first } })).toThrow('_peg');
});
it('reads _peg metadata without treating it as a contract match', () => {
  const input = { WRAPPED: { _category: 'Other', _peg: 'BTC', ethereum: first } };
  expect(parseTokenRegistry(input).WRAPPED.peg).toBe('BTC');
  expect(parseTokenRegistry(input).WRAPPED.addresses).toEqual({ ethereum: first });
  expect(parseTokenMatches(input)).toEqual({ WRAPPED: { ethereum: first } });
  for (const invalid of [1, null, 'btc', 'eth', 'savings ETH', 'USD']) {
    expect(() => parseTokenRegistry({ TOKEN: { ethereum: first, _peg: invalid } })).toThrow('_peg');
  }
});

it('tags configured BTC-pegged groups by contract', () => {
  const btc = Object.entries(configuredTokenRegistry).filter(([, token]) => token.peg === 'BTC').map(([name]) => name).sort();
  expect(btc).toEqual(['BGBTC', 'WBTC', 'avBTC', 'cbBTC', 'cirBTC', 'kBTC', 'tBTC', 'uniBTC', 'BTCB', 'BTC.b', 'WBTC.e', 'RBTC', 'BBTC', 'WBTC#cg-wrapped-bitcoin', 'FBTC', 'SolvBTC', 'UBTC'].sort());
  expect(configuredTokenRegistry.WBTC.addresses.ethereum).toBe('0x2260fac5e5542a773aa44fbcfedf7c193bc2c599');
  expect(configuredTokenRegistry.cbBTC.addresses.base).toBe('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf');
  const savings = Object.entries(configuredTokenRegistry).filter(([, token]) => token.peg === 'Savings BTC').map(([name]) => name).sort();
  expect(savings).toEqual(['LBTC', 'Ultra_BTC', 'aHyperBTC', 'avBTCx', 'eBTC', 'mHyperBTC', 'pumpBTC', 'savBTC', 'v-wmtWBTC', 'xSolvBTC', 'yoBTC'].sort());
  // Ether.fi eBTC (same contract on Ethereum, Arbitrum, Base) is a different token from Echo's untagged EBTC on Monad.
  expect(configuredTokenRegistry.eBTC.addresses).toEqual({ ethereum: '0x657e8c867d8b37dcc18fa4caead9c45eb088c642', arbitrum: '0x657e8c867d8b37dcc18fa4caead9c45eb088c642', base: '0x657e8c867d8b37dcc18fa4caead9c45eb088c642' });
  expect(configuredTokenRegistry.EBTC.addresses).toEqual({ monad: '0xd691b0afed67f96cec28ab6308cbe5b2c103b7e9' });
  // xSolvBTC is a separate yield-bearing group, never merged with SolvBTC (BTC).
  expect(configuredTokenRegistry.xSolvBTC.addresses.ethereum).toBe('0xd9d920aa40f578ab794426f5c90f6c731d159def');
  expect(configuredTokenRegistry.SolvBTC.peg).toBe('BTC');
  expect(configuredTokenRegistry.pumpBTC.addresses.bsc).toBe('0xf9c4ff105803a77ecb5dae300871ad76c2794fa4');
  for (const name of ['EBTC', 'wsBTCD', 'wsBTCD#ethereum-ec1c5a04']) expect(configuredTokenRegistry[name].peg).toBeUndefined();
  expect(parseTokenRegistry({ VAULT: { _peg: 'Savings BTC', ethereum: first } }).VAULT.peg).toBe('Savings BTC');
});

it('tags configured ETH-pegged groups by contract, including stETH on every Lido deployment', () => {
  const eth = Object.entries(configuredTokenRegistry).filter(([, token]) => token.peg === 'ETH').map(([name]) => name).sort();
  expect(eth).toEqual(['ETH', 'OETH', 'WETH', 'avETH', 'frxETH', 'stETH', 'superOETHb', 'UETH', 'eETH'].sort());
  expect(configuredTokenRegistry.stETH).toMatchObject({ category: 'Other', addresses: {
    ethereum: '0xae7ab96520de3a18e5e111b5eaab095312d7fe84', optimism: '0x76a50b8c7349ccddb7578c6627e79b5d99d24138',
    unichain: '0x81f2508aac59757ef7425ddc9717ab5c2aa0a84f', soneium: '0x0ce031aed457c870d74914ecaa7971dd3176cdaf' } });
  expect(configuredTokenRegistry.stETH.priceOracles?.[0]).toMatchObject({ network: 'ethereum', feedPath: 'steth-usd', quoteAsset: 'USD' });
  // Yield-bearing ETH rises against ETH, so it is tagged Savings ETH, never 1:1 ETH.
  const savings = Object.entries(configuredTokenRegistry).filter(([, token]) => token.peg === 'Savings ETH').map(([name]) => name).sort();
  expect(savings).toEqual(['wstETH', 'weETH', 'rETH', 'rswETH', 'cbETH', 'LsETH', 'pufETH', 'osETH', 'savETH', 'avETHx', 'wsuperOETHb', 'yoETH', 'bsdETH', 'tETH', 'AGETH', 'MRE7ETH', 'sfrxETH', 'ezETH', 'rsETH', 'mETH', 'wBETH', 'ETHx', 'cmETH', 'wrsETH', 'ynETHx', 'swETH', 'uniETH', 'CDCETH', 'liquidETH', 'earnETH', 'ETH+'].sort());
  expect(configuredTokenRegistry.wBETH.addresses).toEqual({ ethereum: '0xa2e3356610840701bdf5611a53974510ae27e2e1', bsc: '0xa2e3356610840701bdf5611a53974510ae27e2e1' });
  for (const name of ['ezETH', 'rsETH', 'mETH', 'ETHx']) expect(configuredTokenRegistry[name].priceOracles?.[0]).toMatchObject({ network: 'ethereum', quoteAsset: 'ETH' });
  expect(parseTokenRegistry({ VAULT: { _peg: 'Savings ETH', ethereum: first } }).VAULT.peg).toBe('Savings ETH');
  expect(parseTokenRegistry({ WRAPPED: { _peg: 'ETH', ethereum: first } }).WRAPPED.peg).toBe('ETH');
});

it('validates BTC peg metadata without treating it as an address or making distinct BTC wrappers equivalent', () => {
  const input = { BTC_WRAPPER: { _category: 'Other', _peg: 'BTC', ethereum: first, base: second } };
  expect(parseTokenRegistry(input).BTC_WRAPPER).toMatchObject({category:'Other',peg:'BTC',addresses:{ethereum:first,base:second}});
  expect(parseTokenMatches(input).BTC_WRAPPER).toEqual({ethereum:first,base:second});
  expect(correspondingTokens('0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c','bsc','ethereum')).toEqual([]);
  for(const peg of ['btc','BTCB','USD',1,null,{},[]])expect(()=>parseTokenRegistry({TOKEN:{ethereum:first,_peg:peg}})).toThrow('Invalid _peg');
});
it('registers all verified BTC wrapper deployments once with BTC peg metadata and validated price paths', () => {
  const counts:Record<string,number>={BTCB:1,'BTC.b':3,FBTC:4,SolvBTC:7};
  for(const[group,count]of Object.entries(counts)){
    const token=configuredTokenRegistry[group];expect(token.peg).toBe('BTC');expect(token.category).toBe('Other');expect(Object.keys(token.addresses)).toHaveLength(count);expect(token.priceOracles?.length).toBeGreaterThan(0);
    for(const source of token.priceOracles!){expect(source.kind).toBe('chainlink');expect(source.feedPath).not.toMatch(/por|reserves|xsolvbtc/);if(source.quoteAsset==='BTC')expect(source.quoteFeed?.description.toUpperCase()).toContain('BTC');}
  }
  expect(configuredTokenRegistry['BTC.b'].addresses.ethereum).toBe('0xb0f70c0bd6fd87dbeb7c10dc692a2a6106817072');
  expect(configuredTokenRegistry.SolvBTC.addresses.ethereum).toBe('0x7a56e1c57c7475ccf742a1832b028f0456652f97');
  expect(configuredWalletTokens('bsc').some(t=>t.address==='0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c'&&t.symbol==='BTCB')).toBe(true);
});
