import type {ChainClient} from '../../server/rpc';
import {portfolio} from './merkl-apr';
export const morphoUsde={market:'0xaf2e077047775d7cac1f270bba9cb4c6286114b5000d4d647a1b577c7e28d41b',core:'0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb',usde:'0x4c9edd5852cd905f086c759e8383e09bff1e68b3',pyusd:'0x6c3ea9036406852006290770bedfcaba0e23a0e8',oracle:'0x5ac5fe8a8a5e29eb4046d8d7979ee6762beec8d7',irm:'0x870ac11d48b15db9a138cf899d20f13f79ba00bc',lltv:'915000000000000000'};
export function morphoCollateralFixture(){
 const m=morphoUsde,now=Date.now()/1000;
 const raw={opportunity:{id:'3421223714494547515',type:'MORPHOCOLLATERAL',action:'BORROW',chainId:1,identifier:m.market.slice(0,42),name:'Deposit USDe as collateral on USDe/PYUSD 91.5%',apr:4.75,status:'LIVE',protocol:{id:'morpho'},tokens:[{address:m.usde,chainId:1,type:'TOKEN',isTest:false}]}};
 const campaign:any={...raw.opportunity,campaigns:[{opportunityId:raw.opportunity.id,type:'MORPHOCOLLATERAL',subType:0,computeChainId:1,isPrivate:false,hasOverrides:false,startTimestamp:now-60,endTimestamp:now+3600,rewardToken:{type:'TOKEN',isTest:false},params:{market:m.market,LLTV:m.lltv,targetToken:m.usde,collateralToken:m.usde,loanToken:m.pyusd,hooks:[],blacklist:['0x53E82ABbb12638F09d9e624578ccB666217a765e'],whitelist:[],forwarders:[],forwardingList:[],computeScoreParameters:{computeMethod:'genericTimeWeighted'}}}]};
 const client={getChainId:async()=>1,getBlockNumber:async()=>123n,readContract:async({address,functionName,args,blockNumber}:any)=>{
  if(address.toLowerCase()!==m.core||functionName!=='idToMarketParams'||args[0]!==m.market||blockNumber!==123n)throw Error('Unexpected Morpho verification call');
  return {loanToken:m.pyusd,collateralToken:m.usde,oracle:m.oracle,irm:m.irm,lltv:BigInt(m.lltv)};
 }} as unknown as ChainClient;
 const p=portfolio();p.chain='Ethereum';p.protocols=[p.protocols[0]];
 Object.assign(p.protocols[0],{id:'morpho',name:'Morpho',chain:'Ethereum',status:'partial',message:'Optional curator and owner vaults unavailable'});
 const pos=p.protocols[0].positions[0];Object.assign(pos,{id:`morpho-market-${m.market}`,label:'Morpho · USDe / PYUSD',suppliedUsd:10000,debtUsd:9000,healthFactor:1.0166667,morphoMarket:{loanAsset:{address:m.pyusd,symbol:'PYUSD'},collateralAsset:{address:m.usde,symbol:'USDe'},supplyOnly:false}});
 pos.assets=[{address:m.usde,symbol:'USDe',supplied:10000,borrowed:0,priceUsd:1,collateral:true,liquidationThreshold:.915,liquidationPriceUsd:null,supplyRate:{apr:0,note:'Collateral earns no protocol interest'}},{address:m.pyusd,symbol:'PYUSD',supplied:0,borrowed:9000,priceUsd:1,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,borrowRate:{apr:.0349,note:'Protocol interest'}}];
 const fetcher=(async(url:unknown)=>new Response(JSON.stringify(String(url).includes('active-opportunities')?[raw]:campaign))) as typeof fetch;
 return {raw,campaign,client,p,fetcher};
}
