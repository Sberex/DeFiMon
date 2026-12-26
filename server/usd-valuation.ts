import type { NetworkId, Position, ProtocolResult, WalletBalances, MerklRewards } from '../src/types.js';
import { portfolioNetwork } from '../src/networks.js';
import type { OracleQuote, PriceContext } from './price-oracles.js';
import { healthAtMarket } from '../src/market-health.js';
import type { MarketPriceReader } from './market-prices.js';
import { preferredUsdPrices } from './robinhood-stocks.js';
const value = (amount: number | null, price: number | null): number | null => amount === 0 ? 0 : amount === null || price === null || !Number.isFinite(amount * price) ? null : amount * price;
const sum = (values: (number | null)[]) => values.some(v=>v===null) ? null : values.reduce<number>((s,v)=>s+v!,0);
export type UsdPriceReader = (network: NetworkId, addresses: string[], context?: PriceContext) => Promise<Map<string,OracleQuote>>;
/** Turns the prices of a lender that counts in another asset into USD. Without that asset's USD price they are unknown, never the bare number. */
function inUsd(position: Position, quotes: Map<string,OracleQuote>): Position {
  const {priceUnit,...rest}=position;
  if(!priceUnit)return position;
  const unitUsd=quotes.get(priceUnit.toLowerCase())?.priceUsd??null, convert=(n:number|null)=>value(n,unitUsd);
  return {...rest,suppliedUsd:convert(rest.suppliedUsd),debtUsd:convert(rest.debtUsd),assets:rest.assets.map(a=>({...a,priceUsd:convert(a.priceUsd),liquidationPriceUsd:convert(a.liquidationPriceUsd)}))};
}
/**
 * One coin has one price in one check, at every lender (Manifest rule 91): the price source that DeFiMon has for it, else the
 * market. Where neither has one, the lender with the most of the coin gives the price for all, so two of them never differ.
 */
function onePrice(protocols: ProtocolResult[], quotes: Map<string,OracleQuote>, market: Awaited<ReturnType<MarketPriceReader>>, network: NetworkId): void {
  const largest=new Map<string,{usd:number;priceUsd:number;name:string;prices:Set<number>}>();
  for(const protocol of protocols)for(const position of protocol.positions)for(const a of position.assets){
    const key=a.address.toLowerCase(), usd=(a.supplied+a.borrowed)*(a.priceUsd??0);
    if(quotes.has(key)||!(usd>0))continue;
    const seen=largest.get(key), prices=(seen?.prices??new Set()).add(a.priceUsd!);
    largest.set(key,seen&&seen.usd>=usd?seen:{usd,priceUsd:a.priceUsd!,name:protocol.name,prices});
  }
  for(const [address,quote] of market)if(!quotes.has(address))quotes.set(address,quote);
  for(const [address,{priceUsd,name,prices}] of largest)if(!quotes.has(address)&&prices.size>1)quotes.set(address,{priceUsd,source:{kind:'lender',network,address,description:name,blockNumber:null,updatedAt:null,status:'ok'}});
}
export async function applyProtocolUsdPrices(own: ProtocolResult[], network: NetworkId, context?: PriceContext, read: UsdPriceReader = preferredUsdPrices, readMarket?: MarketPriceReader): Promise<ProtocolResult[]> {
  const waiting=own.flatMap(p=>(p.rewards??[]).filter(r=>r.owed>0).map(r=>r.address));
  const held=[...own.flatMap(p=>p.positions.flatMap(p=>p.assets.filter(a=>a.supplied>0||a.borrowed>0).map(a=>a.address))),...waiting];
  const [configured,market] = await Promise.all([read(network,[...own.flatMap(p=>p.positions.flatMap(p=>p.assets.map(a=>a.address))),...waiting],context),readMarket&&held.length?readMarket(network,held).catch(()=>new Map()) as ReturnType<MarketPriceReader>:new Map()]), quotes=new Map(configured);
  const protocols=own.map(protocol=>({...protocol,positions:protocol.positions.map(p=>inUsd(p,new Map([...market,...configured])))}));
  onePrice(protocols,quotes,market,network);
  return protocols.map(protocol=>{
    let incomplete=false;
    const positions=protocol.positions.map(position=>{
      if (!position.assets.some(a=>quotes.has(a.address.toLowerCase()))) return position;
      const assets=position.assets.map(a=>{
        const q=quotes.get(a.address.toLowerCase());
        if(!q)return {...a,protocolPriceUsd:a.protocolPriceUsd === undefined?a.priceUsd:a.protocolPriceUsd};
        if(q.priceUsd===null&&(a.supplied>0||a.borrowed>0))incomplete=true;
        return {...a,protocolPriceUsd:a.protocolPriceUsd === undefined?a.priceUsd:a.protocolPriceUsd,priceUsd:q.priceUsd,usdPriceSource:q.source};
      });
      // Unknown/empty position placeholders stay unknown; balances are never manufactured.
      const suppliedUsd=position.covered?.part===null?null:assets.some(a=>a.supplied>0&&quotes.has(a.address.toLowerCase()))?sum(assets.map(a=>value(a.supplied,a.priceUsd))):position.suppliedUsd;
      const debtUsd=assets.some(a=>a.borrowed>0&&quotes.has(a.address.toLowerCase()))?sum(assets.map(a=>value(a.borrowed,a.priceUsd))):position.debtUsd;
      const collateralValueUsd=position.collateralValueUsd===undefined?undefined:sum(assets.filter(a=>a.collateral).map(a=>value(a.collateralSupplied??a.supplied,a.priceUsd)));
      const underlying=assets[0];
      const marketHealth=debtUsd?healthAtMarket({...position,assets},address=>market.get(address.toLowerCase())?.priceUsd):null;
      return {...position,...(marketHealth?{marketHealth}:{}),assets,suppliedUsd,debtUsd,protocolDebtUsd:position.protocolDebtUsd===undefined?position.debtUsd:position.protocolDebtUsd,...(collateralValueUsd!==undefined?{collateralValueUsd}:{}),...(position.vault&&underlying?{vault:{...position.vault,totalAssetsUsd:value(position.vault.totalAssets,underlying.priceUsd)}}:{})};
    });
    const rewards=protocol.rewards?.map(r=>({...r,priceUsd:quotes.get(r.address.toLowerCase())?.priceUsd??r.priceUsd}));
    return {...protocol,positions,...(rewards?{rewards}:{}),...(incomplete?{status:protocol.status==='ok'?'partial' as const:protocol.status,message:[protocol.message,'Some configured Chainlink or Robinhood USD prices could not be verified. Token balances and protocol-oracle risk remain available; missing USD values are excluded.'].filter(Boolean).join(' ')}:{})};
  });
}
/** For the wallet's own coins: DeFiMon's price sources, and for all other coins the price they have at the lenders. */
export const sameAsLenders = (protocols: ProtocolResult[], read: UsdPriceReader = preferredUsdPrices): UsdPriceReader => async (network,addresses,context) => {
  const quotes=new Map(await read(network,addresses,context)), asked=new Set(addresses.map(a=>a.toLowerCase()));
  for(const protocol of protocols)for(const position of protocol.positions)for(const a of position.assets){
    const key=a.address.toLowerCase();
    if(asked.has(key)&&!quotes.has(key)&&a.priceUsd!==null&&a.priceUsd>0)quotes.set(key,{priceUsd:a.priceUsd,source:a.usdPriceSource??{kind:'lender',network,address:key,description:protocol.name,blockNumber:null,updatedAt:null,status:'ok'}});
  }
  return quotes;
};
export async function applyWalletUsdPrices(wallet: WalletBalances, network: NetworkId, context?: PriceContext, read: UsdPriceReader = preferredUsdPrices): Promise<WalletBalances> {
  const quotes=await read(network,wallet.tokens.map(t=>t.address),context);
  if(!quotes.size)return wallet;
  let incomplete=false,tableIncomplete=false;
  const tokens=wallet.tokens.map(t=>{
    const q=quotes.get(t.address.toLowerCase());if(!q)return t;
    const valueUsd=value(t.balance,q.priceUsd);
    if(valueUsd===null&&!t.excludedReason){incomplete=true;if(!t.pendle&&!t.pendleLp)tableIncomplete=true;}
    return {...t,priceUsd:q.priceUsd,valueUsd,usdPriceSource:q.source};
  });
  const counted=tokens.filter(t=>!t.excludedReason);
  return {...wallet,tokens,pricedValueUsd:counted.some(t=>t.valueUsd!==null)?counted.reduce((s,t)=>s+(t.valueUsd??0),0):wallet.status==='ok'&&!counted.length?0:null,unpricedCount:counted.filter(t=>t.valueUsd===null).length,...(incomplete?{status:wallet.status==='ok'?'partial' as const:wallet.status,message:[wallet.message,'Some configured Chainlink or Robinhood USD prices are unavailable. Unpriced holdings are excluded from USD totals.'].filter(Boolean).join(' ')}:{}),...(wallet.tokensStatus===undefined?{}:tableIncomplete?{tokensStatus:wallet.tokensStatus==='ok'?'partial' as const:wallet.tokensStatus,tokensMessage:[wallet.tokensMessage,'Some configured Chainlink or Robinhood USD prices are unavailable. Unpriced holdings are excluded from USD totals.'].filter(Boolean).join(' ')}:{})};
}
export async function applyMerklUsdPrices(rewards: MerklRewards, read: UsdPriceReader = preferredUsdPrices): Promise<MerklRewards> {
  const networks=await Promise.all(rewards.networks.map(async n=>{
    if(n.status==='error')return n;
    const quotes=await read(portfolioNetwork(n.chain),n.rewards.map(t=>t.address));
    if(!quotes.size)return n;
    const tokens=n.rewards.map(t=>{const q=quotes.get(t.address.toLowerCase());return q?{...t,priceUsd:q.priceUsd,unclaimedUsd:value(t.unclaimed,q.priceUsd),pendingUsd:value(t.pending,q.priceUsd),usdPriceSource:q.source}:t;});
    const missing=tokens.some(t=>t.unclaimedUsd===null||t.pendingUsd===null);
    return {...n,rewards:tokens,unclaimedUsd:sum(tokens.map(t=>t.unclaimedUsd)),pendingUsd:sum(tokens.map(t=>t.pendingUsd)),...(missing?{status:'partial' as const,message:[n.message,'Some configured Chainlink or Robinhood reward USD prices are unavailable. Known balances are retained.'].filter(Boolean).join(' ')}:{})};
  }));
  return {...rewards,networks,status:rewards.status==='ok'&&networks.some(n=>n.status!=='ok')?'partial':rewards.status};
}
