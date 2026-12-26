import {LIDO_LEND} from './deployments/lido-lend.js';
import { decodeEventLog, parseAbi, parseAbiItem, type Address } from 'viem';
import type { DiscoveryMarket } from '../src/market-discovery.js';
import { borrowerProtocolId } from '../src/strategy-borrowers.js';
import type { BorrowerCandidate, BorrowerIndex } from '../src/strategy-borrowers.js';
import type { ChainClient } from './rpc.js';
import { makeClient } from './rpc.js';
import { networks } from './networks.js';
import { morphoAddress, morphoApi } from './morpho-api.js';
import { accruedMorphoMarket } from './morpho-rates.js';
import { morphoCoreAbi } from './abis/morpho.js';
import { fluidMarketAbi } from './abis/fluid-markets.js';
import { vaultResolverAbi } from './abis/fluid.js';
import { eulerDeployments } from './deployments/euler.js';
import { aaveV4SpokeAbi } from './abis/aave-v4.js';
import { onAaveV3 } from '../src/aave-lenders.js';
import { aavePoolNamed } from './deployments/aave-pools.js';
import { listaDeployments } from './deployments/lista.js';
import { ctokenAbi } from './ctokens.js';
import { ctokenProtocols } from './deployments/ctoken-lenders.js';
const abi=parseAbi(['function getReserveData(address asset) view returns (((uint256 data) configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt))','function scaledTotalSupply() view returns(uint256)','function scaledBalanceOf(address) view returns(uint256)','function totalSupply() view returns(uint256)','function totalBorrows() view returns(uint256)','function totalPositions() view returns(uint256)','function getTokenConfig(uint256) view returns(uint256)','function decimals() view returns(uint8)','function balanceOf(address) view returns(uint256)','function borrowBalanceOf(address) view returns(uint256)','function collateralBalanceOf(address,address) view returns(uint128)','function debtOf(address) view returns(uint256)','function getAccountOwner(address) view returns(address)','function getCollaterals(address) view returns(address[])','function getPoolDataProvider() view returns(address)','function getReserveTokensAddresses(address) view returns(address,address,address)','function getReservesList() view returns(address[])','function getUserConfiguration(address) view returns((uint256 data))','function getUserEMode(address) view returns(uint256)','function n_loans() view returns(uint256)','function loans(uint256) view returns(address)','function debt(address) view returns(uint256)']);
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
const addr=(a:string)=>a as Address;
export const rankBorrowers=(rows:BorrowerCandidate[])=>rows.filter(r=>r.rawBorrowed>0n).sort((a,b)=>a.rawBorrowed===b.rawBorrowed?(a.positionId??a.account).localeCompare(b.positionId??b.account):a.rawBorrowed>b.rawBorrowed?-1:1);
async function batch(client:ChainClient,contracts:any[],block:bigint){
 const chunks:any[][]=[];
 for(let start=0;start<contracts.length;start+=200){
  chunks.push(...await Promise.all(Array.from({length:Math.ceil(Math.min(200,contracts.length-start)/50)},async(_,part)=>{
   const selected=contracts.slice(start+part*50,start+part*50+50),data=await client.multicall({contracts:selected,blockNumber:block,batchSize:16384});
   if(data.length!==selected.length)throw Error('Incomplete borrower response');
   return Promise.all(data.map(async(row,j)=>{if(row.status==='success')return row.result;for(let attempt=0;attempt<2;attempt++){try{return await client.readContract({...selected[j],blockNumber:block});}catch{}}throw Error('A borrower balance could not be verified. No incomplete ranking is shown.');}));
  })));
 }
 return chunks.flat();
}
const call=(address:string,functionName:string,args:any[]=[])=>({address:addr(address),abi,functionName,args});
async function deploymentBlock(client:ChainClient,address:Address,block:bigint){
 if(!await client.getBytecode({address,blockNumber:block}))throw Error('Market contract unavailable');
 let lo=0n,hi=block;
 while(lo<hi){const mid=(lo+hi)/2n,code=await client.getBytecode({address,blockNumber:mid});if(code&&code!=='0x')hi=mid;else lo=mid+1n;}
 return lo;
}
/** Exhaustive event discovery. Provider failures never become a truncated top-five list. */
export async function borrowerLogs(client:ChainClient,address:Address,event:any,block:bigint,args:any,progress:(s:string)=>void,signal:AbortSignal,fromBlock?:bigint){
 if(fromBlock===undefined)progress('Locating market deployment in historical state');
 const start=fromBlock??await deploymentBlock(client,address,block).catch(()=>0n),queue=[{fromBlock:start,toBlock:block}],logs:any[]=[];let requests=0,done=0n;
 while(queue.length){if(signal.aborted||++requests>4096)throw Error('Full borrower indexing reached its limit. Retry with an RPC provider supporting larger historical log ranges.');
  const range=queue.pop()!;
  try{const result=await client.getLogs({address,event,args,...range,strict:true} as any);logs.push(...result);done+=range.toBlock-range.fromBlock+1n;progress(`Indexing market history: ${Number(done*100n/(block-start+1n))}%`);if(logs.length>100000)throw Error('Borrower index is too large');}
  catch(error){if(signal.aborted||logs.length>100000||/429|rate.limit|too many requests|high consumption|unauthoriz|forbidden|personal token|status: (401|403)/i.test(String(error)))throw error;if(range.toBlock===range.fromBlock)throw error;const mid=(range.fromBlock+range.toBlock)/2n;queue.push({fromBlock:mid+1n,toBlock:range.toBlock},{fromBlock:range.fromBlock,toBlock:mid});}
 }
 return logs;
}
/** Explorer results are only hints. Native share reconciliation below proves
 * complete current debt coverage even if the explorer is stale or truncates. */
export async function v4BorrowerHints(market:Address,reserve:bigint,block:bigint,signal:AbortSignal,fetcher:typeof fetch=fetch){
 const event=parseAbiItem('event Borrow(uint256 indexed reserveId,address indexed caller,address indexed user,uint256 drawnShares,uint256 drawnAmount)');
 const topic='0xef18174796a5d2f91d51dc5e907a4d7867bbd6e800f6225168e0453d581d0dcd';
 const url=new URL('https://eth.blockscout.com/api');
 url.search=new URLSearchParams({module:'logs',action:'getLogs',address:market,fromBlock:'0',toBlock:String(block),topic0:topic,topic1:`0x${reserve.toString(16).padStart(64,'0')}`,topic0_1_opr:'and'}).toString();
 const response=await fetcher(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),headers:{Accept:'application/json'},redirect:'error'});
 if(!response.ok)throw Error('Aave v4 event index unavailable');
 const text=await response.text();if(text.length>3000000)throw Error('Aave v4 event index too large');
 const data=JSON.parse(text);if(!Array.isArray(data.result)||data.result.length>1000||!['0','1'].includes(data.status))throw Error('Invalid Aave v4 event index');
 const users=new Set<string>();
 for(const log of data.result){
  if(typeof log.address!=='string'||!same(log.address,market)||!/^0x[\da-f]+$/i.test(log.blockNumber)||BigInt(log.blockNumber)>block||!Array.isArray(log.topics)||log.topics.length!==4||log.topics.some((t:unknown)=>typeof t!=='string'||!/^0x[\da-f]{64}$/i.test(t)))throw Error('Invalid Aave v4 event identity');
  const decoded=decodeEventLog({abi:[event],topics:log.topics,data:log.data,strict:true});
  if(decoded.args.reserveId!==reserve)throw Error('Wrong Aave v4 event reserve');
  users.add(decoded.args.user.toLowerCase());
 }
 return [...users];
}
export async function indexStrategyBorrowers(m:DiscoveryMarket,progress:(s:string)=>void,signal:AbortSignal,injectedClient?:ChainClient,injectedLogClient?:ChainClient,hintsFetcher:typeof fetch=fetch,options:{inventory?:boolean;anyAaveMode?:boolean;hintsOnly?:boolean;morphoUsers?:(network:import('../src/types.js').NetworkId,market:string)=>Promise<string[]>;morphoMoreUsers?:()=>Promise<string[]>;aaveUsers?:(variableDebt:Address,stableDebt:Address,block:bigint)=>Promise<string[]>}={}):Promise<BorrowerIndex>{
 const client=injectedClient??makeClient(m.network,process.env[`${m.network.toUpperCase()}_ARCHIVE_RPC_URL`],signal,{retryCount:2});
 if(!m.borrowAsset)throw Error('This market has no borrowing asset');
 progress(`Verifying ${networks[m.network].name} RPC network`);
 if(await client.getChainId()!==networks[m.network].id)throw Error('Wrong borrower network');
 progress('Reading the snapshot block');
 const block=await client.getBlockNumber(),header=await client.getBlock({blockNumber:block}),checkedAt=new Date(Number(header.timestamp)*1000).toISOString();
 // Aave v4 reserve metadata is the protocol's authoritative precision for
 // native debt amounts. Verify the complete route before using it; do not
 // depend on an extra ERC-20 metadata call or guess token decimals.
 let v4: { supply: bigint; borrow: bigint; decimals: number; hub:Address; assetId:bigint } | undefined;
 if (m.protocol === 'Aave v4') {
  progress('Verifying Aave v4 reserve identities and borrowing precision');
  const route = m.route?.match(/^(0x[\da-f]{40})\/(\d+):(0x[\da-f]{40})\/(\d+)$/i);
  if (!route) throw Error('Missing or invalid Aave v4 route');
  const reserve = async (hub: string, assetId: string, underlying: string) => {
   const id = await client.readContract({address:addr(m.market),abi:aaveV4SpokeAbi,functionName:'getReserveId',args:[addr(hub),BigInt(assetId)],blockNumber:block});
   const row = await client.readContract({address:addr(m.market),abi:aaveV4SpokeAbi,functionName:'getReserve',args:[id],blockNumber:block});
   if (!same(row.hub,hub) || BigInt(row.assetId)!==BigInt(assetId) || !same(row.underlying,underlying)) throw Error('Aave v4 reserve identity mismatch');
   return { id, decimals:Number(row.decimals) };
  };
  const [supply,borrow] = await Promise.all([reserve(route[1],route[2],m.supplyAsset.address),reserve(route[3],route[4],m.borrowAsset.address)]);
  v4 = {supply:supply.id,borrow:borrow.id,decimals:borrow.decimals,hub:addr(route[3]),assetId:BigInt(route[4])};
 } else progress('Reading borrowing-token precision');
 const decimals=v4?.decimals ?? Number(await client.readContract({...call(m.borrowAsset.address,'decimals'),blockNumber:block} as any));
 if(!Number.isInteger(decimals)||decimals<0||decimals>36)throw Error('Unsupported borrowing-token precision');
 const finish=(candidates:BorrowerCandidate[])=>{const ranked=rankBorrowers(candidates);if(ranked.length>50000)throw Error('Borrower index exceeds the supported size');return {block,checkedAt,decimals,candidates:ranked};};
 const market=addr(m.market),read=(address:string,fn:string,args:any[]=[])=>client.readContract({...call(address,fn,args),blockNumber:block} as any) as Promise<any>;
 if(m.protocol==='Aave v4'){
  if(!v4)throw Error('Aave v4 reserve identities were not verified');
  const reserve=v4;
  // Log history does not require archive state. A separate logs endpoint also
  // avoids tiny eth_getLogs range limits on some dedicated free-tier RPCs.
  const logsClient=injectedLogClient??injectedClient??(m.network==='ethereum'?makeClient(m.network,process.env.ETHEREUM_LOGS_RPC_URL||'https://rpc.mevblocker.io',signal,{retryCount:2}):client);
  progress('Reading Aave v4 native reserve debt totals');
  const hubAbi=parseAbi(['function getSpokeDrawnShares(uint256,address) view returns(uint256)','function getSpokePremiumData(uint256,address) view returns(uint256,int256)']);
  const [drawn,premium]=await Promise.all([
   client.readContract({address:reserve.hub,abi:hubAbi,functionName:'getSpokeDrawnShares',args:[reserve.assetId,market],blockNumber:block}),
   client.readContract({address:reserve.hub,abi:hubAbi,functionName:'getSpokePremiumData',args:[reserve.assetId,market],blockNumber:block}),
  ]);
  const event=parseAbiItem('event Borrow(uint256 indexed reserveId,address indexed caller,address indexed user,uint256 drawnShares,uint256 drawnAmount)');
  let end=block,window=50000n;const users=new Set<string>();
  async function reconcile(){
   if(signal.aborted)throw Error('Aave v4 indexing timed out');
   const accounts=[...users];
   progress(`Reconciling ${accounts.length} Aave v4 borrowers with native debt totals`);
   const states=await batch(client,accounts.map(user=>({address:market,abi:aaveV4SpokeAbi,functionName:'getUserPosition',args:[reserve.borrow,user]})),block);
   const totals=states.reduce((sum,r)=>[sum[0]+r.drawnShares,sum[1]+r.premiumShares,sum[2]+r.premiumOffsetRay],[0n,0n,0n]);
   if(totals[0]===drawn&&totals[1]===premium[0]&&totals[2]===premium[1]){
    const active=accounts.filter((_,i)=>states[i].drawnShares>0n||states[i].premiumShares>0n||states[i].premiumOffsetRay!==0n);
    progress('Reading verified Aave v4 borrower debts and collateral');
    const values=await batch(client,active.flatMap(user=>[
     {address:market,abi:aaveV4SpokeAbi,functionName:'getUserTotalDebt',args:[reserve.borrow,user]},
     {address:market,abi:aaveV4SpokeAbi,functionName:'getUserSuppliedAssets',args:[reserve.supply,user]},
     {address:market,abi:aaveV4SpokeAbi,functionName:'getUserReserveStatus',args:[reserve.supply,user]},
    ]),block);
    return finish(active.flatMap((user,i)=>values[i*3+1]>0n&&values[i*3+2][0]?[{address:user,account:user,rawBorrowed:values[i*3]}]:[]));
   }
   return undefined;
  }
  if(m.network==='ethereum'){
   progress('Loading Aave v4 Borrow event index');
   try{for(const user of await v4BorrowerHints(market,reserve.borrow,block,signal,hintsFetcher))users.add(user);}catch{progress('Aave v4 event index unavailable; using RPC log history');}
   const complete=await reconcile();if(complete)return complete;
  }
  progress('Verifying Aave v4 history provider');
  if(await logsClient.getChainId()!==networks[m.network].id)throw Error('Wrong borrower network');
  while(true){
   if(signal.aborted)throw Error('Aave v4 indexing timed out');
   const start=end>=window-1n?end-window+1n:0n;
   progress('Scanning Aave v4 Borrow events; verifying complete reserve coverage');
   const logs=await borrowerLogs(logsClient,market,event,end,{reserveId:reserve.borrow},progress,signal,start);
   for(const log of logs){const user=String(log.args.user).toLowerCase();if(!/^0x[\da-f]{40}$/.test(user))throw Error('Invalid Aave v4 borrower event');users.add(user);}
   if(users.size>50000)throw Error('Borrower index exceeds the supported size');
   const complete=await reconcile();if(complete)return complete;
   if(start===0n)throw Error('Aave v4 borrower shares do not reconcile with native reserve totals');
   end=start-1n;window*=2n;
  }
 }
 if(['Morpho','Lista DAO','Lido Lend'].includes(m.protocol)||m.protocol==='Spark'&&/^0x[\da-f]{64}$/i.test(m.market)){
  if(m.protocol==='Lido Lend'&&(m.network!=='ethereum'||!same(m.market,LIDO_LEND.id)))throw Error('Unknown Lido Lend market');
  const core=m.protocol==='Lido Lend'?LIDO_LEND.core:m.protocol==='Lista DAO'?listaDeployments[m.network]?.core:networks[m.network].morphoBlue;if(!core)throw Error('Missing market deployment');
  const {params,state}=await accruedMorphoMarket(client,core,m.market as `0x${string}`,block);
  if(!same(params.loanToken,m.borrowAsset.address)||!same(params.collateralToken,m.supplyAsset.address))throw Error('Market token mismatch');
  if(state.totalBorrowShares===0n)return finish([]);
  let users:string[]=[];
  if(options.morphoUsers&&!['Lista DAO','Lido Lend'].includes(m.protocol))try{users=await options.morphoUsers(m.network,m.market);}catch{}
  if(!users.length&&!['Lista DAO','Lido Lend'].includes(m.protocol))try{
   const chainId=networks[m.network].id,{rows,complete}=await morphoApi().list(`/v0/blue/markets/${chainId}:${m.market}/borrow-positions`,{limit:1000},{maxPages:50});
   if(!complete)throw Error('Incomplete borrower list');
   users=rows.map(row=>{if(row.chain_id!==chainId||typeof row.market_id!=='string'||!same(row.market_id,m.market))throw Error('Wrong market');return morphoAddress(row.borrower_address);});
  }catch{users=[];}
  const positions=async(addresses:string[])=>batch(client,addresses.map(user=>({address:core,abi:morphoCoreAbi,functionName:'position',args:[m.market,user]})),block);
  let unique=[...new Set(users.map(a=>a.toLowerCase()))],states=await positions(unique);
  if(states.reduce((s:bigint,r:any)=>s+r.borrowShares,0n)!==state.totalBorrowShares&&options.morphoMoreUsers){
   progress('Reconciling native market debt against additional known borrower identities');
   const more=await options.morphoMoreUsers();unique=[...new Set([...unique,...more.map(a=>a.toLowerCase())])];states=await positions(unique);
  }
  if(states.reduce((s:bigint,r:any)=>s+r.borrowShares,0n)!==state.totalBorrowShares){
   if(options.hintsOnly)throw Error('Available borrower identities do not reconcile complete native market debt.');
   const logs=await borrowerLogs(client,core,parseAbiItem('event Borrow(bytes32 indexed id,address caller,address indexed onBehalf,address indexed receiver,uint256 assets,uint256 shares)'),block,{id:m.market},progress,signal);unique=[...new Set(logs.map(l=>String(l.args.onBehalf).toLowerCase()))];states=await positions(unique);
   if(states.reduce((s:bigint,r:any)=>s+r.borrowShares,0n)!==state.totalBorrowShares)throw Error('Borrower index is incomplete at this block.');
  }
  return finish(unique.map((user,i)=>({address:user,account:user,rawBorrowed:(states[i].borrowShares*(state.totalBorrowAssets+1n)+state.totalBorrowShares+999999n)/(state.totalBorrowShares+1000000n),positionId:`${m.protocol==='Lido Lend'?'lido-lend':m.protocol==='Lista DAO'?'lista':'morpho'}-market-${m.market}`})));
 }
 if(options.inventory&&m.protocol==='Euler'){progress('Checking native vault debt total');if(await read(market,'totalBorrows')===0n)return finish([]);}
 if(m.protocol==='Fluid'){
  // Fluid's factory NFT IDs are monotonically minted. Current packed token
  // configurations identify the vault, so no archive/log indexer is needed.
  const resolver=networks[m.network].fluid.vault;
  progress('Reading the Fluid registry and vault');
  const [countRaw,vault]=await Promise.all([read(resolver,'totalPositions'),client.readContract({address:resolver,abi:fluidMarketAbi,functionName:'getVaultEntireData',args:[market],blockNumber:block})]);
  const count=Number(countRaw);if(!Number.isSafeInteger(count)||count>200000)throw Error('Fluid position registry is too large');
  const ids:string[]=[];
  for(let start=1;start<=count;start+=200){if(signal.aborted)throw Error('Fluid indexing timed out');progress(`Scanning Fluid NFT registry: ${start} / ${count}`);const slice=Array.from({length:Math.min(200,count-start+1)},(_,i)=>start+i),configs=await batch(client,slice.map(id=>call(resolver,'getTokenConfig',[BigInt(id)])),block);configs.forEach((config,i)=>{if(((config>>192n)&0xffffffffn)===vault.constantVariables.vaultId)ids.push(String(slice[i]));});}
  const rows:any[]=[];
  for(let i=0;i<ids.length;i+=10){progress(`Reading Fluid positions: ${i} / ${ids.length}`);rows.push(...await batch(client,ids.slice(i,i+10).map(id=>({address:resolver,abi:vaultResolverAbi,functionName:'positionByNftId',args:[BigInt(id)]})),block));}
  return finish(rows.flatMap((r,i)=>!same(r[1].vault,market)?[]:[{address:r[0].owner,account:r[0].owner,rawBorrowed:r[0].borrow,positionId:`fluid-nft-${ids[i]}`} ]));
 }
 if(m.protocol==='Curve LlamaLend'){
  const n=Number(await read(market,'n_loans'));if(!Number.isSafeInteger(n)||n>50000)throw Error('Curve loan index is too large');
  const users:string[]=await batch(client,Array.from({length:n},(_,i)=>call(market,'loans',[BigInt(i)])),block),debts=await batch(client,users.map(user=>call(market,'debt',[user])),block);
  return finish(users.map((user,i)=>({address:user,account:user,rawBorrowed:debts[i],positionId:`curve-loan-${market}`})));
 }
 let verifiedUsers:string[]|undefined,source=market;
 let event:any,eventArgs:any,accountField='user',debtCalls:(user:string)=>any[],accept:(user:string,values:any[])=>boolean=()=>true,debtAmount:(values:any[])=>bigint=v=>v[0];
 if(onAaveV3(m.protocol)||m.protocol==='Spark'){
  const provider=aavePoolNamed(m.network,m.protocol)?.provider??networks[m.network].aaveProvider;
  const data=await read(provider,'getPoolDataProvider'),debtTokens=await read(data,'getReserveTokensAddresses',[m.borrowAsset.address]),colTokens=await read(data,'getReserveTokensAddresses',[m.supplyAsset.address]),reserve=await read(market,'getReserveData',[m.supplyAsset.address]),index=Number(reserve.id);if(!Number.isInteger(index)||index<0||index>=128)throw Error('Collateral reserve not found');
  if(options.aaveUsers)try{
   progress('Reconciling debt-token ownership index with native scaled debt totals');
   const hints=[...new Set((await options.aaveUsers(debtTokens[2],debtTokens[1],block)).map(a=>a.toLowerCase()))];
   if(hints.length>50000||hints.some(a=>!/^0x[\da-f]{40}$/.test(a)||/^0x0{40}$/.test(a)))throw Error('Invalid debt-token candidates');
   const [scaledTotal,stableTotal,scaledBalances]=await Promise.all([read(debtTokens[2],'scaledTotalSupply'),/^0x0{40}$/i.test(debtTokens[1])?0n:read(debtTokens[1],'totalSupply'),batch(client,hints.map(user=>call(debtTokens[2],'scaledBalanceOf',[user])),block)]);
   const observed=scaledBalances.reduce((sum:bigint,n:bigint)=>sum+n,0n);
   if(stableTotal!==0n||observed!==scaledTotal){progress(`Debt ownership hints did not reconcile: ${hints.length} accounts, scaled gap ${scaledTotal-observed}, stable debt ${stableTotal}`);throw Error('Debt index does not reconcile');}
   verifiedUsers=hints.filter((_,i)=>scaledBalances[i]>0n);
  }catch{ /* An unverified ownership index never replaces exhaustive history. */ }
  event=parseAbiItem('event Borrow(address indexed reserve,address user,address indexed onBehalfOf,uint256 amount,uint8 interestRateMode,uint256 borrowRate,uint16 indexed referralCode)');eventArgs={reserve:m.borrowAsset.address};accountField='onBehalfOf';
  const hasStable=!/^0x0{40}$/i.test(debtTokens[1]),shift=hasStable?1:0;
  debtCalls=user=>[...(hasStable?[call(debtTokens[1],'balanceOf',[user])]:[]),call(debtTokens[2],'balanceOf',[user]),call(colTokens[0],'balanceOf',[user]),call(market,'getUserConfiguration',[user]),call(market,'getUserEMode',[user])];
  debtAmount=v=>hasStable?v[0]+v[1]:v[0];
  accept=(_,v)=>v[1+shift]>0n&&((v[2+shift].data>>BigInt(index*2+1))&1n)===1n&&(options.anyAaveMode||BigInt(v[3+shift])===BigInt(m.modelledMode?.id??m.borrowingMode?.id??0));
 }else if(m.protocol==='Compound'){
  event=parseAbiItem('event Withdraw(address indexed src,address indexed to,uint256 amount)');accountField='src';debtCalls=user=>[call(market,'borrowBalanceOf',[user]),call(market,'collateralBalanceOf',[user,m.supplyAsset.address])];accept=(_,v)=>v[1]>0n;
 }else if(m.protocol==='Euler'){
  if(!m.collateralVault)throw Error('Missing Euler collateral vault');const evc=eulerDeployments[m.network]!.evc;
  event=parseAbiItem('event Borrow(address indexed account,uint256 assets)');accountField='account';debtCalls=user=>[call(market,'debtOf',[user]),call(m.collateralVault!.address,'balanceOf',[user]),call(evc,'getCollaterals',[user]),call(evc,'getAccountOwner',[user])];accept=(_,v)=>v[1]>0n&&v[2].some((a:string)=>same(a,m.collateralVault!.address));
 }else if(ctokenProtocols.includes(borrowerProtocolId(m.protocol,m.network)??'')){
  // The route names the two markets and, at Venus, the group of similar coins that the limit is for.
  const [pledged,lent,mode]=(m.route??'').split(':');if(![pledged,lent].every(a=>/^0x[\da-f]{40}$/i.test(a??'')))throw Error('Missing collateral and loan markets');
  source=addr(lent!);event=parseAbiItem('event Borrow(address borrower,uint256 borrowAmount,uint256 accountBorrows,uint256 totalBorrows)');accountField='borrower';
  debtCalls=user=>[{address:lent,abi:ctokenAbi,functionName:'getAccountSnapshot',args:[user]},{address:pledged,abi:ctokenAbi,functionName:'getAccountSnapshot',args:[user]},{address:market,abi:ctokenAbi,functionName:'getAssetsIn',args:[user]},...(mode?[{address:market,abi:ctokenAbi,functionName:'userPoolId',args:[user]}]:[])];
  debtAmount=v=>v[0][2];accept=(_,v)=>v[1][1]>0n&&v[2].some((a:string)=>same(a,pledged!))&&(!mode||String(v[3])===mode);
 }else throw Error('This protocol has no verified market borrower index.');
 if(options.hintsOnly&&!verifiedUsers)throw Error('Available borrower identities do not reconcile complete native market debt.');
 const logs=verifiedUsers?[]:await borrowerLogs(client,source,event,block,eventArgs,progress,signal),users=verifiedUsers??[...new Set(logs.map(l=>String(l.args[accountField]).toLowerCase()))],out:BorrowerCandidate[]=[];
 for(let i=0;i<users.length;i+=20){if(signal.aborted)throw Error('Borrower indexing timed out');progress(`Reading borrower balances: ${i} / ${users.length}`);const chunk=users.slice(i,i+20),width=debtCalls(chunk[0]).length,values=await batch(client,chunk.flatMap(debtCalls),block);
  chunk.forEach((user,j)=>{const v=values.slice(j*width,(j+1)*width);if(!accept(user,v))return;const rawBorrowed=debtAmount(v);const owner=m.protocol==='Euler'&&v[3]&&!/^0x0{40}$/i.test(v[3])?v[3]:user;out.push({address:owner,account:user,rawBorrowed, ...(m.protocol==='Euler'?{positionId:`euler-${user}-${market}`}:{})});});
 }
 return finish(out);
}
