import type { Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
/**
 * Dolomite: one contract per network that holds all coins. A wallet has any number of accounts in it, each with its own health
 * factor (https://docs.dolomite.io/smart-contract-addresses, checked on chain on 28 December 2026). Berachain, Mantle, X Layer and
 * Ink are not networks of DeFiMon, and on Base nothing is lent.
 */
export interface DolomiteDeployment {
  margin: Address;
  /** The name of this network in Dolomite's own index of all accounts. */ index: string;
  /** Limits can be set for one account: Dolomite's E-mode, and the terms it gives to single borrowers. */ ownLimits: boolean;
  /** Vault shares that show the same deposit a second time, by the coin that was deposited (https://docs.dolomite.io/developer-documentation/dolomite-margin-dtokens). */ shares: Record<string, Address>;
  /** Coins that only one borrower can have. No exchange buys them, but whoever takes one over gets the coin named here from its issuer (https://docs.dolomite.io/integrations/concrete-assets). */ standsFor: Record<string, Address>;
}
export const DOLOMITE_NAME = 'Dolomite';
export const DOLOMITE_INDEX = 'https://subgraph.api.dolomite.io/api/public/1301d2d1-7a9d-4be4-9e9a-061cb8611549/subgraphs/';
export const dolomiteDeployments: Partial<Record<NetworkId, DolomiteDeployment>> = {
  ethereum: {
    margin: '0x003Ca23Fd5F0ca87D01F6eC6CD14A8AE60c2b97D', index: 'dolomite-ethereum', ownLimits: true,
    shares: {
      '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': '0xf7b5127B510E568fdC39e6Bb54e2081BFaD489AF', '0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d': '0xB973A7DCBfcF27C726F2112A8C8e7fe610691c99',
      '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': '0x444868B6e8079ac2c55eea115250f92C2b2c4D14', '0x514910771af9ca656af840dff83e8264ecf986ca': '0x2411a954d99c07441Ecc06c952477BBafdCA1e87',
      '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599': '0x29cF6e8eCeFb8d3c9dd2b727C1b7d1df1a754F6f', '0xdac17f958d2ee523a2206206994597c13d831ec7': '0xF2d2d55Daf93b0660297eaA10969eBe90ead5CE8',
      '0xcd5fe23c85820f7b72d0926fc9b05b43e359b7ee': '0x48282e3B990625CBDcb885E4a4D83B6e9D5C8442', '0xd533a949740bb3306d119cc777fa900ba034cd52': '0x305BD43144b5C37Ab917163BCa6281a818182cf2',
      '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9': '0x4bE3F751b8514EB73E031EDABA6764aBC1102E27', '0x9d39a5de30e57443bff2a8307a4256c8797a3497': '0xA73e05d03E612c41a0b350fCA180c5D5a8Bc884b',
      '0x738d1115b90efa71ae468f1287fc864775e23a31': '0xb9816a01B116d86c8D9A1A4ED4CC644177b8FD67', '0x09d4214c03d01f49544c0448dbe3a27f768f2b34': '0x3000C6BF0AAEb813e252B584c4D9a82f99e7a71D',
      '0xd5f7838f5c461feff7fe49ea5ebaf7728bb0adfa': '0xA32E098b42562654cdf4F17f1ea9F32781A45dA9',
    },
    // BTCcx is paid out in Bitcoin, WLFIcx in WLFI.
    standsFor: { '0x852724426b2851487b278a3377449bf26b06c1ba': '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', '0x8af3b9d0e53186ae13b32fd783f42663bf48d389': '0xdA5e1988097297dCdc1f90D4dFE7909e847CBeF6' },
  },
  arbitrum: {
    margin: '0x6Bd780E7fDf01D77e4d475c821f1e7AE05409072', index: 'dolomite-arbitrum', ownLimits: false,
    shares: {
      '0x82af49447d8a07e3bd95bd0d56f35241523fbab1': '0xf7b5127B510E568fdC39e6Bb54e2081BFaD489AF', '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1': '0x73D25BF215A7487badC695d7ADa30f1Ad509D642',
      '0xff970a61a04b1ca14834a43f5de4533ebddb5cc8': '0x107CfC6Ab0776D8C9d452f44A24853Bec87ddBc5', '0xaf88d065e77c8cc2239327c5edb3a432268e5831': '0x444868B6e8079ac2c55eea115250f92C2b2c4D14',
      '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f': '0x29cF6e8eCeFb8d3c9dd2b727C1b7d1df1a754F6f', '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': '0xF2d2d55Daf93b0660297eaA10969eBe90ead5CE8',
    },
    standsFor: {},
  },
};
export const DOLOMITE_COVERAGE = 'Dolomite on Ethereum and Arbitrum: the balance of a wallet and all its borrow positions, also those in the vaults that Dolomite makes for single coins. Loans on Berachain, Mantle, X Layer and Ink, orders and strategies are left out.';
/** What History names in a transaction: the routers that a wallet uses, and those that close a loan. */
const EVERYWHERE = [
  '0xf579b345cda0860668b857de10abd62442133d0f', '0xf8b2c637a68cf6a17b1df9f8992eebeff63d2dff', '0x7b61cba306cfdb02493b94757143132b1b72bc6b', '0x1506f80d2fd5fbef2424573ec86e5481c972b99a',
  '0x8564f36e53ac4f16a2c0b8449cf98d51c3438efd',
];
const ROUTERS: Partial<Record<NetworkId, string[]>> = {
  ethereum: [
    '0x67567fce98a44745820069c37c395426f1c30ba6', '0xc06271eb97d960f4034ddf953e16271ccb2b10bd', '0xd6a31b6aea4d26a19bf479b5032d9ddc481187e6', '0x2ae007882b91206942c70adc833a61ee531d8d5d',
    '0x1b39f7c19d952752f255536e72726a592167e7bc', '0xb50bcdfc914e0afb484dee621f49010862fb928d', '0xdb168cd1bcb63304991fc6e2013d0d87ddbf99d3', '0x2adeafd960366411215ce8706c1afe2853c5487b',
    '0x07c28e60b28c98e09f5b69c9c473fe19062624f8',
  ],
  arbitrum: [
    '0xe43638797513ef7a6d326a95e8647d86d2f5a099', '0x38e49a617305101216ec6306e3a18065d14bf3a7', '0xadb9d68c613df4aa363b42161e1282117c7b9594', '0xdec1ae3b570ac3c57871bbd7bfeacc807f973bea',
    '0x40899e265a7899968f0f153410321b9175730b00', '0x905f3add52f01a9069218c8d1c11e240aff61d2b', '0x8c6e337da1bd534548c5a9b6ac3d9e4d15fa715a', '0x34975624e992bf5c094ef0cf3344660f7aab9cb3',
    '0xe04f884e8bb9868b6013dead84ad5a3b8cb1df5a',
  ],
};
export const dolomiteContracts = Object.entries(dolomiteDeployments).flatMap(([network, d]) => [d.margin, ...EVERYWHERE, ...ROUTERS[network as NetworkId] ?? [], ...Object.values(d.shares)].map((address): [NetworkId, string] => [network as NetworkId, address.toLowerCase()]));
