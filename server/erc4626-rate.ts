import { parseAbi } from 'viem';
import type { ChainClient } from './rpc.js';
import type { IntrinsicOracle } from './intrinsic-oracles.js';
const abi = parseAbi(['function asset() view returns(address)', 'function decimals() view returns(uint8)', 'function convertToAssets(uint256) view returns(uint256)', 'function description() view returns(string)', 'function latestRoundData() view returns(uint80,int256,uint256,uint256,uint80)']);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** `value` coins at the price that a Chainlink feed gives for one, with 18 digits. */
export async function feedValue(client: ChainClient, feed: NonNullable<IntrinsicOracle['underlyingOracle']>, value: bigint, decimals: number, blockNumber: bigint): Promise<bigint> {
  const [round, precision, description, block] = await Promise.all([
    client.readContract({ address: feed.address, abi, functionName: 'latestRoundData', blockNumber }),
    client.readContract({ address: feed.address, abi, functionName: 'decimals', blockNumber }),
    client.readContract({ address: feed.address, abi, functionName: 'description', blockNumber }),
    client.getBlock({ blockNumber }),
  ]);
  if (precision !== feed.decimals || description !== feed.description || round[1] <= 0n || round[2] <= 0n || round[3] < round[2] || round[3] > block.timestamp || block.timestamp - round[3] > 3n * 86400n || round[4] < round[0]) throw Error('Invalid oracle observation: underlying NAV feed');
  const worth = value * round[1] * 10n ** 18n / 10n ** BigInt(decimals) / 10n ** BigInt(precision);
  if (worth <= 0n) throw Error('Invalid underlying NAV conversion');
  return worth;
}
/** Follow explicitly configured vault layers in raw asset units, checking every asset boundary. */
export async function readVaultRedemption(client: ChainClient, source: IntrinsicOracle, blockNumber: bigint) {
  const path = [source.address, ...(source.vaultPath ?? [])];
  if (source.kind !== 'erc4626' || !same(source.address, source.token) || !source.underlying || path.length > 4 || new Set(path.map(a => a.toLowerCase())).size !== path.length) throw Error('Invalid savings vault path');
  let value = 0n, shares = 0, decimals = 0;
  const units: number[] = [];
  for (let i = 0; i < path.length; i++) {
    const address = path[i], expected = path[i + 1] ?? source.underlying;
    const [underlying, precision] = await Promise.all([
      client.readContract({ address, abi, functionName: 'asset', blockNumber }),
      client.readContract({ address, abi, functionName: 'decimals', blockNumber }),
    ]);
    if (!same(underlying, expected) || precision > 36 || (i > 0 && decimals !== precision)) throw Error('Wrong savings vault underlying or redemption unit changed');
    if (i === 0) { shares = precision; value = 10n ** BigInt(shares); }
    const [redeemed, assetDecimals] = await Promise.all([
      client.readContract({ address, abi, functionName: 'convertToAssets', args: [value], blockNumber }),
      client.readContract({ address: underlying, abi, functionName: 'decimals', blockNumber }),
    ]);
    if (redeemed <= 0n || assetDecimals > 36) throw Error('Invalid share conversion');
    value = redeemed; decimals = assetDecimals; units.push(precision, assetDecimals);
  }
  if (source.underlyingOracle) {
    value = await feedValue(client, source.underlyingOracle, value, decimals, blockNumber);
    units.push(source.underlyingOracle.decimals); decimals = 18;
  }
  return { value, decimals, shares, units: units.join(':') };
}
