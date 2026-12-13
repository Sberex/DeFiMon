import { parseAbi } from 'viem';
import type { ChainClient } from './rpc.js';
import type { IntrinsicOracle } from './intrinsic-oracles.js';
const abi = parseAbi([
  'function lastPrice() view returns(uint256 price,uint256 timestamp)',
  'function ISSUE_TOKEN_ADDRESS() view returns(address)',
  'function PRICE_STORAGE() view returns(address)',
  'function PRECISION() view returns(uint256)',
  'function allowedTokens(address) view returns(bool)',
  'function decimals() view returns(uint8)',
]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Avant's published weekly exchange rate, in avUSD per avUSDx or avBTC per avBTCx. */
export async function readAvantPriceStorage(client: ChainClient, source: IntrinsicOracle, block: { number: bigint; timestamp: bigint }): Promise<bigint> {
  if (source.kind !== 'avant-price-storage' || (source.network !== 'avalanche' && source.network !== 'ethereum') || !source.manager || !source.underlying || source.decimals !== 18 || !Number.isInteger(source.maxAgeSeconds) || source.maxAgeSeconds! < 86400 || source.maxAgeSeconds! > 10 * 86400) throw Error('Invalid Avant source');
  const [token, storage, precision, allowed, tokenDecimals, underlyingDecimals, observation] = await Promise.all([
    client.readContract({ address: source.manager, abi, functionName: 'ISSUE_TOKEN_ADDRESS', blockNumber: block.number }),
    client.readContract({ address: source.manager, abi, functionName: 'PRICE_STORAGE', blockNumber: block.number }),
    client.readContract({ address: source.manager, abi, functionName: 'PRECISION', blockNumber: block.number }),
    client.readContract({ address: source.manager, abi, functionName: 'allowedTokens', args: [source.underlying], blockNumber: block.number }),
    client.readContract({ address: source.token, abi, functionName: 'decimals', blockNumber: block.number }),
    client.readContract({ address: source.underlying, abi, functionName: 'decimals', blockNumber: block.number }),
    client.readContract({ address: source.address, abi, functionName: 'lastPrice', blockNumber: block.number }),
  ]);
  if (!same(token, source.token) || !same(storage, source.address) || precision !== 10n ** 18n || !allowed || tokenDecimals !== 18 || underlyingDecimals !== 18) throw Error('Invalid oracle observation: Avant source identity or unit changed');
  const [value, timestamp] = observation;
  if (value <= 0n || timestamp <= 0n || timestamp > block.timestamp || block.timestamp - timestamp > BigInt(source.maxAgeSeconds!)) throw Error('Invalid oracle observation: stale Avant price');
  return value;
}
