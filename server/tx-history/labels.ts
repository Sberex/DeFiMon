import type { NetworkId } from '../../src/types.js';
import type { ChainTx } from './types.js';
import { describeHolding } from '../protocol-descriptions.js';
/** Display names for known lending contracts (addresses from the protocols' address books, as in server/networks.ts). */
const known: Partial<Record<NetworkId, Record<string, string>>> = {
  ethereum: {
    '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2': 'Aave v3 Core', '0x4e033931ad43597d96d6bcc25c280717730b58b1': 'Aave v3 Prime',
    '0xae05cd22df81871bc7cc2a04becfb516bfe332c8': 'Aave v3 Horizon', '0x7d2768de32b0b80b7a3454c06bdac94a69ddc7a9': 'Aave v2', '0xc13e21b648a5ee794902342038ff3adab66be987': 'Spark',
    '0x94e7a5dcbe816e498b89ab752661904e2f56c485': 'Aave v4 Main', '0xba1b3d55d249692b669a164024a838309b7508af': 'Aave v4 Ethena',
    '0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb': 'Morpho', '0x026a770badc7126c7252ef8d407e5b9c56147491': 'Lido Lend',
    '0xc3d688b66703497daa19211eedff47f25384cdc3': 'Compound v3 USDC', '0x3afdc9bca9213a35503b077a6072f3d0d5ab0840': 'Compound v3 USDT',
    '0xa17581a9e3356d9a858b789d68b4d866e593ae94': 'Compound v3 WETH',
  },
  plasma: { '0x925a2a7214ed92428b5b1b090f80b25700095e12': 'Aave v3 Plasma' },
  polygon: { '0x794a61358d6845594f94dc1db02a252b5b4814ad': 'Aave v3 Polygon', '0x8dff5e27ea6b7ac08ebfdf9eb090f32ee9a30fcf': 'Aave v2 Polygon' },
  optimism: { '0x794a61358d6845594f94dc1db02a252b5b4814ad': 'Aave v3 Optimism', '0xce95afbb8ea029495c66020883f87aae8864af92': 'Morpho' },
  hyperevm: { '0x00a89d7a5a02160f20150ebea7a2b5e4879a1a8b': 'HyperLend' },
  avalanche: { '0x4f01aed16d97e3ab5ab2b501154dc9bb0f1a5a2c': 'Aave v2 Avalanche' },
  arbitrum: { '0x794a61358d6845594f94dc1db02a252b5b4814ad': 'Aave v3 Arbitrum', '0x6c247b1f6182318877311737bac0844baa518f5e': 'Morpho' },
  base: { '0xa238dd80c259a72e81d7e4664a9801593f98d1c5': 'Aave v3 Base', '0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb': 'Morpho' },
};
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const contractLabel = (network: NetworkId, address: string, fallback: string) => known[network]?.[address.toLowerCase()] ?? `${fallback} ${short(address)}`;
/** The protocol a position belongs to: Spark uses Aave's code, Lido Lend and Lista use Morpho's, each at its own address. */
export const protocolOf = (network: NetworkId, location: string, fallback: string) => describeHolding({ network, location, token: '', amount: 1 })?.name ?? fallback;
export const isAaveV2 = (network: NetworkId, pool: string) => protocolOf(network, `aave3:${pool.toLowerCase()}`, '') === 'Aave v2';
export const FLUID_VAULT_FACTORY = '0x324c5dc1fc42c7a4d43d92df1eba58a54d13bf2d';

/**
 * Coins that answered at two addresses. In 2020 Synthetix moved SNX and sUSD to a new address and closed the old one later;
 * in between both showed the same balance. Read as they stand, such a coin would be counted twice.
 */
const closedAddress = new Map([
  ['ethereum:0xc011a72400e58ecd99ee497cf89e3775d4bd732f', '0xc011a73ee8576fb46f5e1c5751ca3b9fe0af2a6f'],
  ['ethereum:0x57ab1e02fee23774580c119740129eac7081e9d3', '0x57ab1ec28d129707052df4df418d58a2d46d5f51'],
]);
/** Puts the coin's present address in the logs that name its closed one. */
export function presentAddresses(network: NetworkId, tx: ChainTx): ChainTx {
  if (!tx.receipt.logs.some(l => closedAddress.has(`${network}:${l.address}`))) return tx;
  return { ...tx, receipt: { ...tx.receipt, logs: tx.receipt.logs.map(l => ({ ...l, address: closedAddress.get(`${network}:${l.address}`) ?? l.address })) } };
}
