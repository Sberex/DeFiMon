import type {ChainClient} from '../../server/rpc';
import {portfolio} from './merkl-apr';
export const plasmaPool='0x925a2A7214Ed92428B5b1B090F80b25700095e12';
export const plasmaTokens={usde:'0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34',ausde:'0x7519403E12111ff6b710877Fcd821D0c12CAF43A',dusde:'0xEa650893085DAd858150915291645F57164A4257',usdt:'0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb',ausdt:'0x5D72a9d9A9510Cd8cBdBA12aC62593A58930a948',dusdt:'0xCBBC427b5658672768E11BFDa00879839DB4785F',gho:'0xb77E872A68C62CfC0dFb02C067Ecc3DA23B4bbf3',agho:'0xAd571979b4245E163A7E2119EB4dFd94AfDaebC5'};
export function plasmaMerklFixture(){
 const t=plasmaTokens,now=Date.now()/1000;
 const op=(id:string,type:string,action:string,apr:number,tokens:string[],identifier:string)=>({id,type,action,apr,chainId:9745,status:'LIVE',protocol:{id:'aave'},identifier,name:type,tokens:tokens.map(address=>({address,chainId:9745,type:'TOKEN',isTest:false}))});
 const supply=op('8495869860536674397','AAVE_SUPPLY','LEND',4.75,[t.ausde,t.usde],`${t.ausde}BORROW_BL`);
 const borrow=op('699654958170586655','AAVE_NET_BORROWING','BORROW',.830172048376129,[t.usdt,t.dusdt],'f740d3e02581e9c4');
 const campaign=(o:typeof supply,params:Record<string,any>):any=>({...o,campaigns:[{opportunityId:o.id,type:o.type,computeChainId:9745,startTimestamp:now-60,endTimestamp:now+3600,isPrivate:false,hasOverrides:false,subType:0,rewardToken:{type:'TOKEN',isTest:false},params:{hooks:[],blacklist:[],whitelist:[],forwarders:[],forwardingList:[],computeScoreParameters:{computeMethod:'genericTimeWeighted'},...params}}]});
 const supplyDetail=campaign(supply,{targetToken:t.ausde,underlyingToken:t.usde,hooks:[{hookType:17,protocol:0,chainId:9745,targetBytesLike:plasmaPool,healthFactorThreshold:'2'},{hookType:14,protocol:2,computeChainId:9745,borrowBytesLike:[t.dusde]}]});
 const borrowDetail=campaign(borrow,{borrowingToken:t.dusdt,supplyTokens:[t.ausdt,t.agho],tokens:[{tokenAddress:t.dusdt,underlyingToken:t.usdt},{tokenAddress:t.ausdt,underlyingToken:t.usdt},{tokenAddress:t.agho,underlyingToken:t.gho}]});
 const mappings=new Map([[t.ausde,t.usde],[t.dusde,t.usde],[t.ausdt,t.usdt],[t.dusdt,t.usdt],[t.agho,t.gho]].map(([a,b])=>[a.toLowerCase(),b]));
 const client={getChainId:async()=>9745,getBlockNumber:async()=>123n,readContract:async({functionName,address,args,blockNumber}:any)=>{
  if(blockNumber!==123n)throw Error('Unpinned receipt read');
  if(functionName==='POOL')return plasmaPool;
  if(functionName==='UNDERLYING_ASSET_ADDRESS')return mappings.get(address.toLowerCase());
  if(functionName==='getReserveData'){const token=args[0].toLowerCase();return token===t.usde.toLowerCase()?{aTokenAddress:t.ausde,variableDebtTokenAddress:t.dusde}:token===t.usdt.toLowerCase()?{aTokenAddress:t.ausdt,variableDebtTokenAddress:t.dusdt}:{aTokenAddress:t.agho,variableDebtTokenAddress:t.dusdt};}
  throw Error('Unexpected receipt read');
 }} as unknown as ChainClient;
 const p=portfolio();p.chain='Plasma';p.protocols=[p.protocols[0]];
 Object.assign(p.protocols[0],{id:'aave-v3',name:'Aave v3',chain:'Plasma'});
 const position=p.protocols[0].positions[0];Object.assign(position,{marketAddress:plasmaPool,healthFactor:1.03,suppliedUsd:10000,debtUsd:9000});
 position.assets=[{address:t.usde,symbol:'USDe',supplied:10000,borrowed:0,aaveVariableBorrowed:0,priceUsd:1,collateral:true,liquidationThreshold:.93,liquidationPriceUsd:null,supplyRate:{apr:.005,note:'Native supply interest'},borrowRate:{apr:.04,note:''}},{address:t.usdt,symbol:'USDT0',supplied:0,borrowed:9000,aaveVariableBorrowed:9000,priceUsd:1,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,supplyRate:{apr:.01,note:''},borrowRate:{apr:.0464,note:'Native borrow interest'}}];
 const fetcher=(async(url:unknown)=>new Response(JSON.stringify(String(url).includes('active-opportunities')?[{opportunity:supply},{opportunity:borrow}]:String(url).includes(supply.id)?supplyDetail:borrowDetail))) as typeof fetch;
 return {p,supply,borrow,supplyDetail,borrowDetail,client,fetcher};
}
