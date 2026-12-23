import { readFile,writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent,setGlobalDispatcher } from 'undici';
import { priceFeedAbi } from '../server/price-oracles.js';
import { makeClient } from '../server/rpc.js';
import { networks } from '../server/networks.js';
import { feedValidUntil } from '../server/market-hours.js';
import { networkOrder } from '../src/networks.js';
import type { PriceOracle } from '../server/price-oracle-config.js';
if(process.env.HTTPS_PROXY||process.env.HTTP_PROXY)setGlobalDispatcher(new EnvHttpProxyAgent());
const apply=process.argv.includes('--apply');
const originalText=await readFile('config/token-matches.json','utf8');
const config=JSON.parse(originalText);
const groupOrder=[...originalText.matchAll(/^  ("(?:[^"\\]|\\.)*"):\s*\{/gm)].map(m=>JSON.parse(m[1]) as string);
const results:any[]=[];
await Promise.all(networkOrder.map(async network=>{
 const sources=new Map<string,PriceOracle>();
 for(const v of Object.values(config) as any[])for(const s of v._priceOracles??[]){if(s.network===network){sources.set(s.address.toLowerCase(),s);if(s.quoteFeed)sources.set(s.quoteFeed.address.toLowerCase(),{...s.quoteFeed,network} as PriceOracle);}}
 try{
  const client=makeClient(network,network==='ethereum'&&!process.env.ETHEREUM_RPC_URL?'https://ethereum-rpc.publicnode.com':undefined,undefined,{retryCount:0});
  if(await client.getChainId()!==networks[network].id)throw Error();
  const block=await client.getBlock();
  const all=[...sources.values()];
  for(let i=0;i<all.length;i+=16){
   const chunk=all.slice(i,i+16);
   const calls=chunk.flatMap(s=>['description','decimals','latestRoundData'].map(functionName=>({address:s.address,abi:priceFeedAbi,functionName})));
   const values=await client.multicall({contracts:calls as any,blockNumber:block.number!,allowFailure:true});
   for(let j=0;j<chunk.length;j++){
    const s=chunk[j],r=values.slice(j*3,j*3+3),ok=r.every(v=>v.status==='success');
    const [description,decimals,round]=r.map(v=>v.status==='success'?v.result:null) as any[];
    const valid=ok&&typeof description==='string'&&Number.isInteger(decimals)&&decimals===s.decimals&&round[1]>0n&&round[3]>0n&&round[3]<=block.timestamp&&round[4]>=round[0];
    results.push({network,address:s.address,catalogDescription:s.description,status:valid?'verified':ok?'invalid-round':'unavailable',...(ok?{description,decimals,updatedAt:round[3]>0n?new Date(Number(round[3])*1000).toISOString():null,fresh:valid&&Number(block.timestamp)<=feedValidUntil(s,Number(round[3]))}:{}),blockNumber:String(block.number)});
   }
  }
  console.log(network,'checked',all.length);
 }catch{results.push({network,status:'network-unavailable'});console.log(network,'network-unavailable');}
}));
if(apply){
 for(const v of Object.values(config) as any[])for(const s of v._priceOracles??[]){
  for(const target of [s,...(s.quoteFeed?[s.quoteFeed]:[])]){
   const r=results.find(r=>r.network===s.network&&r.address?.toLowerCase()===target.address.toLowerCase()&&r.status==='verified');
   if(r)target.description=r.description;
  }
 }
 const text='{\n'+groupOrder.map(group=>'  '+JSON.stringify(group)+': '+JSON.stringify(config[group],null,2).replace(/\n/g,'\n  ')).join(',\n')+'\n}\n';
 await writeFile('config/token-matches.json',text);
}
await writeFile('analysis/chainlink-price-validation.json',JSON.stringify({checkedAt:new Date().toISOString(),method:'Read exact official proxy on its own verified mainnet at one pinned block per network. Decimal precision, live description and latest round checked. Staleness and L2 sequencer checks are enforced independently on every runtime read.',results},null,2)+'\n');
console.log('verified',results.filter(r=>r.status==='verified').length,'of',results.length);
