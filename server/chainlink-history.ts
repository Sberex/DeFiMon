import { parseAbi, type Address } from 'viem';
import type { NetworkId } from '../src/types.js';
import type { PriceFeed, PriceOracle } from './price-oracle-config.js';
import { chainlinkPrices } from './price-oracles.js';
import { networks } from './networks.js';
import { feedValidUntil } from './market-hours.js';
import { makeClient, type ChainClient } from './rpc.js';
const abi=parseAbi(['function decimals() view returns(uint8)','function description() view returns(string)','function latestRoundData() view returns(uint80,int256,uint256,uint256,uint80)','function getRoundData(uint80) view returns(uint80,int256,uint256,uint256,uint80)']);
type Round=readonly[bigint,bigint,bigint,bigint,bigint];
export interface OracleHistoryPoint { timestamp:number; price:number; source:'chainlink'; validUntil:number }
/** Oracle-round history, not market-price interpolation. A missing phase/round remains unknown. */
export function createChainlinkHistory(options:{sourceFor?:(network:NetworkId,address:string)=>PriceOracle|undefined;clientFor?:(network:NetworkId)=>ChainClient}={}) {
 const sourceFor=options.sourceFor??chainlinkPrices.sourceFor, clientFor=options.clientFor??makeClient;
 const cache=new Map<string,{at:number;promise:Promise<OracleHistoryPoint[]>}>();
 async function feedHistory(client:ChainClient,source:PriceFeed,start:number,end:number,block:bigint){
  const [decimals,description,latest]=await Promise.all([
   client.readContract({address:source.address,abi,functionName:'decimals',blockNumber:block}),
   client.readContract({address:source.address,abi,functionName:'description',blockNumber:block}),
   client.readContract({address:source.address,abi,functionName:'latestRoundData',blockNumber:block}),
  ]);
  if(decimals!==source.decimals||description!==source.description)throw Error('Historical Chainlink feed identity or units mismatch.');
  function point(r:Round){
   const price=Number(r[1])/10**decimals;
   if(r[0]<=0n||r[1]<=0n||r[2]<=0n||r[3]<r[2]||r[4]<r[0]||!Number.isFinite(price)||price<=0)throw Error('Historical Chainlink round is invalid.');
   return {timestamp:Number(r[3]),price,source:'chainlink' as const,validUntil:feedValidUntil(source,Number(r[3]))};
  }
  point(latest);
  const phase=latest[0]>>64n,first=(phase<<64n)|1n;
  const rounds=new Map<string,Promise<Round>>([[String(latest[0]),Promise.resolve(latest)]]);
  const round=(id:bigint)=>{let p=rounds.get(String(id));if(!p){p=client.readContract({address:source.address,abi,functionName:'getRoundData',args:[id],blockNumber:block}).then(r=>{if(r[0]!==id)throw Error('Historical Chainlink round identity mismatch.');point(r);return r;});rounds.set(String(id),p);}return p;};
  const oldest=await round(first);
  if(Number(oldest[3])>start)throw Error('Chainlink historical coverage crosses an unavailable feed phase.');
  let lo=first,hi=latest[0];
  while(lo<hi){const mid=(lo+hi+1n)/2n;if(Number((await round(mid))[3])<=start)lo=mid;else hi=mid-1n;}
  const begin=lo;
  lo=begin;hi=latest[0];
  while(lo<hi){const mid=(lo+hi+1n)/2n;if(Number((await round(mid))[3])<=end)lo=mid;else hi=mid-1n;}
  if(lo-begin>30000n)throw Error('Chainlink historical round count exceeds the bounded window.');
  const points:OracleHistoryPoint[]=[];
  for(let id=begin;id<=lo;id+=50n){
   const ids=Array.from({length:Number(lo-id+1n>50n?50n:lo-id+1n)},(_,i)=>id+BigInt(i));
   const rows=await Promise.all(ids.map(round));
   for(const r of rows){const p=point(r);if(points.length&&p.timestamp<points.at(-1)!.timestamp)throw Error('Chainlink historical timestamps are out of order.');if(p.timestamp===points.at(-1)?.timestamp)points.pop();points.push(p);}
  }
  return points;
 }
 function at(points:OracleHistoryPoint[],timestamp:number){
  let lo=0,hi=points.length-1;while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(points[mid].timestamp<=timestamp)lo=mid;else hi=mid-1;}
  const p=points[lo];if(!p||timestamp<p.timestamp||timestamp>p.validUntil)throw Error('Fresh Chainlink rounds do not cover the historical valuation window.');return p;
 }
 return async(network:NetworkId,address:Address,start:number,end:number):Promise<OracleHistoryPoint[]|undefined>=>{
  const source=sourceFor(network,address);if(!source)return undefined;
  const key=`${source.network}:${source.address.toLowerCase()}:${start}:${end}`;
  const old=cache.get(key);if(old&&Date.now()-old.at<600000)return old.promise;
  const promise=(async()=>{
   if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end-start>32*86400)throw Error('Invalid Chainlink historical window.');
   const client=clientFor(source.network);if(await client.getChainId()!==networks[source.network].id)throw Error('Wrong historical Chainlink network.');
   const block=await client.getBlock();if(block.number===null||end>Number(block.timestamp))throw Error('Historical Chainlink window exceeds the verified block.');
   const [base,quote]=await Promise.all([feedHistory(client,source,start,end,block.number),source.quoteFeed?feedHistory(client,source.quoteFeed,start,end,block.number):Promise.resolve(undefined)]);
   const times=[...new Set([start,end,...base.map(p=>p.timestamp),...(quote??[]).map(p=>p.timestamp)])].filter(t=>t>=start&&t<=end).sort((a,b)=>a-b);
   return times.map(timestamp=>{const a=at(base,timestamp),b=quote?at(quote,timestamp):undefined;const price=a.price*(b?.price??1);if(!Number.isFinite(price)||price<=0)throw Error('Invalid historical Chainlink USD conversion.');return {timestamp,price,source:'chainlink' as const,validUntil:Math.min(a.validUntil,b?.validUntil??Infinity)};});
  })();
  if(cache.size>=64)cache.delete(cache.keys().next().value!);cache.set(key,{at:Date.now(),promise});promise.catch(()=>cache.delete(key));return promise;
 };
}
export const historicalChainlinkPrices=createChainlinkHistory();
