import { expect, it } from 'vitest';
import { makeClient, type ChainClient } from '../server/rpc';
import { networks } from '../server/networks';
import { networkNames, networkOrder, networkExplorers, hasNativePendle } from '../src/networks';
import { configuredWalletTokens } from '../server/token-registry';
import { readWallet } from '../server/wallet';
import { correspondingTokens, normalizeMarketToken } from '../server/market-tokens';
import { searchMarkets } from '../server/market-search';
import { parsePositionAlertInput, defaultAlertRules } from '../src/alert-rules';
import { positionLinks } from '../src/position-links';
import { pendleChainIds } from '../src/pendle-safety';
import { pendleLpFactories, pendlePyFactories } from '../server/pendle-lp-factories';
import { eulerDeployments } from '../server/deployments/euler';
import { vaultDeployments } from '../src/morpho-vault-actions';
import { morphoV2Factories } from '../server/morpho-factories';
import { uniswapDeployments } from '../server/uniswap/deployments';
import { example } from '../src/example';
import { configuredTokenRegistry } from '../server/token-registry';
const wallet='0x1111111111111111111111111111111111111111',usdc='0xb88339cb7199b77e23db6e890353e22632ba630f',usdt0='0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb',whype=networks.hyperevm.wrappedNative.toLowerCase();
it('uses HyperEVM (chain 999) deployments, exact cross-chain tokens and HyperEVMScan links',()=>{
 expect(networkOrder).toContain('hyperevm');expect(networkNames.hyperevm).toBe('HyperEVM');
 expect(makeClient('hyperevm').chain).toMatchObject({id:999,nativeCurrency:{symbol:'HYPE',decimals:18}});expect(makeClient('hyperevm').transport.url).toBe('https://hyperliquid.drpc.org');
 expect(networks.hyperevm.protocolIds).toEqual(['hyperlend','morpho','euler']);
 expect(networks.hyperevm.morphoBlue).toBe('0x68e37dE8d93d3496ae143F2E900490f6280C57cD');
 expect(networks.hyperevm.aaveProvider).toBe('0x0000000000000000000000000000000000000000');
 expect(eulerDeployments.hyperevm?.evc).toBe('0xceAA7cdCD7dDBee8601127a9Abb17A974d613db4');
 expect(vaultDeployments.hyperevm?.chainId).toBe(999);expect(morphoV2Factories[999]).toBe(vaultDeployments.hyperevm?.v2);
 expect(uniswapDeployments.hyperevm).toBeUndefined();
 expect(hasNativePendle('hyperevm')).toBe(true);expect(pendleChainIds.hyperevm).toBe(999);expect(pendleLpFactories.hyperevm).toHaveLength(2);expect(pendlePyFactories.hyperevm).toHaveLength(2);
 expect(correspondingTokens('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48','ethereum','hyperevm')).toEqual([usdc]);
 expect(correspondingTokens('0xdac17f958d2ee523a2206206994597c13d831ec7','ethereum','hyperevm')).toEqual([usdt0]);
 expect(normalizeMarketToken('0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE','hyperevm')).toBe(whype);
 expect(configuredWalletTokens('hyperevm').some(t=>t.address===usdc)).toBe(true);expect(networkExplorers.HyperEVM).toBe('https://hyperevmscan.io');
 const position={...example.protocols[0].positions[0],marketAddress:wallet};expect(positionLinks('euler','HyperEVM',position)[0].url).toBe(`https://app.euler.finance/vault/${wallet}?network=hyperevm`);expect(positionLinks('pendle','HyperEVM',position)[0].url).toBe(`https://hyperevmscan.io/address/${wallet}`);
 expect(parsePositionAlertInput({network:'hyperevm',protocol:'morpho',positionId:'market',rules:defaultAlertRules()}).network).toBe('hyperevm');
});
it('registers the owner-classified HyperEVM token groups with their pegs and HyperEVM Chainlink prices',()=>{
 expect(configuredTokenRegistry.UBTC).toMatchObject({category:'Other',peg:'BTC',addresses:{hyperevm:'0x9fdbda0a5e284c32744d2f17ee5c74b284993463'}});
 expect(configuredTokenRegistry.UETH).toMatchObject({category:'Other',peg:'ETH',addresses:{hyperevm:'0xbe6727b535545c67d5caa73dea54865b92cf7907'}});
 expect(configuredTokenRegistry.cmETH).toMatchObject({category:'Other',peg:'Savings ETH'});expect(Object.keys(configuredTokenRegistry.cmETH.addresses).sort()).toEqual(['ethereum','hyperevm','mantle']);
 for(const [group,peg] of [['USR',undefined],['kHYPE','Savings HYPE'],['wstHYPE','Savings HYPE'],['beHYPE','Savings HYPE']] as const){expect(configuredTokenRegistry[group].category).toBe('Other');expect(configuredTokenRegistry[group].peg).toBe(peg);}
 for(const group of ['UBTC','UETH','kHYPE'])expect(configuredTokenRegistry[group].priceOracles?.[0]).toMatchObject({network:'hyperevm',kind:'chainlink',quoteAsset:'USD'});
 expect(correspondingTokens('0x66a1e37c9b0eaddca17d3662d6c05f4decf3e110','ethereum','hyperevm')).toEqual(['0x0ad339d66bf4aed5ce31c64bc37b3244b6394a77']);
});
it('counts native HYPE and WHYPE separately with verified USD prices',async()=>{
 const client={getBalance:async()=>15n*10n**17n,multicall:async({contracts,blockNumber}:any)=>{expect(blockNumber).toBe(123n);return contracts.map((c:any)=>({status:'success',result:c.address.toLowerCase()===usdc?5000000n:c.address.toLowerCase()===whype?2n*10n**18n:0n}));},readContract:async({functionName,address,blockNumber}:any)=>{
  expect(blockNumber).toBe(123n);
  if(['getPoolDataProvider','getPool','getAllATokens'].includes(functionName))throw Error('Aave v3 is not deployed on HyperEVM');
  if(functionName==='decimals')return address.toLowerCase()===usdc?6:18;
  if(functionName==='symbol')return address.toLowerCase()===usdc?'USDC':'WHYPE';
  throw Error('Ordinary ERC20');
 }} as unknown as ChainClient;
 const result=await readWallet(client,wallet,123n,'hyperevm',[],[],undefined,async()=>new Map([[usdc,.999],[whype,40]]));
 expect(result.chain).toBe('HyperEVM');expect(result.tokens.find(t=>t.address==='native')).toMatchObject({symbol:'HYPE',balance:1.5,valueUsd:60});expect(result.tokens.find(t=>t.address===whype)).toMatchObject({symbol:'WHYPE',balance:2,valueUsd:80});expect(result.tokens.find(t=>t.address===usdc)).toMatchObject({balance:5,valueUsd:4.995,category:'Stablecoin'});
});
it('routes cross-chain recommendations only to verified HyperEVM protocol readers',async()=>{
 const reached:string[]=[];
 const sources=Object.fromEntries([...new Set(Object.values(networks).flatMap(n=>n.protocolIds))].map(id=>[id,{name:id,read:async(_c:any,n:string,_b:any,targets:any)=>{if(n==='hyperevm'){reached.push(id);expect(targets[0].supplies).toEqual([usdc]);expect(targets[0].borrows).toEqual([usdt0]);}return [];}}]));
 const result=await searchMarkets([{id:'loan',network:'ethereum',supplied:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',borrowed:'0xdac17f958d2ee523a2206206994597c13d831ec7'}],n=>({getChainId:async()=>networks[n].id,getBlockNumber:async()=>123n}) as unknown as ChainClient,sources);
 expect(reached.sort()).toEqual(['euler','hyperlend','morpho']);expect(result.coverage.filter(c=>c.network==='hyperevm'&&c.status!=='unsupported').every(c=>c.status==='ok')).toBe(true);
});
