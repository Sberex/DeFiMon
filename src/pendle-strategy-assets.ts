import { networkNames, networkOrder } from './networks';
import { pendleChainIds } from './pendle-safety';
import type { NetworkId } from './types';
export interface PendlePtStrategyAsset {
  id: string; label: string; category: 'Pendle PT'; network: NetworkId; chainId: number; address: string; symbol: string; expiry: string;
}
export const pendlePtStrategyId = (chainId: number, address: string) => `pendle-pt:${chainId}:${address.toLowerCase()}`;
export function activePendlePtAssets(assets: PendlePtStrategyAsset[], now = Date.now()) {
  return assets.filter(a => Date.parse(a.expiry) > now);
}
/** Registry relationships only: APYs are deliberately not part of a selector choice. */
export function pendlePtStrategyAssets(file: { markets: { chainId:number;pt:{address:string;symbol:string;proName?:string};expiry:string }[]; pairs: { chainId:number;pt:{address:string;symbol:string;proName?:string};expiry:string }[] }): PendlePtStrategyAsset[] {
  const choices = new Map<string,PendlePtStrategyAsset>();
  for(const pair of [...file.markets,...file.pairs]) {
    const network=networkOrder.find(n=>pendleChainIds[n]===pair.chainId);
    if(!network||!/^0x[\da-f]{40}$/i.test(pair.pt.address)||/^0x0{40}$/i.test(pair.pt.address)||!Number.isFinite(Date.parse(pair.expiry)))continue;
    const address=pair.pt.address.toLowerCase(),id=pendlePtStrategyId(pair.chainId,address),name=pair.pt.proName??pair.pt.symbol;
    const label=`${/^PT(?:[-\s]|$)/i.test(name)?name:`PT ${name}`} · ${networkNames[network]} · ${pair.expiry.slice(0,10)} · ${address.slice(0,8)}…${address.slice(-4)}`;
    choices.set(id,{id,label,category:'Pendle PT',network,chainId:pair.chainId,address,symbol:pair.pt.symbol,expiry:pair.expiry});
  }
  return [...choices.values()].sort((a,b)=>a.label.localeCompare(b.label));
}
export function isPendlePtStrategyAsset(value: unknown): value is PendlePtStrategyAsset {
  const a=value as PendlePtStrategyAsset;
  return !!a&&networkOrder.includes(a.network)&&a.chainId===pendleChainIds[a.network]&&typeof a.address==='string'&&/^0x[\da-f]{40}$/.test(a.address)&&!/^0x0{40}$/.test(a.address)&&a.id===pendlePtStrategyId(a.chainId,a.address)&&a.category==='Pendle PT'&&typeof a.label==='string'&&a.label.length<=400&&typeof a.symbol==='string'&&Number.isFinite(Date.parse(a.expiry));
}
