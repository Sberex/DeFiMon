import {expect,it,vi} from 'vitest';
import {decodeEventLog,encodeAbiParameters,encodeEventTopics,parseAbiItem} from 'viem';
import type {DiscoveryMarket} from '../src/market-discovery';
import {indexStrategyBorrowers} from '../server/strategy-borrower-index';
const setup=vi.hoisted(()=>({params:{loanToken:'0x1111111111111111111111111111111111111111',collateralToken:'0x2222222222222222222222222222222222222222',oracle:'0x3333333333333333333333333333333333333333',irm:'0x4444444444444444444444444444444444444444',lltv:900000000000000000n},state:{totalBorrowAssets:1000000000n,totalBorrowShares:1000000000n}}));
vi.mock('../server/morpho-rates',()=>({accruedMorphoMarket:async()=>setup}));
const a='0x5555555555555555555555555555555555555555',b='0x6666666666666666666666666666666666666666';
const market={network:'ethereum',protocol:'Morpho',market:'0x'+'1'.repeat(64),supplyAsset:{address:setup.params.collateralToken},borrowAsset:{address:setup.params.loanToken}} as DiscoveryMarket;
function client(logs:any[]=[]){const getLogs=vi.fn(async({event}:any)=>{expect(event.inputs.map((i:any)=>i.name)).toEqual(['id','caller','onBehalf','receiver','assets','shares']);return logs;});return {getChainId:async()=>1,getBlockNumber:async()=>100n,getBlock:async()=>({timestamp:1000n}),getBytecode:async()=> '0x1234',readContract:async({functionName}:any)=>functionName==='decimals'?6:undefined,multicall:async({contracts}:any)=>contracts.map((c:any)=>({status:'success',result:{borrowShares:c.args[1]===a?600000000n:c.args[1]===b?400000000n:0n,supplyShares:0n,collateral:1n}})),getLogs};}
it('uses fresh debt shares to prove complete ranking from historical account-identity hints without logs or API',async()=>{
 const c=client();const index=await indexStrategyBorrowers(market,()=>{},new AbortController().signal,c as any,c as any,undefined,{morphoUsers:async()=>[b,a,a]});
 expect(index.candidates.map(x=>x.address)).toEqual([a,b]);expect(c.getLogs).not.toHaveBeenCalled();
});
it('expands the identity universe and still requires complete native debt reconciliation',async()=>{
 const c=client();const index=await indexStrategyBorrowers(market,()=>{},new AbortController().signal,c as any,c as any,undefined,{morphoUsers:async()=>[a],morphoMoreUsers:async()=>[a,b]});
 expect(index.candidates).toHaveLength(2);expect(c.getLogs).not.toHaveBeenCalled();
 await expect(indexStrategyBorrowers(market,()=>{},new AbortController().signal,client() as any,client() as any,undefined,{morphoUsers:async()=>[a]})).rejects.toThrow('incomplete');
});
it('decodes the real Morpho Borrow event including indexed receiver when logs are required',async()=>{
 const event=parseAbiItem('event Borrow(bytes32 indexed id,address caller,address indexed onBehalf,address indexed receiver,uint256 assets,uint256 shares)');
 const topics=encodeEventTopics({abi:[event],eventName:'Borrow',args:{id:market.market as `0x${string}`,onBehalf:a,receiver:b}});
 const data=encodeAbiParameters([{type:'address'},{type:'uint256'},{type:'uint256'}],[a,100n,100n]);
 const decoded=decodeEventLog({abi:[event],topics:topics as any,data});expect(decoded.args.onBehalf).toBe(a);
 const c=client([{args:{onBehalf:a}},{args:{onBehalf:b}}]);
 const index=await indexStrategyBorrowers(market,()=>{},new AbortController().signal,c as any,c as any,undefined,{morphoUsers:async()=>[a]});
 expect(index.candidates).toHaveLength(2);expect(c.getLogs).toHaveBeenCalled();
});
