import { isAddress, type Address } from 'viem';
import { networkOrder } from '../src/networks.js';
import type { NetworkId } from '../src/types.js';
export interface PriceFeed { address: Address; description: string; decimals: number; heartbeatSeconds: number;
  /** The feed stops while the US stock market is closed (weekends and exchange holidays). */
  marketHours?: '24/5' }
export interface PriceOracle extends PriceFeed {
  network: NetworkId; kind: 'chainlink'; baseAsset: string; quoteAsset: 'USD' | 'ETH' | 'BTC' | 'USDC' | 'USDT';
  label: string; catalogUrl: string; feedPath: string; identityEvidence: string[]; quoteFeed?: PriceFeed;
}
const feedValid = (f: PriceFeed) => f && isAddress(f.address, { strict: false }) && !/^0x0{40}$/i.test(f.address) && typeof f.description === 'string' && f.description.length > 0 && f.description.length <= 300 && Number.isInteger(f.decimals) && f.decimals >= 0 && f.decimals <= 36 && Number.isInteger(f.heartbeatSeconds) && f.heartbeatSeconds > 0 && f.heartbeatSeconds <= 7 * 86400 && (f.marketHours === undefined || f.marketHours === '24/5');
export function parsePriceOracles(value: unknown, name: string): PriceOracle[] {
  const fail = () => { throw Error(`Invalid _priceOracles for ${name}. Expected verified Chainlink feed metadata on a supported network.`); };
  if (!Array.isArray(value) || !value.length || value.length > 128) return fail();
  const seen = new Set<string>();
  const keys = new Set(['network','kind','address','description','decimals','heartbeatSeconds','marketHours','baseAsset','quoteAsset','label','catalogUrl','feedPath','identityEvidence','quoteFeed']);
  return value.map((f: PriceOracle) => {
    if (!f || typeof f !== 'object' || Object.keys(f).some(k => !keys.has(k)) || !feedValid(f) || !networkOrder.includes(f.network) || f.kind !== 'chainlink' || typeof f.baseAsset !== 'string' || !f.baseAsset || !['USD','ETH','BTC','USDC','USDT'].includes(f.quoteAsset) || typeof f.label !== 'string' || !f.label || typeof f.feedPath !== 'string' || !f.feedPath || typeof f.catalogUrl !== 'string' || !/^https:\/\/reference-data-directory\.vercel\.app\/feeds-[a-z0-9-]+\.json$/.test(f.catalogUrl) || !Array.isArray(f.identityEvidence) || !f.identityEvidence.length || f.identityEvidence.some(e => typeof e !== 'string' || !e)) return fail();
    if (f.quoteAsset === 'USD' ? f.quoteFeed !== undefined : !f.quoteFeed || !feedValid(f.quoteFeed) || Object.keys(f.quoteFeed).some(k => !['address','description','decimals','heartbeatSeconds'].includes(k)) || f.quoteFeed.address.toLowerCase() === f.address.toLowerCase()) return fail();
    const key = `${f.network}:${f.address.toLowerCase()}`;
    if (seen.has(key)) return fail(); seen.add(key);
    return { ...f };
  });
}
/** Ethereum presence is a hard priority, including when its feed is temporarily unavailable. */
export function preferredPriceOracle(sources: PriceOracle[], network: NetworkId): PriceOracle | undefined {
  const chain = sources.some(s => s.network === 'ethereum') ? 'ethereum' : sources.some(s => s.network === network) ? network : networkOrder.find(n => sources.some(s => s.network === n));
  return sources.filter(s => s.network === chain).sort((a,b) => Number(a.quoteAsset !== 'USD') - Number(b.quoteAsset !== 'USD') || Number(a.feedPath.includes('svr')) - Number(b.feedPath.includes('svr')) || Number(a.feedPath.includes('calculated')) - Number(b.feedPath.includes('calculated')) || a.feedPath.localeCompare(b.feedPath) || a.address.localeCompare(b.address))[0];
}
