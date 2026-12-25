import type { Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { PoolResult } from '../../src/pools.js';
import type { ChainClient } from '../rpc.js';
import { readRyskVaults, unavailableRyskVaults } from './rysk.js';
/** Every product whose shares have a reader of their own. One that fails is named as missing and does not stop the others. */
const PRODUCTS = [{ read: readRyskVaults, unavailable: unavailableRyskVaults }];
export const unavailableShares = (network: NetworkId): PoolResult[] => PRODUCTS.flatMap(p => p.unavailable(network));
export const readShares = async (client: ChainClient, wallet: Address, block: bigint, network: NetworkId): Promise<PoolResult[]> => (await Promise.all(PRODUCTS.map(p => p.read(client, wallet, block, network).catch(() => p.unavailable(network))))).flat();
