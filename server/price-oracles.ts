import { parseAbi } from 'viem';
import type { NetworkId, UsdPriceSource } from '../src/types.js';
import { configuredTokenRegistry, type TokenRegistry } from './token-registry.js';
import { preferredPriceOracle, type PriceFeed, type PriceOracle } from './price-oracle-config.js';
import { makeClient, type ChainClient } from './rpc.js';
import { networks } from './networks.js';
import { feedValidUntil } from './market-hours.js';
export const priceFeedAbi = parseAbi(['function decimals() view returns (uint8)','function description() view returns (string)','function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)']);
export interface OracleQuote { priceUsd: number | null; source: UsdPriceSource }
export interface PriceContext { client: ChainClient; blockNumber: bigint }
const sequencers = { arbitrum: '0xFdB631F5EE196F0ed6FAa767959853A9F217697D', base: '0xBCF85224fc0756B9Fa45aA7892530B47e10b6433' } as const;
export function createPriceOracleReader(options: { registry?: TokenRegistry; clientFor?: (network: NetworkId) => ChainClient; now?: () => number } = {}) {
  const registry = options.registry ?? configuredTokenRegistry, clientFor = options.clientFor ?? makeClient, now = options.now ?? Date.now;
  const identity = new Map<string, string>();
  for (const [group, token] of Object.entries(registry)) for (const [network, address] of Object.entries(token.addresses)) if (address && token.priceOracles?.length) identity.set(`${network}:${address.toLowerCase()}`, group);
  const snapshots = new Map<string, { expires: number; promise: Promise<{ client: ChainClient; block: bigint; timestamp: bigint }> }>();
  const feeds = new Map<string, { expires: number; promise: Promise<{ value: number; updated: bigint }> }>();
  function groupFor(network: NetworkId, address: string) {
    const config = networks[network];
    if (address === 'native' || /^0x0{40}$/i.test(address) || address.toLowerCase() === config.wrappedNative.toLowerCase() && !identity.has(`${network}:${address.toLowerCase()}`)) {
      return identity.get(`${network}:${config.wrappedNative.toLowerCase()}`) ?? Object.keys(registry).find(g => g === config.nativeSymbol && registry[g].priceOracles?.length);
    }
    return identity.get(`${network}:${address.toLowerCase()}`);
  }
  async function snapshot(network: NetworkId, context?: PriceContext) {
    const key = `${network}:${context?.blockNumber ?? 'latest'}`;
    const cached = snapshots.get(key); if (cached && cached.expires > now()) return cached.promise;
    const client = context?.client ?? clientFor(network);
    const promise = (async () => {
      if (await client.getChainId() !== networks[network].id) throw Error('Wrong price feed network');
      const block = await client.getBlock(context ? { blockNumber: context.blockNumber } : {});
      const wall = BigInt(Math.floor(now()/1000));
      if (block.number === null || block.timestamp > wall + 300n || wall - block.timestamp > 600n) throw Error('Price snapshot is unavailable or stale');
      if (network === 'arbitrum' || network === 'base') {
        const r = await client.readContract({ address: sequencers[network], abi: priceFeedAbi, functionName: 'latestRoundData', blockNumber: block.number });
        if (r[1] !== 0n || r[2] <= 0n || block.timestamp - r[2] <= 3600n) throw Error('Sequencer unavailable or in grace period');
      }
      return { client, block: block.number, timestamp: block.timestamp };
    })();
    if (snapshots.size > 128) snapshots.clear();
    snapshots.set(key,{expires:now()+15000,promise});
    promise.catch(() => { const entry = snapshots.get(key); if (entry?.promise === promise) entry.expires = now()+5000; });
    return promise;
  }
  async function feed(network: NetworkId, f: PriceFeed, s: Awaited<ReturnType<typeof snapshot>>) {
    const key = `${network}:${s.block}:${f.address.toLowerCase()}:${f.description}:${f.decimals}`;
    const cached = feeds.get(key); if (cached && cached.expires > now()) return cached.promise;
    const promise = (async () => {
      const [decimals, description, r] = await Promise.all([
        s.client.readContract({address:f.address,abi:priceFeedAbi,functionName:'decimals',blockNumber:s.block}),
        s.client.readContract({address:f.address,abi:priceFeedAbi,functionName:'description',blockNumber:s.block}),
        s.client.readContract({address:f.address,abi:priceFeedAbi,functionName:'latestRoundData',blockNumber:s.block}),
      ]);
      const value = Number(r[1])/10**decimals;
      if (decimals !== f.decimals || description !== f.description || r[0] <= 0n || r[1] <= 0n || r[2] <= 0n || r[3] < r[2] || r[3] > s.timestamp || Number(s.timestamp) > feedValidUntil(f,Number(r[3])) || r[4] < r[0] || !Number.isFinite(value) || value <= 0) throw Error('Chainlink price round could not be verified');
      return {value,updated:r[3]};
    })();
    if (feeds.size > 4096) feeds.clear();
    feeds.set(key,{expires:now()+60000,promise});
    promise.catch(() => { const entry=feeds.get(key); if (entry?.promise===promise) entry.expires=now()+5000; });
    return promise;
  }
  async function quote(network: NetworkId, source: PriceOracle, context?: PriceContext): Promise<OracleQuote> {
    const provenance: UsdPriceSource = {kind:'chainlink',network:source.network,address:source.address,description:source.description,blockNumber:null,updatedAt:null,status:'unavailable',...(source.quoteFeed?{quoteFeed:source.quoteFeed.address}:{})};
    try {
      const s = await snapshot(source.network,source.network===network?context:undefined); provenance.blockNumber=String(s.block);
      const [base,conversion] = await Promise.all([feed(source.network,source,s),source.quoteFeed?feed(source.network,source.quoteFeed,s):Promise.resolve({value:1,updated:s.timestamp})]);
      const priceUsd=base.value*conversion.value;
      if (!Number.isFinite(priceUsd)||priceUsd<=0) throw Error('Invalid converted price');
      return {priceUsd,source:{...provenance,status:'ok',updatedAt:new Date(Number(base.updated<conversion.updated?base.updated:conversion.updated)*1000).toISOString()}};
    } catch { return {priceUsd:null,source:provenance}; }
  }
  function sourceFor(network: NetworkId, address: string) { const group=groupFor(network,address); return group?preferredPriceOracle(registry[group].priceOracles??[],network):undefined; }
  return { groupFor, sourceFor, async read(network: NetworkId, addresses: string[], context?: PriceContext): Promise<Map<string,OracleQuote>> {
    const jobs = new Map<string,Promise<OracleQuote>>(), result = new Map<string,OracleQuote>();
    await Promise.all([...new Set(addresses.map(a=>a.toLowerCase()))].map(async address => {
      const group=groupFor(network,address), source=sourceFor(network,address);
      if (!source) return;
      if (!jobs.has(group!)) jobs.set(group!,quote(network,source,context));
      // Do not fall back to another chain or protocol quote when a configured feed fails.
      result.set(address,await jobs.get(group!)!);
    }));
    return result;
  } };
}
export const chainlinkPrices = createPriceOracleReader();
