import { COOLER, COOLER_NAME } from '../deployments/cooler.js';
import { CURVANCE_NAME } from '../deployments/curvance.js';
import { curvanceContracts } from '../deployments/curvance-contracts.js';
import { DOLOMITE_NAME, dolomiteContracts } from '../deployments/dolomite.js';
import { MIDNIGHT_NAME, midnightContracts } from '../deployments/midnight.js';
import { vaults as v } from '../deployments/stable-vaults.js';
import { poolContract } from '../protocol-descriptions.js';
import type { NetworkId } from '../../src/types.js';
import type { ProtocolUseRow } from '../../src/wallet-months.js';

// Verified deployments whose source names are missing, generic or shared by unrelated protocols.
// Route recognition only identifies transaction history, it does not imply a position reader.
type Deployment = Pick<ProtocolUseRow, 'protocol' | 'kind'> & {
  status: Exclude<ProtocolUseRow['status'], 'unsupported'>;
};
const deployments = new Map<string, Deployment>();
function register(protocol: string, kind: string, status: Deployment['status'], contracts: [NetworkId, string][]) {
  for (const [network, address] of contracts) deployments.set(`${network}:${address.toLowerCase()}`, { protocol, kind, status });
}

register('Re Protocol', 'Savings', 'overview', [['ethereum', v.re], ['ethereum', v.reUSD]]);
register(MIDNIGHT_NAME, 'Lending', 'overview', Object.entries(midnightContracts) as [NetworkId, string][]);
register(COOLER_NAME, 'Lending', 'overview', [['ethereum', COOLER]]);
register(CURVANCE_NAME, 'Lending', 'overview', curvanceContracts.map((address): [NetworkId, string] => ['monad', address]));
register(DOLOMITE_NAME, 'Lending', 'overview', dolomiteContracts);
register('Flux Finance', 'Lending', 'overview', [
  // fOUSG, fUSDC, fDAI, fUSDT and fFRAX (getAllMarkets, 26 December 2026)
  ['ethereum', '0x1dd7950c266fb1be96180a8fdb0591f70200e018'], ['ethereum', '0x465a5a630482f3abd6d3b84b39b29b07214d19e5'], ['ethereum', '0xe2ba8693ce7474900a045757fe0efca900f6530b'], ['ethereum', '0x81994b9607e06ab3d5cf3afff9a67374f05f27d7'], ['ethereum', '0x1c9a2d6b33b4826757273d47ebee0e2dddcd978b'],
]);
register('Axis', 'Savings', 'overview', [['ethereum', v.susdx], ['ethereum', v.origin], ['ethereum', v.ogUSDx], ['ethereum', v.usdx]]);
register('3Jane', 'Savings and margin', 'overview', [
  ['ethereum', v.usd3], ['ethereum', v.susd3], ['ethereum', v.helper], ['ethereum', v.marginHelper], ['ethereum', v.factory],
  // LCCVaultFactory.allVaults() on Ethereum
  ['ethereum', '0x8350ba7c69aeadd74b891efc53f52a0f592ad796'],
  ['ethereum', '0xf4ae98cd6ef156ad87c1f004bbf0cdab6442042f'],
]);
register('Fluid', 'Lending', 'rebuilt', [
  // Liquidity Layer
  ['plasma', '0x52aa899454998be5b000ad077a46bbe360f4e497'],
]);
register('0x', 'Swap route', 'route', [
  // Plasma settlers with AllowanceHolder and executeWithPermit
  ['plasma', '0x7f2194e8d4d5b5f889b17aece891f89da74f5384'],
  ['plasma', '0x0ddb2f1199dd42e145aea882e6f60cba3a7a32e9'],
  ['plasma', '0x2290fed2be31f4a2bf754a9f1a522dcd2db0468a'],
  ['plasma', '0xfbbc3dd26bed972d69d5456cb4d6784c27e7174c'],
  // AllowanceHolder
  ['ethereum', '0x0000000000001ff3684f28c67538d4d072c22734'],
  // Plasma settlers with AllowanceHolder and executeWithPermit
  ['plasma', '0x2d4e7cf3395d3c5937625278dd8f8394dd7fe0b6'],
]);
register('Velora (ParaSwap)', 'Swap route', 'route', [
  // Augustus v6.2 diamond
  ['ethereum', '0x6a000f20005980200259b80c5102003040001068'],
  ['arbitrum', '0x6a000f20005980200259b80c5102003040001068'],
  // Executors bound to Augustus v6.2 in runtime code
  ['ethereum', '0x082738d007001080a00099a000004f3006152085'],
  ['arbitrum', '0x082738d007001080a00099a000004f3006152085'],
  ['ethereum', '0x006d0e0d006109f0020f3050000a713780b7b000'],
  ['arbitrum', '0x006d0e0d006109f0020f3050000a713780b7b000'],
]);
register('LI.FI', 'Bridge', 'route', [
  // Diamond
  ['ethereum', '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae'],
  // Permit2 proxy
  ['ethereum', '0x89c6340b1a1f4b25d36cd8b063d49045caf3f818'],
]);
register('KyberSwap', 'Swap route', 'route', [
  // MetaAggregationRouterV2 executor, identical runtime on both chains
  ['ethereum', '0x8f10b468b06c6fd214b65f87778827f7d113f996'],
  ['plasma', '0x8f10b468b06c6fd214b65f87778827f7d113f996'],
]);
register('Circle CCTP', 'Bridge', 'route', [
  // Circle Bridging Kit proxy, version 1.0.0
  ['ethereum', '0xb3fa262d0fb521cc93be83d87b322b8a23daf3f0'],
  ['arbitrum', '0xb3fa262d0fb521cc93be83d87b322b8a23daf3f0'],
]);
register('Chainlink CCIP', 'Bridge', 'route', [
  // GHO UpgradeableBurnMintTokenPool
  ['plasma', '0x360d8aa8f6b09b7bc57af34db2eb84dd87bf4d12'],
  // CCIP routers, ccipSend selector 0x96f4e9f9
  ['plasma', '0xcdca5d374e46a6dddab50bd2d9acb8c796ec35c3'],
  ['ethereum', '0x80226fc0ee2b096224eeac085bb9a8cba1146f7d'],
  ['arbitrum', '0x141fa059441e0ca23ce184b6a78bafd2a517dde8'],
]);
register('Euler', 'Lending', 'rebuilt', [
  // EVK vault, esUSDai-1 or eUSDT0-4
  ['plasma', '0x767d33217e7d2670695ffe2a104548b780f4f5d8'],
  ['plasma', '0x141a6f77ca186861bfb323b07012e80ef4e09041'],
]);
register('Merkl', 'Rewards', 'rebuilt', [
  // Angle Distributor, claim selector 0x71ee95c0
  ['plasma', '0x3ef3d8ba38ebe18db133cec108f4d14ce00dd9ae'],
]);
register('Uniswap V3', 'Swap route', 'route', [
  // V3 pool, factory 0xcb2436774c3e191c85056d248ef4260ce5f27a9d
  ['plasma', '0x0352e8f0c29da882685cefe29b79f48b1f2da0f8'],
]);
register('Fluid DEX', 'Swap route', 'route', [
  // FluidAdapter swap route
  ['plasma', '0x6667c8dc9fbfec411e7c1ee2b24de960149f930f'],
]);
register('Uniswap', 'Swaps and liquidity', 'rebuilt', [
  // V4 PoolManager
  ['arbitrum', '0x360e68faccca8ca495c1b759fd9eee466db9fb32'],
]);
register('LayerZero', 'Bridge', 'route', [
  // Permian Labs sUSDai OFT adapter
  ['plasma', '0xffb20098fd7b8e84762eea4609f299d101427f24'],
]);
register('Wallet and token plumbing', 'Infrastructure', 'infrastructure', [
  // SafeProxy
  ['plasma', '0x89587ebe7cff64c6527fe2deccc3521d75763e8d'],
]);
register('Morpho', 'Lending', 'rebuilt', [
  // VaultBundlesV1
  ['ethereum', '0x02912516d49de997db75b9d7858faae59209650b'],
]);
register('UniswapX fillers', 'Swap route', 'route', [
  // V2 Dutch Order Reactor 0x00000011f84b9aa48e5f8aa8b9897600006289be Fill event names filler, independent operator
  ['ethereum', '0xbee3211ab312a8d065c4fef0247448e17a8da000'],
  ['ethereum', '0x225a38bc71102999dd13478bfabd7c4d53f2dc17'],
]);
register('Yieldbasis', 'Liquidity', 'rebuilt', [
  // StakeZap and DepositZap: a deposit and its stake in one transaction
  ['ethereum', '0xe862bc39b8d5f12d8c4117d3e2d493dc20051ec6'], ['ethereum', '0xf3a2bf354c28a1e0c84033f3ba3379e223f56e6a'],
  // Migrators from a closed market to the new one
  ['ethereum', '0xc51c8e4cfb7fb969dae4b10052a1bb6d15fcd96b'], ['ethereum', '0xe707c7a9dd58fb7eea17acff875cef8d10ed1a9f'], ['ethereum', '0xeacb6032d9d76d87dbd95bf05e2210820767cb0f'], ['ethereum', '0x1c8ee3e6ae8047796edffe96ee0ffaf5a4266075'],
  // The protocol's own contracts (config/protocols/yieldbasis.json)
  ...['factory', 'gaugeController', 'hybridVaultFactory', 'votingEscrow', 'feeDistributor', 'vestingInvestors', 'vestingTeam', 'vestingDevelopment', 'vestingEcosystem', 'vestingPairRewards', 'vestingEarlyOwners'].map((part): [NetworkId, string] => ['ethereum', poolContract('yieldbasis', 'market', part, 'ethereum')!]),
]);
register('Fluid rewards', 'Reward claim', 'route', [
  // FluidMerkleDistributor deployed by Fluid, claim transfers
  ['plasma', '0xcd26d86778d80924881bd69759fdaa5a0c201e1f'],
]);
register('OKX DEX', 'Swap route', 'route', [
  // DexRouter 0x19d345f95a80cc136d898f41b490e023cff78658 _WNATIVE_RELAY
  ['plasma', '0x6747bcaf9bd5a5f0758cbe08903490e45ddfacb5'],
]);

export function protocolDeployment(network: NetworkId, address: string) {
  return deployments.get(`${network}:${address.toLowerCase()}`);
}
