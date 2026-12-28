import { expect, it } from 'vitest';
import { makeClient, type ChainClient } from '../server/rpc';
import { networks } from '../server/networks';
import { networkNames, networkOrder, networkExplorers } from '../src/networks';
import { configuredWalletTokens } from '../server/token-registry';
import { readWallet } from '../server/wallet';
import { correspondingTokens, normalizeMarketToken } from '../server/market-tokens';
import { searchMarkets } from '../server/market-search';
import { parsePositionAlertInput, defaultAlertRules } from '../src/alert-rules';
import { positionLinks } from '../src/position-links';
import { pendleChainIds } from '../src/pendle-safety';
import { example } from '../src/example';
const wallet='0x1111111111111111111111111111111111111111',usdc='0x754704bc059f8c67012fed69bc8a327a5aafb603',wmon=networks.monad.wrappedNative.toLowerCase();
it('uses Monad mainnet deployments, exact cross-chain tokens and Monad links for saved positions and alerts',()=>{
 expect(networkOrder).toContain('monad');expect(networkNames.monad).toBe('Monad');expect(makeClient('monad').chain).toMatchObject({id:143,nativeCurrency:{symbol:'MON',decimals:18}});expect(makeClient('monad').transport.url).toBe('https://rpc.monad.xyz');
 expect(networks.monad.protocolIds).toEqual(['aave-v3','morpho','euler','curvance']);expect(networks.monad.morphoBlue).not.toBe(networks.ethereum.morphoBlue);
 expect(correspondingTokens('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48','ethereum','monad')).toEqual([usdc]);expect(normalizeMarketToken('0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE','monad')).toBe(wmon);
 expect(configuredWalletTokens('monad').some(t=>t.address===usdc)).toBe(true);expect(networkExplorers.Monad).toBe('https://monadscan.com');expect(pendleChainIds.monad).toBe(143);
 const position={...example.protocols[0].positions[0],marketAddress:wallet};expect(positionLinks('aave-v3','Monad',position)[0].url).toBe(`https://monadscan.com/address/${wallet}`);
 expect(parsePositionAlertInput({network:'monad',protocol:'morpho',positionId:'market',rules:defaultAlertRules()}).network).toBe('monad');
});
it('counts native MON and WMON separately and uses each token’s native decimals and verified USD prices',async()=>{
 const seen:string[]=[];
 const client={getBalance:async()=>15n*10n**17n,multicall:async({contracts,blockNumber}:any)=>{expect(blockNumber).toBe(123n);return contracts.map((c:any)=>({status:'success',result:c.address.toLowerCase()===usdc?5000000n:c.address.toLowerCase()===wmon?2n*10n**18n:0n}));},readContract:async({functionName,address,blockNumber}:any)=>{
  expect(blockNumber).toBe(123n);seen.push(functionName);
  if(['getPoolDataProvider','getPool'].includes(functionName)){expect(address).toBe(networks.monad.aaveProvider);return wallet;}
  if(functionName==='getAllATokens')return [];
  if(functionName==='decimals')return address.toLowerCase()===usdc?6:18;
  if(functionName==='symbol')return address.toLowerCase()===usdc?'USDC':'WMON';
  throw Error('Ordinary ERC20');
 }} as unknown as ChainClient;
 const result=await readWallet(client,wallet,123n,'monad',[],[],undefined,async()=>new Map([[usdc,.999],[wmon,.04]]));
 expect(result.chain).toBe('Monad');expect(result.tokens.find(t=>t.address==='native')).toMatchObject({symbol:'MON',balance:1.5,valueUsd:.06});expect(result.tokens.find(t=>t.address===wmon)).toMatchObject({symbol:'WMON',balance:2,valueUsd:.08});expect(result.tokens.find(t=>t.address===usdc)).toMatchObject({balance:5,valueUsd:4.995,category:'Stablecoin'});expect(result.pricedValueUsd).toBeCloseTo(5.135);expect(seen).not.toContain('getAllFTokens');
});
it('routes cross-chain recommendations only to verified Monad protocol readers',async()=>{
 const reached:string[]=[];
 const sources=Object.fromEntries([...new Set(Object.values(networks).flatMap(n=>n.protocolIds))].map(id=>[id,{name:id,read:async(_c:any,n:string,_b:any,targets:any)=>{if(n==='monad'){reached.push(id);expect(targets[0].supplies).toEqual([usdc]);expect(targets[0].borrows).toEqual(['0xe7cd86e13ac4309349f30b3435a9d337750fc82d']);}return [];}}]));
 const result=await searchMarkets([{id:'loan',network:'ethereum',supplied:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',borrowed:'0xdac17f958d2ee523a2206206994597c13d831ec7'}],n=>({getChainId:async()=>networks[n].id,getBlockNumber:async()=>123n}) as unknown as ChainClient,sources);
 expect(reached.sort()).toEqual(['aave-v3','euler','morpho']);expect(result.coverage.filter(c=>c.network==='monad'&&c.status!=='unsupported')).toHaveLength(3);expect(result.coverage.filter(c=>c.network==='monad'&&c.status!=='unsupported').every(c=>c.status==='ok')).toBe(true);
});
