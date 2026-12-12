import { expect,it,vi } from 'vitest';
import { createChainlinkHistory } from '../server/chainlink-history';
import { historicalPriceAt } from '../server/uniswap/fee-history-data';
import type { PriceOracle } from '../server/price-oracle-config';
import type { ChainClient } from '../server/rpc';
const address='0x1111111111111111111111111111111111111111' as const;
const source:PriceOracle={network:'ethereum',kind:'chainlink',address,description:'TOKEN / USD',decimals:8,heartbeatSeconds:1000,baseAsset:'TOKEN',quoteAsset:'USD',label:'Test',feedPath:'token-usd',catalogUrl:'https://reference-data-directory.vercel.app/feeds-mainnet.json',identityEvidence:['test']};
const prices=[2,4,3];
function setup(s=source,oldest=100){
 const client={getChainId:async()=>1,getBlock:async()=>({number:1000n,timestamp:1000n}),readContract:async({functionName,args}:any)=>{
  if(functionName==='decimals')return 8;if(functionName==='description')return 'TOKEN / USD';
  const id=functionName==='latestRoundData'?3n:args[0],at=id===1n?BigInt(oldest):id*100n;
  return [id,BigInt(prices[Number(id)-1]*1e8),at,at,id];
 }} as unknown as ChainClient;
 const clientFor=vi.fn(()=>client);
 return {read:createChainlinkHistory({sourceFor:()=>s,clientFor}),clientFor};
}
it('uses the selected Ethereum oracle rounds at each timestamp without interpolating future answers',async()=>{
 const {read,clientFor}=setup();
 const points=(await read('base',address,150,350))!;
 expect(points.map(p=>[p.timestamp,p.price])).toEqual([[150,2],[200,4],[300,3],[350,3]]);
 expect(historicalPriceAt(points,199)).toBe(2);expect(historicalPriceAt(points,200)).toBe(4);expect(historicalPriceAt(points,250)).toBe(4);
 expect(clientFor).toHaveBeenCalledWith('ethereum');
 expect(await read('base',address,150,350)).toEqual(points);expect(clientFor).toHaveBeenCalledTimes(1);
});
it('rejects stale, incomplete or phase-crossing historical coverage instead of using a market-price fallback',async()=>{
 await expect(setup({...source,heartbeatSeconds:1}).read('base',address,150,800)).rejects.toThrow('Fresh Chainlink rounds');
 await expect(setup(source,200).read('base',address,150,350)).rejects.toThrow('phase');
 await expect(setup().read('base',address,150,1200)).rejects.toThrow('verified block');
});
it('returns undefined only when no configured Chainlink USD conversion exists',async()=>{
 const clientFor=vi.fn();const read=createChainlinkHistory({sourceFor:()=>undefined,clientFor});
 expect(await read('base',address,100,200)).toBeUndefined();expect(clientFor).not.toHaveBeenCalled();
});
