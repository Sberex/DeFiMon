import { expect, it, vi } from 'vitest';
import { zeroAddress, type Address } from 'viem';
import { networkOrder, networkNames, rateNetworkOrder, hasNativePendle } from '../src/networks';
import { networks } from '../server/networks';
import { makeClient, type ChainClient } from '../server/rpc';
import { aaveV4Deployment } from '../server/deployments/aave-v4';
import { sparkVaults } from '../server/deployments/spark';
import { vaultDeployments } from '../src/morpho-vault-actions';
import { configuredWalletTokens } from '../server/token-registry';
import { correspondingTokens, normalizeMarketToken } from '../server/market-tokens';
import { readWallet } from '../server/wallet';
import { walletPrices } from '../server/wallet-prices';
import { historicalPrices } from '../server/uniswap/fee-history-data';
import { uniswapDeployments } from '../server/uniswap/deployments';
import { v4ExplorerCandidates } from '../server/uniswap/transfers';
import { createPendleCatalog } from '../server/pendle';
import { searchMarkets } from '../server/market-search';
import { parsePositionAlertInput, defaultAlertRules } from '../src/alert-rules';
import { positionLinks } from '../src/position-links';
import { example } from '../src/example';
import { morphoVaultFactory } from '../server/morpho-factories';
import { portfolio as rewardPortfolio, rewards } from './fixtures/merkl-apr';
import { applyMerklApr } from '../src/merkl-rates';
const wallet='0x1111111111111111111111111111111111111111',usdc='0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e',usdt='0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7',wrapped=networks.avalanche.wrappedNative.toLowerCase() as Address;
it('enables Avalanche C-Chain deployments, token matching, alerts and explorers while retaining one intrinsic-rate source network',()=>{
 expect(networkOrder).toContain('avalanche');expect(rateNetworkOrder.filter(n=>n==='avalanche')).toHaveLength(1);
 expect(networkNames.avalanche).toBe('Avalanche');expect(makeClient('avalanche').chain).toMatchObject({id:43114,nativeCurrency:{symbol:'AVAX',decimals:18}});
 expect(networks.avalanche.protocolIds).toEqual(['aave-v3','aave-v4','morpho','euler','spark']);
 expect(aaveV4Deployment('avalanche').spokes).toHaveLength(4);expect(aaveV4Deployment('avalanche').tokenizations).toHaveLength(8);
 expect(networks.avalanche.morphoBlue?.toLowerCase()).toBe('0x895383274303aa19fe978afb4ac55c7f094f982c');expect(vaultDeployments.avalanche?.chainId).toBe(43114);
 expect(morphoVaultFactory({chain:{id:43114}},2,43114)).toBe(vaultDeployments.avalanche?.v2);
 expect(sparkVaults.avalanche[0].address).toBe('0x28B3a8fb53B741A8Fd78c0fb9A6B2393d896a43d');
 expect(configuredWalletTokens('avalanche').some(t=>t.address===usdc)).toBe(true);
 expect(correspondingTokens('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48','ethereum','avalanche')).toEqual([usdc]);
 expect(normalizeMarketToken('0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE','avalanche')).toBe(wrapped);
 expect(positionLinks('aave-v3','Avalanche',{...example.protocols[0].positions[0],marketAddress:wallet})[0].url).toBe(`https://snowtrace.io/address/${wallet}`);
 expect(parsePositionAlertInput({network:'avalanche',protocol:'aave-v3',positionId:'main',rules:defaultAlertRules()}).network).toBe('avalanche');
});
it('values AVAX, WAVAX and six-decimal USDC independently at the selected Avalanche block',async()=>{
 const client={getBalance:async()=>2n*10n**18n,multicall:async({contracts,blockNumber}:any)=>{expect(blockNumber).toBe(123n);return contracts.map((c:any)=>({status:'success',result:c.address.toLowerCase()===usdc?5_000_000n:1n*10n**18n}));},readContract:async({functionName,address,blockNumber}:any)=>{
  expect(blockNumber).toBe(123n);
  if(['getPoolDataProvider','getPool'].includes(functionName)){expect(address).toBe(networks.avalanche.aaveProvider);return wallet;}
  if(functionName==='getAllATokens')return [];
  if(functionName==='decimals')return address.toLowerCase()===usdc?6:18;
  if(functionName==='symbol')return address.toLowerCase()===usdc?'USDC':'WAVAX';
  throw Error('Ordinary ERC20');
 }} as unknown as ChainClient;
 const result=await readWallet(client,wallet,123n,'avalanche',[],[],[{address:usdc,symbol:'USDC'},{address:wrapped,symbol:'WAVAX'}],async()=>new Map([[usdc,.999],[wrapped,20]]));
 expect(result.tokens.find(t=>t.address==='native')).toMatchObject({symbol:'AVAX',balance:2,valueUsd:40});
 expect(result.tokens.find(t=>t.address===wrapped)).toMatchObject({symbol:'WAVAX',balance:1,valueUsd:20});
 expect(result.tokens.find(t=>t.address===usdc)).toMatchObject({balance:5,valueUsd:4.995,category:'Stablecoin'});expect(result.pricedValueUsd).toBeCloseTo(64.995);
});
it('uses DefiLlama avax price identities for current and historical prices of tokens without configured Chainlink feeds',async()=>{
 const unconfigured='0x2222222222222222222222222222222222222222' as const;
 const client={readContract:async()=>{throw Error('Oracle unavailable');}}as unknown as ChainClient;
 const fetcher=vi.fn(async(url:any)=>{expect(String(url)).toContain(`avax:${unconfigured}`);return Response.json({coins:{[`avax:${unconfigured}`]:{price:.998,timestamp:Date.now()/1000,confidence:.99,decimals:6}}});});
 expect((await walletPrices(client,'avalanche',123n,[{address:unconfigured,decimals:6}],fetcher)).get(unconfigured)).toBe(.998);
 const points=[{timestamp:0,price:20},{timestamp:3600,price:21},{timestamp:7200,price:22},{timestamp:10800,price:23},{timestamp:14400,price:24}];
 const history=vi.fn(async(url:any)=>{expect(String(url)).toContain(`/chart/avax:${unconfigured}?`);return Response.json({coins:{[`avax:${unconfigured}`]:{confidence:.99,decimals:18,prices:points}}});});
 expect(await historicalPrices('avalanche',unconfigured,18,3600,7200,history)).toEqual(points);
});
it('searches only verified Avalanche lending deployments for a configured cross-network pair',async()=>{
 const reached:string[]=[];
 const sources=Object.fromEntries([...new Set(Object.values(networks).flatMap(n=>n.protocolIds))].map(id=>[id,{name:id,read:async(_c:any,n:string,_b:any,targets:any)=>{if(n==='avalanche'){reached.push(id);expect(targets[0].supplies).toEqual([usdc]);expect(targets[0].borrows).toEqual([usdt]);}return [];}}]));
 const result=await searchMarkets([{id:'loan',network:'ethereum',supplied:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',borrowed:'0xdac17f958d2ee523a2206206994597c13d831ec7'}],n=>({getChainId:async()=>networks[n].id,getBlockNumber:async()=>123n}) as unknown as ChainClient,sources);
 expect(reached.sort()).toEqual(['aave-v3','aave-v4','euler','morpho','spark']);expect(result.coverage.filter(c=>c.network==='avalanche'&&c.status!=='unsupported')).toHaveLength(5);
});
it('does not request a native Pendle catalog where only bridged infrastructure is deployed',async()=>{
 const fetcher=vi.fn();expect(hasNativePendle('avalanche')).toBe(false);expect(await createPendleCatalog(fetcher)('avalanche')).toEqual([]);expect(fetcher).not.toHaveBeenCalled();
});
it('uses the Avalanche Routescan NFT log index and validates the manager, recipient and block before returning candidates',async()=>{
 const d=uniswapDeployments.avalanche!,topic='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
 const log={address:d.v4Manager,blockNumber:'0x70',data:'0x',topics:[topic,'0x'+'0'.repeat(64),'0x'+wallet.slice(2).padStart(64,'0'),'0x'+99n.toString(16).padStart(64,'0')]};
 const fetcher=vi.fn(async(url:any)=>{expect(String(url)).toContain('/evm/43114/etherscan/api?');return Response.json({status:'1',result:[log]});});
 const ids=[];for await(const page of v4ExplorerCandidates('avalanche',wallet,d.v4Manager,123n,fetcher))ids.push(...page);expect(ids).toEqual([99n]);
 const invalid=async()=>{for await(const _page of v4ExplorerCandidates('avalanche',wallet,d.v4Manager,123n,async()=>Response.json({status:'1',result:[{...log,address:wallet}]}))){};};
 await expect(invalid()).rejects.toThrow('Unverified public NFT transfer identity');
});

it('matches chain-43114 Merkl incentives only to the corresponding Avalanche positions',()=>{
 const portfolio=rewardPortfolio();portfolio.chain='Avalanche';portfolio.protocols=[portfolio.protocols[0]];portfolio.protocols[0].chain='Avalanche';
 const reward=rewards();reward.opportunities=[{...reward.opportunities![0],chainId:43114}];
 expect(applyMerklApr(portfolio,reward).matches).toHaveLength(1);
 portfolio.protocols[0].chain='Ethereum';
 expect(applyMerklApr(portfolio,reward).matches).toHaveLength(0);
});
