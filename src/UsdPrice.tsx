import type { UsdPriceSource } from './types';
import { networkNames, networkExplorers } from './networks';
export function UsdPrice({ value, source }: { value: number | null; source?: UsdPriceSource }) {
  const price=value===null?'—':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:source&&value<2?8:2}).format(value);
  if(source?.kind==='market'||source?.kind==='lender')return <><span>{price}</span><small className="usd-price-source" title={source.kind==='market'?'What the coin costs on the market now. The same price counts at every lender.':'No market price is known. The same price counts at every lender.'}>{source.kind==='market'?'Market price':`Price of ${source.description}`}</small></>;
  return <><span>{price}</span>{source && <small className="usd-price-source"><a href={`${networkExplorers[networkNames[source.network]]}/address/${source.address}`} target="_blank" rel="noreferrer" title={`${source.description}${source.updatedAt?` · Updated ${new Date(source.updatedAt).toLocaleString()}`:''}${source.quoteFeed?' · Converted through a second Chainlink feed':''}`}>
    {source.kind==='robinhood'?'Robinhood stock price':`Chainlink · ${networkNames[source.network]}`}{source.status==='unavailable'?' · unavailable':''} ↗
  </a></small>}</>;
}
