import { expect, it } from 'vitest';
import { ctokenProtocols } from '../server/deployments/ctoken-lenders';
import { expandTargets, readAaveMarkets, readCompoundMarkets } from '../server/market-readers';
import { aaveRoom, compoundRoom, depositRoom, v4Room } from '../server/supply-room';
import { searchMarkets } from '../server/market-search';
import type { ChainClient } from '../server/rpc';
import { clearDangers } from '../src/lending-quality';
import { marketProtocolIds, networks } from '../server/networks';
import { CURVE_FACTORIES } from '../server/deployments/curve-llamalend';
const supply = '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', borrow = '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f';
const targets = expandTargets([{ id: 'loan', network: 'ethereum', supplied: supply, borrowed: borrow }], 'ethereum');
it('Aave reads pair reserve rates at one block and excludes paused, frozen and isolation-ineligible reserves', async () => {
  let paused = false, isolated = false, borrowableInIsolation = false, lost = 5n;
  const client = { readContract: async (args: any) => {
    expect(args.blockNumber).toBe(100n);
    switch (args.functionName) {
      case 'getPoolDataProvider': case 'getPool': return '0x1111111111111111111111111111111111111111';
      case 'getAllReservesTokens': return [{ tokenAddress: supply }, { tokenAddress: borrow }];
      case 'getReserveConfigurationData': return [18n, 8000n, 8500n, 0n, 0n, true, true, false, true, false];
      case 'getReserveData': return [0n, 0n, 1000n, 0n, 0n, 2n * 10n ** 25n, 3n * 10n ** 25n];
      case 'getReserveDeficit': return lost;
      case 'getConfiguration': return { data: (paused ? 1n << 60n : 0n) | (isolated && args.args[0] === supply ? 1n << 212n : 0n) | (borrowableInIsolation ? 1n << 61n : 0n) | 1n << 252n };
    }
    throw new Error(args.functionName);
  } } as unknown as ChainClient;
  const options = await readAaveMarkets(client, 'ethereum', 100n, targets, () => {});
  expect(options).toHaveLength(1); expect(options[0]).toMatchObject({ supplyApr: .02, borrowApr: .03, lltv: .85 });
  paused = true; expect(await readAaveMarkets(client, 'ethereum', 100n, targets, () => {})).toEqual([]);
  paused = false; isolated = true; expect(await readAaveMarkets(client, 'ethereum', 100n, targets, () => {})).toEqual([]);
  borrowableInIsolation = true; expect(await readAaveMarkets(client, 'ethereum', 100n, targets, () => {})).toHaveLength(1);
  // Half a percent lost is not worth a word, 30% is said beside the loan.
  expect(options[0]!.note).not.toContain('is lost'); lost = 300n; expect((await readAaveMarkets(client, 'ethereum', 100n, targets, () => {}))[0]!.note).toContain('30% of everything lent there is lost');
  // Where somebody only wants to lend, the share goes with the place, and the check for safe places leaves it out.
  const [place] = await readAaveMarkets(client, 'ethereum', 100n, expandTargets([{ id: 'deposit', network: 'ethereum', supplied: supply }], 'ethereum'), () => {});
  expect(place).toMatchObject({ borrowApr: null, poolLoss: 0.3 }); expect(clearDangers(place!)[0]).toContain('30% of everything lent there is lost');
});
it('Compound matches only base-token borrowing against configured collateral, not arbitrary tokens', async () => {
  const client = { readContract: async ({ functionName }: any) => {
    switch (functionName) {
      case 'isSupplyPaused': case 'isWithdrawPaused': return false;
      case 'baseToken': return borrow;
      case 'getUtilization': return 50n;
      case 'numAssets': return 1;
      case 'getSupplyRate': return 1000000000n;
      case 'getBorrowRate': return 2000000000n;
      case 'getAssetInfo': return { asset: supply, borrowCollateralFactor: 800000000000000000n, liquidateCollateralFactor: 850000000000000000n, supplyCap: 1n };
    }
  } } as unknown as ChainClient;
  const result = await readCompoundMarkets(client, 'ethereum', 100n, targets, () => {});
  expect(result).toHaveLength(networks.ethereum.compoundMarkets.length); expect(result[0].supplyApr).toBe(0); expect(result[0].borrowApr).toBeCloseTo(.063072);
  expect(await readCompoundMarkets(client, 'ethereum', 100n, [{ ...targets[0], borrows: [supply] }], () => {})).toEqual([]);
});
it('isolates unavailable sources and networks while retaining verified alternatives with explicit coverage', async () => {
  const clientFor = (network: string) => ({ getChainId: async () => network === 'ethereum' ? 1 : network === 'plasma' ? 9745 : 42161, getBlockNumber: async () => 100n } as unknown as ChainClient);
  const sources = Object.fromEntries(['aave-v3', 'aave-v4', 'compound', 'fluid', 'morpho', 'euler', 'spark', 'lido-lend', 'lista', 'curve-llamalend', ...ctokenProtocols].map(id => [id, { name: id, read: async () => { if (id === 'morpho') throw new Error('private-provider-key'); return []; } }]));
  // Keep this isolation test independent of live token catalogs and newly merged chain identities.
  const chains = ['ethereum', 'plasma', 'arbitrum', 'base'] as const;
  const discover = async () => ({ matches: { supply: Object.fromEntries(chains.map(n => [n, supply])), borrow: Object.fromEntries(chains.map(n => [n, borrow])) }, reports: [] });
  const result = await searchMarkets([{ id: 'loan', network: 'ethereum', supplied: supply, borrowed: borrow }], clientFor, sources, discover);
  const expected = chains.reduce((n, chain) => n + marketProtocolIds(chain).length + (CURVE_FACTORIES[chain].length ? 0 : 1), 0);
  expect(result.coverage).toHaveLength(expected);
  expect(result.coverage.filter(c => c.status === 'error')).toHaveLength(marketProtocolIds('base').length + chains.filter(n => n !== 'base' && marketProtocolIds(n).includes('morpho')).length);
  expect(JSON.stringify(result)).not.toContain('private-provider-key');
});

it('discovers wildcard Aave pairs with their actual token contracts without loosening recommendation matching', async () => {
  const { discoveryTargets } = await import('../server/market-discovery');
  const { configuredTokenRegistry } = await import('../server/token-registry');
  const usdc = configuredTokenRegistry.USDC.addresses.ethereum!;
  const client = {readContract:async({functionName,args}:any)=>{
    if(functionName==='getPoolDataProvider'||functionName==='getPool')return '0x1111111111111111111111111111111111111111';
    if(functionName==='getAllReservesTokens')return [{tokenAddress:supply},{tokenAddress:usdc}];
    if(functionName==='getReserveConfigurationData')return [18n,8000n,8500n,0n,0n,true,true,false,true,false];
    if(functionName==='getReserveData')return [0n,0n,0n,0n,0n,2n*10n**25n,3n*10n**25n];
    if(functionName==='getConfiguration')return {data:0n};if(functionName==='getReserveDeficit')return 0n;
    throw Error('No liquidity fixture');
  }} as unknown as ChainClient;
  const rows=await readAaveMarkets(client,'ethereum',100n,discoveryTargets({supply:null,borrow:'USDC'},'ethereum'),()=>{});
  expect(rows).toHaveLength(2);expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({marketTokens:{supplied:supply,borrowed:usdc}})]));
  expect(rows.every(r=>r.marketTokens?.borrowed===usdc)).toBe(true);
});

it('includes zero-standard-threshold collateral for discovery eMode verification without loosening recommendations',async()=>{
 const client={readContract:async({functionName}:any)=>{
  if(functionName==='getPoolDataProvider'||functionName==='getPool')return '0x1111111111111111111111111111111111111111';
  if(functionName==='getAllReservesTokens')return[{tokenAddress:supply},{tokenAddress:borrow}];
  if(functionName==='getReserveConfigurationData')return[18n,0n,0n,0n,0n,false,true,false,true,false];
  if(functionName==='getReserveData')return[0n,0n,0n,0n,0n,2n*10n**25n,3n*10n**25n];
  if(functionName==='getConfiguration')return{data:0n};if(functionName==='getReserveDeficit')return 0n;
  throw Error('Unsupported liquidity');
 }} as unknown as ChainClient;
 expect(await readAaveMarkets(client,'ethereum',100n,targets,()=>{})).toEqual([]);
 expect(await readAaveMarkets(client,'ethereum',100n,targets.map(t=>({...t,discovery:true})),()=>{})).toHaveLength(1);
});

it('reads the room under the supply cap of each lender, and never takes an unread cap for none', async () => {
  // Compound on 25 December 2026: 899.99999961 of 900 cbBTC.
  const cbbtc = { asset: supply as `0x${string}`, scale: 10n ** 8n, supplyCap: 900n * 10n ** 8n }, market = borrow as `0x${string}`;
  const answers = (results: Record<string, unknown>) => ({ readContract: async ({ functionName, blockNumber }: any) => { expect(blockNumber).toBe(100n); if (!(functionName in results)) throw Error('No answer'); return results[functionName]; } }) as unknown as ChainClient;
  expect(await compoundRoom(answers({ totalsCollateral: [89_999_999_961n, 0n] }), market, cbbtc, 100n)).toEqual({ free: .00000039, cap: 900 });
  expect(await compoundRoom(answers({}), market, cbbtc, 100n)).toBeNull();
  // Aave v3: 1,000 coins of cap, 900 supplied and 50 × 1.2 owed to the treasury. No cap is 0.
  expect(aaveRoom(1000n << 116n, 900n * 10n ** 6n, 50n * 10n ** 6n, 12n * 10n ** 26n, 6)).toEqual({ free: 40, cap: 1000 });
  expect(aaveRoom((1n << 80n) | (1n << 152n), 1n, 0n, 0n, 6)).toBeUndefined();
  const spoke = (change: object) => answers({ getSpoke: { addCap: 600, active: true, halted: false, ...change }, getSpokeAddedAssets: 16_561_367_228n }), v4 = (change: object) => v4Room(spoke(change), market, 1n, market, 8, 100n);
  expect(await v4({})).toEqual({ free: 434.38632772, cap: 600 }); expect(await v4({ addCap: 2 ** 40 - 1 })).toBeUndefined(); expect(await v4({ halted: true })).toEqual({ free: 0, cap: 600 }); expect(await v4Room(answers({}), market, 1n, market, 8, 100n)).toBeNull();
  expect(depositRoom(5n * 10n ** 6n, 6)).toEqual({ free: 5 }); expect(depositRoom(2n ** 256n - 1n, 6)).toBeUndefined();
});
it('Compound rows carry the room and the borrowing limit for recommendations, and market discovery stays as it was', async () => {
  const client = { readContract: async ({ functionName }: any) => ({ isSupplyPaused: false, isWithdrawPaused: false, baseToken: borrow, getUtilization: 50n, numAssets: 1, getSupplyRate: 1n, getBorrowRate: 2n, totalsCollateral: [4n * 10n ** 18n, 0n],
    getAssetInfo: { asset: supply, scale: 10n ** 18n, borrowCollateralFactor: 8n * 10n ** 17n, liquidateCollateralFactor: 85n * 10n ** 16n, supplyCap: 10n * 10n ** 18n } } as Record<string, unknown>)[functionName] } as unknown as ChainClient;
  expect((await readCompoundMarkets(client, 'ethereum', 100n, targets, () => {}))[0]).toMatchObject({ supplyRoom: { free: 6, cap: 10 }, collateralLtv: .8, lltv: .85 });
  const [found] = await readCompoundMarkets(client, 'ethereum', 100n, targets.map(t => ({ ...t, discovery: true })), () => {}); expect(found).not.toHaveProperty('supplyRoom'); expect(found).not.toHaveProperty('collateralLtv');
});
