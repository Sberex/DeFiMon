import type { Address } from "viem";
import type { NetworkId } from "../../src/types.js";
// Official Uniswap sdk-core addresses.ts @ 74827a8ad193277ffe42a31635fd77a53f48ae71.
export interface UniswapDeployment {
  factory: Address;
  v3Factory: Address;
  v3Manager: Address;
  v4Manager: Address;
  poolManager: Address;
  stateView: Address;
  indexer?: string;
  logsApi?: string;
}
export const uniswapDeployments: Partial<Record<NetworkId, UniswapDeployment>> =
  {
    // Official Uniswap sdk-core addresses.ts, AVALANCHE_ADDRESSES and V2_FACTORY_ADDRESSES.
    avalanche: {
      factory: '0x9e5A52f57b3038F1B8EeE45F28b3C1967e22799C',
      v3Factory: '0x740b1c1de25031C31FF4fC9A62f554A55cdC1baD',
      v3Manager: '0x655C406EBFa14EE2006250925e54ec43AD184f8B',
      v4Manager: '0xb74b1f14d2754acfcbbe1a221023a5cf50ab8acd',
      poolManager: '0x06380c0e0912312b5150364b9dc4542ba0dbbc85',
      stateView: '0xc3c9e198c735a4b97e3e683f391ccbdd60b69286',
      logsApi: 'https://api.routescan.io/v2/network/mainnet/evm/43114/etherscan/api',
    },
    // Uniswap/sdks@b53374d, sdk-core addresses.ts, ROBINHOOD_ADDRESSES and V2_FACTORY_ADDRESSES.
    robinhood: {
      factory: '0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f',
      v3Factory: '0x1f7d7550b1b028f7571e69a784071f0205fd2efa',
      v3Manager: '0x73991a25c818bf1f1128deaab1492d45638de0d3',
      v4Manager: '0x58daec3116aae6d93017baaea7749052e8a04fa7',
      poolManager: '0x8366a39cc670b4001a1121b8f6a443a643e40951',
      stateView: '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b',
      indexer: 'https://robinhoodchain.blockscout.com',
    },
    // Uniswap/sdks main (2026-12-23), sdk-core addresses.ts, POLYGON_ADDRESSES (v3 at the default addresses) and V2_FACTORY_ADDRESSES.
    polygon: {
      factory: '0x9e5A52f57b3038F1B8EeE45F28b3C1967e22799C',
      v3Factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
      v3Manager: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
      v4Manager: '0x1ec2ebf4f37e7363fdfe3551602425af0b3ceef9',
      poolManager: '0x67366782805870060151383f4bbff9dab53e5cd6',
      stateView: '0x5ea1bd7974c8a611cbab0bdcafcb1d9cc9b3ba5a',
      indexer: 'https://polygon.blockscout.com',
    },
    // Uniswap/sdks main (2026-12-23), sdk-core addresses.ts, OPTIMISM_ADDRESSES (v3 at the default addresses) and V2_FACTORY_ADDRESSES.
    optimism: {
      factory: '0x0c3c1c532F1e39EdF36BE9Fe0bE1410313E074Bf',
      v3Factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
      v3Manager: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
      v4Manager: '0x3c3ea4b57a46241e54610e5f022e5c45859a1017',
      poolManager: '0x9a13f98cb987694c9f086b1f5eb990eea8264ec3',
      stateView: '0xc18a3169788f4f75a170290584eca6395c75ecdb',
      indexer: 'https://optimism.blockscout.com',
    },
    ethereum: {
      factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
      v3Factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
      v3Manager: "0xC36442b4a4522E871399CD717aBDD847Ab11FE88",
      v4Manager: "0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e",
      poolManager: "0x000000000004444c5dc75cB358380D2e3dE08A90",
      stateView: "0x7ffe42c4a5deea5b0fec41c94c136cf115597227",
      indexer: "https://eth.blockscout.com",
    },
    arbitrum: {
      factory: "0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9",
      v3Factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
      v3Manager: "0xC36442b4a4522E871399CD717aBDD847Ab11FE88",
      v4Manager: "0xd88f38f930b7952f2db2432cb002e7abbf3dd869",
      poolManager: "0x360e68faccca8ca495c1b759fd9eee466db9fb32",
      stateView: "0x76fd297e2d437cd7f76d50f01afe6160f86e9990",
      indexer: "https://arbitrum.blockscout.com",
    },
    base: {
      factory: "0x8909dc15e40173ff4699343b6eb8132c65e18ec6",
      v3Factory: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD",
      v3Manager: "0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1",
      v4Manager: "0x7c5f5a4bbd8fd63184577525326123b519429bdc",
      poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
      stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
      indexer: "https://base.blockscout.com",
    },
    bsc: {
      factory: "0x8909dc15e40173ff4699343b6eb8132c65e18ec6",
      v3Factory: "0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7",
      v3Manager: "0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613",
      v4Manager: "0x7a4a5c919ae2541aed11041a1aeee68f1287f95b",
      poolManager: "0x28e2ea090877bf75740558f6bfb36a5ffee9e9df",
      stateView: "0xd13dd3d6e93f276fafc9db9e6bb47c1180aee0c4",
    },
    monad: {
      factory: "0x182a927119d56008d921126764bf884221b10f59",
      v3Factory: "0x204faca1764b154221e35c0d20abb3c525710498",
      v3Manager: "0x7197e214c0b767cfb76fb734ab638e2c192f4e53",
      v4Manager: "0x5b7ec4a94ff9bedb700fb82ab09d5846972f4016",
      poolManager: "0x188d586ddcf52439676ca21a244753fa19f9ea8e",
      stateView: "0x77395f3b2e73ae90843717371294fa97cc419d64",
      indexer: "https://monad.blockscout.com",
    },
    arc: {
      factory: "0x89e5db8b5aa49aa85ac63f691524311aeb649eba",
      v3Factory: "0xf0db7b58379503491d857db50ac9ece64c653918",
      v3Manager: "0x39654a85a4c05127f5fd6ed22caec077a0fb1377",
      v4Manager: "0x6049c9a0e26405c0985f9e3685c87d0ae917f82b",
      poolManager: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
      stateView: "0xf3334192d15450cdd385c8b70e03f9a6bd9e673b",
    },
  };

// Oku's Plasma deployment is V3 only. Verified via manager.factory() and
// factory.getPool(sUSDai, USDT0, 10000) at pool 0x0352e8f0c29da882685cefe29b79f48b1f2da0f8.
export const v3Deployments: Partial<Record<NetworkId, Pick<UniswapDeployment, 'v3Manager' | 'v3Factory'>>> = {
  ...uniswapDeployments,
  plasma: {
    v3Manager: '0x743e03cceb4af2efa3cc76838f6e8b50b63f184c',
    v3Factory: '0xcb2436774c3e191c85056d248ef4260ce5f27a9d',
  },
};
export const supportsUniswap = (network: NetworkId, version: number) =>
  version === 3 ? !!v3Deployments[network] : (version === 2 || version === 4) && !!uniswapDeployments[network];
