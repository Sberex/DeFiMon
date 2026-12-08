import 'dotenv/config';
import {writeFile,mkdir,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {isAddress,zeroAddress,parseAbi,encodeAbiParameters,parseAbiParameters,keccak256,formatUnits,type Address,type Hex} from 'viem';
import {EnvHttpProxyAgent,setGlobalDispatcher} from 'undici';
import {createMorphoQuery} from '../server/morpho-api.js';
import {makeClient} from '../server/rpc.js';
import {morphoCoreAbi} from '../server/abis/morpho.js';
import {networks} from '../server/networks.js';
import {networkNames,networkExplorers} from '../src/networks.js';
import type {NetworkId} from '../src/types.js';
import {walletPrices} from '../server/wallet-prices.js';
const endpoint='https://api.morpho.org/graphql',threshold=1000;
const tokenAbi=parseAbi(['function decimals() view returns(uint8)','function name() view returns(string)','function symbol() view returns(string)']);
const oracleAbi=parseAbi(['function price() view returns(uint256)','function BASE_FEED_1() view returns(address)','function BASE_FEED_2() view returns(address)','function QUOTE_FEED_1() view returns(address)','function QUOTE_FEED_2() view returns(address)','function BASE_VAULT() view returns(address)','function QUOTE_VAULT() view returns(address)']);
const validAddress=(v:unknown):v is Address=>typeof v==='string'&&isAddress(v,{strict:false});
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export function configuredContracts(config:Record<string,unknown>,network:NetworkId){return new Set(Object.values(config).flatMap(v=>{const a=(v as Record<string,unknown>)?.[network];return validAddress(a)?[a.toLowerCase()]:[];}));}
export const configuredEthereumContracts=(config:Record<string,unknown>)=>configuredContracts(config,'ethereum');
export function qualifyingLiquidity(raw:bigint,decimals:number,price:unknown){if(raw<0n||!Number.isInteger(decimals)||decimals<0||decimals>36||typeof price!=='number'||!Number.isFinite(price)||price<=0)return null;const amount=Number(formatUnits(raw,decimals)),usd=amount*price;return Number.isFinite(usd)?{rawAmount:String(raw),amount,usd,qualifies:usd>threshold}:null;}
type Asset={address:Address;name:string;symbol:string;decimals:number;price?:{usd?:number}};
type Row={marketId:Hex;collateralAsset:Asset|null;loanAsset:Asset;oracle:{address:Address}|null;state:{liquidityAssetsUsd:number|null};priceCollectedAt?:string};
type Call={address:Address;abi:readonly any[];functionName:string;args?:readonly unknown[]};
export function verifyIndexedMarket(row:Pick<Row,'marketId'|'collateralAsset'|'loanAsset'|'oracle'>,params:{loanToken:Address;collateralToken:Address;oracle:Address;irm:Address;lltv:bigint}){
 const hash=keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'),[params.loanToken,params.collateralToken,params.oracle,params.irm,params.lltv]));
 if(!same(hash,row.marketId)||!row.collateralAsset||!same(params.collateralToken,row.collateralAsset.address)||!same(params.loanToken,row.loanAsset.address)||(row.oracle&&!same(params.oracle,row.oracle.address)))throw Error('Market identity mismatch between Morpho index and core contract');
 // A missing API oracle is allowed only because the verified ID commits to the actual on-chain oracle.
 return params.oracle;
}
export async function discoverMissingCollateral(network:NetworkId='ethereum',options:{writeReport?:boolean}={}){
 const chain=networkNames[network],chainId=networks[network].id,coreAddress=networks[network].morphoBlue,explorer=networkExplorers[chain];
 if(!coreAddress)throw Error('No configured Morpho deployment for this chain');
 if(process.env.HTTPS_PROXY||process.env.HTTP_PROXY)setGlobalDispatcher(new EnvHttpProxyAgent());
 const startedAt=new Date().toISOString(),warnings=new Set<string>(),query=createMorphoQuery(fetch,network,warnings);
 // Fetch origin/main before running. Compare against its exact config bytes,
 // rather than an older checkout or cross-chain ticker/name matches.
 const configBytes=execFileSync('git',['show','origin/main:config/token-matches.json']),config=JSON.parse(configBytes.toString()),configured=configuredContracts(config,network);
 const revision=execFileSync('git',['rev-parse','origin/main'],{encoding:'utf8'}).trim();
 async function pages(idsOnly=false){
  const rows:Row[]=[],seen=new Set<string>();let total=-1;
  for(let skip=0;;skip+=100){
   const fields=idsOnly?'marketId':'marketId collateralAsset{address name symbol decimals} loanAsset{address name symbol decimals price{usd}} oracle{address} state{liquidityAssetsUsd}';
   const data:any=await query(`query MissingCollateral {markets(first:100,skip:${skip},orderBy:UniqueKey,orderDirection:Desc,where:{chainId_in:[${chainId}]}){items{${fields}} pageInfo{count countTotal skip limit}}}`,{});
   const connection=data.markets,info=connection?.pageInfo;
   if(!info||!Array.isArray(connection.items)||info.skip!==skip||info.count!==connection.items.length||!Number.isSafeInteger(info.countTotal)||info.countTotal<0||info.countTotal>100000)throw Error('Invalid market pagination');
   if(total===-1)total=info.countTotal;
   if(total!==info.countTotal||connection.items.length!==Math.min(100,total-skip))throw Error('Market catalog changed during pagination; retry the scan.');
   for(const row of connection.items){if(!/^0x[\da-f]{64}$/i.test(row.marketId)||seen.has(row.marketId.toLowerCase()))throw Error('Duplicate or invalid Morpho market ID');seen.add(row.marketId.toLowerCase());rows.push({...row,priceCollectedAt:new Date().toISOString()});}
   if(rows.length===total)return rows;
  }
 }
 const rows=await pages(),ids=await pages(true);
 if(rows.length!==ids.length||rows.some((r,i)=>!same(r.marketId,ids[i].marketId)))throw Error('Market IDs changed during the complete pagination check; retry.');
 const candidates=rows.filter(r=>r.collateralAsset&&validAddress(r.collateralAsset.address)&&!same(r.collateralAsset.address,zeroAddress)&&!configured.has(r.collateralAsset.address.toLowerCase()));
 console.log(`Scanned ${rows.length} markets with a second complete pagination check. ${candidates.length} markets have unconfigured collateral contracts.`);
 const client=makeClient(network);if(await client.getChainId()!==chainId)throw Error('Wrong source chain');
 const block=await client.getBlockNumber(),snapshot=await client.getBlock({blockNumber:block});
 async function batch(calls:Call[]){
  const output:any[]=[];
  for(let start=0;start<calls.length;start+=80){
   const chunk=calls.slice(start,start+80);let result:any[];
   try{result=await client.multicall({contracts:chunk as any,allowFailure:true,blockNumber:block,batchSize:8192}) as any[];}catch{result=await client.multicall({contracts:chunk as any,allowFailure:true,blockNumber:block,batchSize:2048}) as any[];}
   if(result.length!==chunk.length)throw Error('Incomplete on-chain batch');
   const failed=result.flatMap((r,i)=>r.status==='success'?[]:[i]);
   if(failed.length){const retry=await client.multicall({contracts:failed.map(i=>chunk[i]) as any,allowFailure:true,blockNumber:block,batchSize:2048}) as any[];if(retry.length!==failed.length)throw Error('Incomplete retry batch');retry.forEach((r,i)=>{result[failed[i]]=r;});}
   output.push(...result);
  }
  return output;
 }
 const core=await batch(candidates.flatMap(r=>[{address:coreAddress,abi:morphoCoreAbi,functionName:'idToMarketParams',args:[r.marketId]},{address:coreAddress,abi:morphoCoreAbi,functionName:'market',args:[r.marketId]}]));
 const loans=[...new Map(candidates.map(r=>[r.loanAsset.address.toLowerCase(),r.loanAsset])).values()];
 const precisions=await batch(loans.map(a=>({address:a.address,abi:tokenAbi,functionName:'decimals'})));
 const decimals=new Map(loans.map((a,i)=>[a.address.toLowerCase(),precisions[i].status==='success'?precisions[i].result:null]));
 const unquotedLoans=loans.filter(a=>!(typeof a.price?.usd==='number'&&Number.isFinite(a.price.usd)&&a.price.usd>0)&&Number.isInteger(decimals.get(a.address.toLowerCase()))).map(a=>({address:a.address,decimals:decimals.get(a.address.toLowerCase()) as number}));
 const fallbackPrices=unquotedLoans.length?await walletPrices(client,network,block,unquotedLoans):new Map<string,number>();
 const fallbackPriceCollectedAt=new Date().toISOString();
 const unknown:any[]=[],qualified:any[]=[];let verified=0,unknownPrices=0,zeroCashMarkets=0;
 for(let i=0;i<candidates.length;i++){
  const r=candidates[i],p=core[i*2],s=core[i*2+1];
  if(p.status!=='success'||s.status!=='success')throw Error(`Could not verify market ${r.marketId}. No partial report written.`);
  const params=p.result,state=s.result;
  verifyIndexedMarket(r,params);
  if(typeof state.totalSupplyAssets!=='bigint'||typeof state.totalBorrowAssets!=='bigint')throw Error('Invalid market accounting');verified++;
  const d=decimals.get(params.loanToken.toLowerCase());
  const supply=state.totalSupplyAssets as bigint,borrow=state.totalBorrowAssets as bigint;
  const cash=supply>=borrow?supply-borrow:0n;
  if(cash===0n){zeroCashMarkets++;continue;}
  const apiPrice=r.loanAsset.price?.usd,apiPriced=typeof apiPrice==='number'&&Number.isFinite(apiPrice)&&apiPrice>0;
  const loanPrice=apiPriced?apiPrice:fallbackPrices.get(params.loanToken.toLowerCase());
  const loanPriceSource=apiPriced?'Morpho API Asset.price.usd':`DeFiMon walletPrices: verified ${chain} Aave/Chainlink or timestamped DefiLlama token quote`;
  const liquidity=d===r.loanAsset.decimals?qualifyingLiquidity(cash,d,loanPrice):null;
  if(!liquidity){unknownPrices++;unknown.push({marketId:r.marketId,collateralAddress:params.collateralToken,loanAssetAddress:params.loanToken,loanAssetName:r.loanAsset.name,loanAssetSymbol:r.loanAsset.symbol,loanAssetDecimals:d,availableLiquidityRaw:String(cash),reason:'Loan-token USD quote or verified decimal units unavailable; USD threshold could not be evaluated.'});continue;}
  if(!liquidity.qualifies)continue;
  qualified.push({row:r,params,liquidity:{rawAmount:liquidity.rawAmount,amount:liquidity.amount,usd:liquidity.usd},loanPriceUsd:loanPrice,loanPriceSource,loanPriceCollectedAt:apiPriced?r.priceCollectedAt:fallbackPriceCollectedAt});
 }
 console.log(`Verified ${verified} market identities and liquidity balances at block ${block}. ${qualified.length} unconfigured-collateral markets exceed $1,000.`);
 const assets=[...new Map(qualified.map(q=>[q.params.collateralToken.toLowerCase(),q.row.collateralAsset as Asset])).values()];
 const metadata=await batch(assets.flatMap(a=>['name','symbol','decimals'].map(functionName=>({address:a.address,abi:tokenAbi,functionName}))));
 const oracles=[...new Set<string>(qualified.map(q=>q.params.oracle.toLowerCase()))] as Address[];
 const functions=['price','BASE_FEED_1','BASE_FEED_2','QUOTE_FEED_1','QUOTE_FEED_2','BASE_VAULT','QUOTE_VAULT'] as const;
 const observations=await batch(oracles.flatMap(a=>functions.map(functionName=>({address:a,abi:oracleAbi,functionName}))));
 const oracleRefs=new Map(oracles.map((a,i)=>{
  const output:any={address:a,explorerUrl:`${explorer}/address/${a}#readContract`,kind:'Morpho collateral/loan market oracle',status:observations[i*functions.length].status==='success'?observations[i*functions.length].result>0n?'positive':'zero':'priceUnavailable',priceRaw:observations[i*functions.length].status==='success'?String(observations[i*functions.length].result):null,components:{}};
  for(let k=1;k<functions.length;k++){const o=observations[i*functions.length+k];if(o.status==='success'&&validAddress(o.result))output.components[functions[k]]={address:o.result.toLowerCase(),explorerUrl:`${explorer}/address/${o.result}#readContract`,isZeroAddress:same(o.result,zeroAddress)};}
  if(!Object.keys(output.components).length)output.componentNote='Standard Morpho oracle component getters are not exposed; no feed attribution is inferred.';
  return [a.toLowerCase(),output];
 }));
 const records=assets.map((a,i)=>{
  const [name,symbol,precision]=metadata.slice(i*3,i*3+3);const nameVerified=name.status==='success'&&typeof name.result==='string',symbolVerified=symbol.status==='success'&&typeof symbol.result==='string',d=precision.status==='success'&&Number.isInteger(precision.result)&&precision.result>=0&&precision.result<=36?precision.result:null;
  return {name:nameVerified?name.result:a.name,symbol:symbolVerified?symbol.result:a.symbol,network,chain,chainId,address:a.address.toLowerCase(),decimals:d,metadataSource:nameVerified&&symbolVerified?'On-chain ERC20 metadata':'Morpho API fallback for unreadable name/symbol',configMatch:`No matching ${chain} contract address in token-matches.json`,markets:qualified.filter(q=>same(q.params.collateralToken,a.address)).map(q=>({morphoMarketId:q.row.marketId,marketUrl:`https://app.morpho.org/${network}/market/${q.row.marketId}`,loanAsset:{name:q.row.loanAsset.name,symbol:q.row.loanAsset.symbol,address:q.params.loanToken.toLowerCase(),decimals:q.row.loanAsset.decimals,usdPrice:q.loanPriceUsd,priceSource:q.loanPriceSource,priceCollectedAt:q.loanPriceCollectedAt},availableLiquidity:q.liquidity,lltv:Number(q.params.lltv)/1e18,priceOracle:{...oracleRefs.get(q.params.oracle.toLowerCase()),quoteAssetAddress:q.params.loanToken.toLowerCase(),scaleExponent:d===null?null:36+q.row.loanAsset.decimals-d}})).sort((a,b)=>b.availableLiquidity.usd-a.availableLiquidity.usd)};
 }).sort((a,b)=>a.symbol.localeCompare(b.symbol)||a.address.localeCompare(b.address));
 const report={schemaVersion:1,generatedAt:new Date().toISOString(),scanStartedAt:startedAt,network,chain,chainId,scope:`All ${chain} Morpho Blue markets returned by the public index, without listed/active/asset filters. Vaults are not collateralized borrowing markets and are outside this scan.`,sources:{markets:endpoint,config:'https://github.com/Sberex/DeFiMon/blob/main/config/token-matches.json',configRevision:revision,configSha256:createHash('sha256').update(configBytes).digest('hex'),morphoBlue:coreAddress,snapshotBlock:String(block),snapshotBlockHash:snapshot.hash,snapshotTimestamp:Number(snapshot.timestamp)},criteria:{availableLiquidityUsdGreaterThan:threshold,availableLiquidityDefinition:'On-chain totalSupplyAssets minus totalBorrowAssets, in loan-token units, multiplied by an observed loan-token USD quote from Morpho, with verified Aave/Chainlink or timestamped DefiLlama fallback when unavailable. Collateral TVL is not available borrowing liquidity.',configComparison:`Exact ${chain} contract address, case-insensitive, across every token group and category; names and symbols are not matches.`},summary:{indexedMarketsScanned:rows.length,fullPaginationVerified:true,configuredContracts:configured.size,marketsWithUnconfiguredCollateral:candidates.length,unconfiguredMarketsVerifiedOnChain:verified,qualifyingMarkets:qualified.length,uniqueUnconfiguredAssets:records.length,excludedZeroCashMarkets:zeroCashMarkets,unknownUsdLiquidityMarkets:unknownPrices},notes:['Oracle references are the actual oracles bound to each market by Morpho core at the snapshot block. Their prices relate collateral to the loan token, not necessarily to USD.','Exposed BASE_FEED/BASE_VAULT references identify collateral-side components; QUOTE_FEED/QUOTE_VAULT references identify loan-side components. They are references, not independently verified intrinsic-APR oracles.','USD quotes prefer Morpho’s API observations collected during pagination; missing quotes use DeFiMon walletPrices with verified Aave/Chainlink or fresh timestamped DefiLlama token quotes. No stablecoin peg is assumed. Morpho does not expose a price observation timestamp in the selected fields.','Market identities and cash liquidity are checked on-chain at one block. The index may lag newly created markets; the scan does not enumerate historical CreateMarket logs.','token-matches.json is not changed by this report.'],assets:records,marketsWithUnknownUsdLiquidity:unknown,warnings:[...warnings]};
 if(options.writeReport!==false){await mkdir('analysis',{recursive:true});const path=`analysis/morpho-${network}-missing-collateral.json`;await writeFile(path+'.tmp',JSON.stringify(report,null,2)+'\n');await rename(path+'.tmp',path);console.log(`Saved ${path}`);}
 console.log(chain,JSON.stringify(report.summary));return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){discoverMissingCollateral().catch(()=>{console.error('The complete Morpho collateral scan failed verification. No partial report was written. Check the Ethereum provider and Morpho index, then retry.');process.exitCode=1;});}
