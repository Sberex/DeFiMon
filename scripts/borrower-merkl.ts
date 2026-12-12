/** Bounded batch lookup using the same reward, campaign and USD readers as Wallet Overview. */
import type{Address}from'viem';
import type{NetworkId}from'../src/types.js';
import{readMerklBalances}from'../server/merkl.js';
import{readMerklApr}from'../server/merkl-apr.js';
import{makeClient,type ChainClient}from'../server/rpc.js';
import{applyMerklUsdPrices}from'../server/usd-valuation.js';
import{createPriceOracleReader}from'../server/price-oracles.js';
export async function readBorrowerMerkl(wallet:Address){
 const signal=AbortSignal.timeout(90000),clients=new Map<NetworkId,ChainClient>();
 const clientFor=(n:NetworkId)=>{if(!clients.has(n))clients.set(n,makeClient(n,undefined,signal,{retryCount:1}));return clients.get(n)!;};
 const fetcher:typeof fetch=(input,init)=>fetch(input,{...init,signal:AbortSignal.any([signal,...(init?.signal?[init.signal]:[])])});
 const [balances,apr]=await Promise.all([readMerklBalances(wallet,fetcher,{budgetMs:30000,timeoutMs:8000}),readMerklApr(wallet,fetcher,clientFor)]);
 return{...await applyMerklUsdPrices(balances,createPriceOracleReader({clientFor}).read),...apr};
}
