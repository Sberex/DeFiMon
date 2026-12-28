import { zeroAddress, type Address } from 'viem';
import type { ChainName, NetworkId } from '../src/types.js';

interface NetworkConfig {
  id: number;
  name: ChainName;
  rpcVariable: string;
  defaultRpc?: string;
  nativeTokenAddress?: Address;
  nativeTokenDecimals?: number;
  nativeSymbol: string;
  wrappedNative: Address;
  aaveProvider: Address;
  chainlinkRegistry?: Address;
  fluid: { vault: Address; dex: Address; lending: Address };
  morphoBlue?: Address;
  /** `ownUnit`: the market counts in its own coin and not in dollars. */
  compoundMarkets: { address: Address; label: string; ownUnit?: boolean }[];
  protocolIds: string[];
}
// Aave: bgd-labs/aave-address-book/src/AaveV3{Ethereum,Plasma,Arbitrum,Base,BNB}.sol.
// Fluid: Instadapp/fluid-contracts-public@404d73f/deployments/{mainnet,plasma,arbitrum,base,bnb}.
// Selected Plasma, Arbitrum and Base resolver ABIs match the pinned Ethereum ABIs in abis/fluid.ts.
export const networks: Record<NetworkId, NetworkConfig> = {
  avalanche: {
    id: 43114, name: 'Avalanche', rpcVariable: 'AVALANCHE_RPC_URL',
    defaultRpc: 'https://api.avax.network/ext/bc/C/rpc', nativeSymbol: 'AVAX',
    wrappedNative: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
    // bgd-labs/aave-address-book, src/AaveV3Avalanche.sol.
    aaveProvider: '0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb',
    // Official Morpho deployed-address documentation, Avalanche C-Chain.
    morphoBlue: '0x895383274303AA19fe978AFB4Ac55C7f094f982C',
    protocolIds: ['aave-v3', 'aave-v4', 'morpho', 'euler', 'spark', 'benqi'],
    compoundMarkets: [],
    fluid: { vault: zeroAddress, dex: zeroAddress, lending: zeroAddress },
  },
  hyperevm: {
    id: 999,
    name: 'HyperEVM',
    rpcVariable: 'HYPEREVM_RPC_URL',
    // The official rpc.hyperliquid.xyz/evm endpoint answers historical block tags with the latest state
    // (checked 2026-12-13), which would break pinned snapshots and 30-day rates. dRPC honours block numbers.
    defaultRpc: 'https://hyperliquid.drpc.org',
    nativeSymbol: 'HYPE',
    // morpho-org/sdks@1d8e389, packages/morpho-ts/src/addresses.ts, HyperliquidMainnet.
    wrappedNative: '0x5555555555555555555555555555555555555555',
    morphoBlue: '0x68e37dE8d93d3496ae143F2E900490f6280C57cD',
    protocolIds: ['hyperlend', 'morpho', 'euler'],
    compoundMarkets: [],
    // Aave v3, Fluid, Compound and Spark have no official HyperEVM deployment; never reuse another chain's contracts. HyperLend is a copy of Aave v3 (deployments/hyperlend.ts).
    aaveProvider: zeroAddress,
    fluid: { vault: zeroAddress, dex: zeroAddress, lending: zeroAddress },
  },
  robinhood: {
    id: 4663,
    name: 'Robinhood Chain',
    rpcVariable: 'ROBINHOOD_RPC_URL',
    // The official rpc.mainnet.chain.robinhood.com keeps only the last minutes of state (checked 2026-12-23),
    // which would leave 30-day rates unknown. dRPC honours historical block numbers.
    defaultRpc: 'https://robinhood.drpc.org',
    nativeSymbol: 'ETH',
    // morpho-org/sdks@f9e59dd, packages/morpho-ts/src/addresses.ts, RobinhoodMainnet.
    wrappedNative: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
    morphoBlue: '0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010',
    protocolIds: ['morpho', 'midnight', 'spark', 'lista'],
    compoundMarkets: [],
    // Aave, Fluid, Compound and Euler have no official Robinhood Chain deployment; never reuse another chain's contracts.
    aaveProvider: zeroAddress,
    fluid: { vault: zeroAddress, dex: zeroAddress, lending: zeroAddress },
  },
  polygon: {
    id: 137,
    name: 'Polygon',
    rpcVariable: 'POLYGON_RPC_URL',
    // PublicNode refuses historical state and polygon-rpc.com needs a key (checked 2026-12-23); dRPC answers 30 days back.
    defaultRpc: 'https://polygon.drpc.org',
    nativeSymbol: 'POL',
    // The system contract 0x…1010 shows the native POL balance as an ERC-20: one balance, counted once.
    nativeTokenAddress: '0x0000000000000000000000000000000000001010',
    // bgd-labs/aave-address-book, src/AaveV3Polygon.sol (WPOL_UNDERLYING and POOL_ADDRESSES_PROVIDER).
    wrappedNative: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
    aaveProvider: '0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb',
    // morpho-org/sdks main (2026-12-23), packages/morpho-ts/src/addresses.ts, PolygonMainnet.
    morphoBlue: '0x1bF0c2541F820E775182832f06c0B7Fc27A25f67',
    // Instadapp/fluid-contracts-public main (2026-12-23), deployments/polygon/*Resolver.json.
    fluid: {
      vault: '0xA5C3E16523eeeDDcC34706b0E6bE88b4c6EA95cC',
      dex: '0x11D80CfF056Cef4F9E6d23da8672fE9873e5cC07',
      lending: '0x48D32f49aFeAEC7AE66ad7B9264f446fc11a1569',
    },
    // Euler marks its Polygon deployment "unlisted" and holds almost no deposits there; Spark, Lista and Pendle are not deployed.
    protocolIds: ['aave-v3', 'morpho', 'compound', 'fluid'],
    // compound-finance/comet main (2026-12-23), deployments/polygon/*/roots.json.
    compoundMarkets: [
      {
        address: '0xF25212E676D1F7F89Cd72fFEe66158f541246445',
        label: 'USDC.e market',
      },
      {
        address: '0xaeB318360f27748Acb200CE616E389A6C9409a07',
        label: 'USDT0 market',
      },
    ],
  },
  optimism: {
    id: 10,
    name: 'Optimism',
    rpcVariable: 'OPTIMISM_RPC_URL',
    // The official node answers past blocks, also those before the Bedrock upgrade of June 2023 (checked 2026-12-23).
    defaultRpc: 'https://mainnet.optimism.io',
    nativeSymbol: 'ETH',
    // The system contract 0xDead…0000 showed ETH as an ERC-20 before Bedrock: one balance, counted once.
    nativeTokenAddress: '0xDeadDeAddeAddEAddeadDEaDDEAdDeaDDeAD0000',
    // bgd-labs/aave-address-book main (2026-12-23), src/AaveV3Optimism.sol (WETH_UNDERLYING and POOL_ADDRESSES_PROVIDER).
    wrappedNative: '0x4200000000000000000000000000000000000006',
    aaveProvider: '0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb',
    // morpho-org/sdks main (2026-12-23), packages/morpho-ts/src/addresses.ts, OptimismMainnet.
    morphoBlue: '0xce95AfbB8EA029495c66020883F87aaE8864AF92',
    // Fluid, Euler, Lista and Aave v4 have no Optimism deployment.
    fluid: { vault: zeroAddress, dex: zeroAddress, lending: zeroAddress },
    protocolIds: ['aave-v3', 'morpho', 'compound', 'spark'],
    // compound-finance/comet main (2026-12-23), deployments/optimism/*/roots.json.
    compoundMarkets: [
      { address: '0x2e44e174f7D53F0212823acC11C01A11d58c5bCB', label: 'USDC market' },
      { address: '0x995E394b8B2437aC8Ce61Ee0bC610D617962B214', label: 'USDT market' },
      { address: '0xE36A30D249f7761327fd973001A32010b521b6Fd', label: 'WETH market' },
    ],
  },
  monad: {
    id: 143,
    name: 'Monad',
    rpcVariable: 'MONAD_RPC_URL',
    defaultRpc: 'https://rpc.monad.xyz',
    nativeSymbol: 'MON',
    // morpho-org/sdks@c9d13f2, packages/morpho-ts/src/addresses.ts.
    wrappedNative: '0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A',
    morphoBlue: '0xD5D960E8C380B724a48AC59E2DfF1b2CB4a1eAee',
    // bgd-labs/aave-address-book@6383163, src/AaveV3Monad.sol.
    aaveProvider: '0x34793Fb9935F7bB5E5aE920fb963F39063E7A615',
    protocolIds: ['aave-v3', 'morpho', 'euler', 'curvance'],
    compoundMarkets: [],
    fluid: { vault: zeroAddress, dex: zeroAddress, lending: zeroAddress },
  },
  arc: {
    id: 5042,
    name: 'Arc',
    rpcVariable: 'ARC_RPC_URL',
    defaultRpc: 'https://rpc.mainnet.arc.io',
    nativeSymbol: 'USDC',
    // Circle's native and ERC-20 interfaces share one USDC balance: 18 vs 6 decimals.
    nativeTokenAddress: '0x3600000000000000000000000000000000000000',
    nativeTokenDecimals: 6,
    wrappedNative: '0x3600000000000000000000000000000000000000',
    morphoBlue: '0x34CD04070dD72b14E241112F6d83812Df5Af7fCD',
    protocolIds: ['aave-v4', 'morpho', 'midnight'],
    compoundMarkets: [],
    // Undeployed v3/Fluid are excluded by protocolIds; never use another chain's contracts.
    aaveProvider: zeroAddress,
    fluid: { vault: zeroAddress, dex: zeroAddress, lending: zeroAddress },
  },
  bsc: {
    id: 56,
    name: 'Binance Smart Chain',
    rpcVariable: 'BSC_RPC_URL',
    defaultRpc: 'https://bsc-rpc.publicnode.com',
    nativeSymbol: 'BNB',
    wrappedNative: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    // bgd-labs/aave-address-book@266429e, src/AaveV3BNB.sol.
    aaveProvider: '0xff75B6da14FfbbfD355Daf7a2731456b3562Ba6D',
    // morpho-org/sdks@56f1ed6, BscMainnet (not the Ethereum core).
    morphoBlue: '0x01b0Bd309AA75547f7a37Ad7B1219A898E67a83a',
    // Instadapp/fluid-contracts-public@404d73f, deployments/bnb/*Resolver.json.
    fluid: {
      vault: '0xA5C3E16523eeeDDcC34706b0E6bE88b4c6EA95cC',
      dex: '0xAf572EfC84d905926F7b05C1B7bE04e4E89542B0',
      lending: '0x48D32f49aFeAEC7AE66ad7B9264f446fc11a1569',
    },
    // Morpho's discovery API rejects chainId 56. Do not claim verified holdings or search results.
    protocolIds: ['aave-v3', 'fluid', 'euler', 'lista', 'venus'],
    compoundMarkets: [],
  },
  base: {
    id: 8453,
    name: 'Base',
    rpcVariable: 'BASE_RPC_URL',
    defaultRpc: 'https://mainnet.base.org',
    nativeSymbol: 'ETH',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    // bgd-labs/aave-address-book@266429eefae828d52c91ffcb3a75656ab18f7160, src/AaveV3Base.sol.
    aaveProvider: '0xe20fCBdBfFC4Dd138cE8b2E6FBb6CB49777ad64D',
    // morpho-org/sdks@56f1ed6, BaseMainnet addresses.
    morphoBlue: '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb',
    // Instadapp/fluid-contracts-public@404d73f, deployments/base/*Resolver.json.
    fluid: {
      vault: '0xA5C3E16523eeeDDcC34706b0E6bE88b4c6EA95cC',
      dex: '0x11D80CfF056Cef4F9E6d23da8672fE9873e5cC07',
      lending: '0x48D32f49aFeAEC7AE66ad7B9264f446fc11a1569',
    },
    protocolIds: ['aave-v3', 'aave-v4', 'morpho', 'midnight', 'compound', 'fluid', 'euler', 'spark', 'moonwell'],
    // compound-finance/comet@f766f515, deployments/base/*/roots.json.
    compoundMarkets: [
      {
        address: '0x784efeB622244d2348d4F2522f8860B96fbEcE89',
        label: 'AERO market',
      },
      {
        address: '0x9c4ec768c28520B50860ea7a15bd7213a9fF58bf',
        label: 'USDbC market',
      },
      {
        address: '0xb125E6687d4313864e53df431d5425969c15Eb2F',
        label: 'USDC market',
      },
      {
        address: '0x2c776041CCFe903071AF44aa147368a9c8EEA518',
        label: 'USDS market',
      },
      {
        address: '0x46e6b214b524310239732D51387075E0e70970bf',
        label: 'WETH market',
      },
    ],
  },
  ethereum: {
    protocolIds: [
      'aave-v3',
      'aave-v4',
      'morpho',
      'midnight',
      'compound',
      'fluid',
      'euler',
      'spark',
      'lido-lend',
      'sky',
      'ethena', 're-protocol', 'axis', '3jane',
      'lista',
      'curve-llamalend',
      'venus', 'compound-v2', 'flux', 'cooler', 'dolomite',
    ],
    morphoBlue: '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb',
    compoundMarkets: [
      {
        address: '0xc3d688B66703497DAA19211EEdff47f25384cdc3',
        label: 'USDC market',
      },
      {
        address: '0xA17581A9E3356d9A858b789D68B4d866e593aE94',
        label: 'WETH market',
      },
      // compound-finance/comet main, deployments/mainnet/*/roots.json, read on chain on 26 December 2026.
      { address: '0x3Afdc9BCA9213A35503b077a6072F3D0d5AB0840', label: 'USDT market' },
      { address: '0x5D409e56D886231aDAf00c8775665AD0f9897b56', label: 'USDS market' },
      { address: '0x3D0bb1ccaB520A66e607822fC55BC921738fAFE3', label: 'wstETH market', ownUnit: true },
      { address: '0xe85Dc543813B8c2CFEaAc371517b925a166a9293', label: 'WBTC market', ownUnit: true },
    ],
    id: 1,
    name: 'Ethereum',
    rpcVariable: 'ETHEREUM_RPC_URL',
    nativeSymbol: 'ETH',
    wrappedNative: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    aaveProvider: '0x2f39d218133AFaB8F2B819B1066c7E434Ad94E9e',
    chainlinkRegistry: '0x47Fb2585D2C56Fe188D0E6ec628a38b74fCeeeDf',
    fluid: {
      vault: '0x6943Ed9E53e3713Bf24a92016984254311772F1A',
      dex: '0x11D80CfF056Cef4F9E6d23da8672fE9873e5cC07',
      lending: '0x48D32f49aFeAEC7AE66ad7B9264f446fc11a1569',
    },
  },
  plasma: {
    protocolIds: ['aave-v3', 'fluid', 'euler'],
    compoundMarkets: [],
    id: 9745,
    name: 'Plasma',
    rpcVariable: 'PLASMA_RPC_URL',
    defaultRpc: 'https://rpc.plasma.to',
    nativeSymbol: 'XPL',
    wrappedNative: '0x6100E367285b01F48D07953803A2d8dCA5D19873',
    aaveProvider: '0x061D8e131F26512348ee5FA42e2DF1bA9d6505E9',
    fluid: {
      vault: '0xA5C3E16523eeeDDcC34706b0E6bE88b4c6EA95cC',
      dex: '0xAf572EfC84d905926F7b05C1B7bE04e4E89542B0',
      lending: '0x48D32f49aFeAEC7AE66ad7B9264f446fc11a1569',
    },
  },
  arbitrum: {
    id: 42161,
    name: 'Arbitrum',
    rpcVariable: 'ARBITRUM_RPC_URL',
    defaultRpc: 'https://arb1.arbitrum.io/rpc',
    nativeSymbol: 'ETH',
    wrappedNative: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    aaveProvider: '0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb',
    // morpho-org/sdks@56f1ed6 packages/morpho-ts/src/addresses.ts.
    morphoBlue: '0x6c247b1F6182318877311737BaC0844bAa518F5e',
    fluid: {
      vault: '0xA5C3E16523eeeDDcC34706b0E6bE88b4c6EA95cC',
      dex: '0x11D80CfF056Cef4F9E6d23da8672fE9873e5cC07',
      lending: '0x48D32f49aFeAEC7AE66ad7B9264f446fc11a1569',
    },
    protocolIds: [
      'aave-v3',
      'morpho',
      'midnight',
      'compound',
      'fluid',
      'euler',
      'spark',
      'curve-llamalend',
      'venus',
      'dolomite',
    ],
    // compound-finance/comet@f766f51583c23acc33b2a7824654ef2029a96804 deployments/arbitrum/*/roots.json.
    compoundMarkets: [
      {
        address: '0x9c4ec768c28520B50860ea7a15bd7213a9fF58bf',
        label: 'USDC market',
      },
      {
        address: '0xA5EDBDD9646f8dFF606d7448e414884C7d905dCA',
        label: 'USDC.e market',
      },
      {
        address: '0xd98Be00b5D27fc98112BdE293e487f8D4cA57d07',
        label: 'USDT market',
      },
      {
        address: '0x6f7D514bbD4aFf3BcD1140B7344b32f063dEe486',
        label: 'WETH market',
      },
    ],
  },
};

// Earn/staking products are deposits, not supply/borrow pair markets.
export const marketProtocolIds = (network: NetworkId) => networks[network].protocolIds.filter(id => !['sky', 'ethena', 're-protocol', 'axis', '3jane', 'midnight', 'cooler', 'curvance', 'dolomite'].includes(id));
