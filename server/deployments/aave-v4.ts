// Ethereum deployments pinned from the official Aave address book.
// https://github.com/bgd-labs/aave-address-book/blob/b8c801a413c4b934afaf7976d2ddc5fbada6dce6/src/AaveV4Ethereum.sol
// Includes lending Spokes and ERC-4626 Tokenization Spokes, not treasury infrastructure.
export const AAVE_V4_SPOKES = [
  { label: 'BLUECHIP', address: '0x973a023A77420ba610f06b3858aD991Df6d85A08' },
  {
    label: 'ETHENA CORRELATED',
    address: '0x58131E79531caB1d52301228d1f7b842F26B9649',
  },
  {
    label: 'ETHENA ECOSYSTEM',
    address: '0xba1B3D55D249692b669A164024A838309B7508AF',
  },
  { label: 'FOREX', address: '0xD8B93635b8C6d0fF98CbE90b5988E3F2d1Cd9da1' },
  { label: 'GOLD', address: '0x65407b940966954b23dfA3caA5C0702bB42984DC' },
  {
    label: 'LOMBARD BTC',
    address: '0x7EC68b5695e803e98a21a9A05d744F28b0a7753D',
  },
  { label: 'MAIN', address: '0x94e7A5dCbE816e498b89aB752661904E2F56c485' },
  { label: 'PAXG GOLD', address: '0xAD75cE6354f87F3135cE10621d385d8D1e2562C2' },
  {
    label: 'USDG PENDLE',
    address: '0x956d8e0A89cfa3744428C4641b5a53B56167a7f9',
  },
  { label: 'ETHERFI', address: '0xbF10BDfE177dE0336aFD7fcCF80A904E15386219' },
  { label: 'KELP', address: '0x3131FE68C4722e726fe6B2819ED68e514395B9a4' },
  { label: 'LIDO', address: '0xe1900480ac69f0B296841Cd01cC37546d92F35Cd' },
  {
    label: 'PAXG PAXOS',
    address: '0x115aF1C2db26cD8ECa3f29055E4E424AF4edF616',
  },
  {
    label: 'USDG MAPLE',
    address: '0x774b9655413c34809c1f1b16b654465A89EBE989',
  },
  // The Hub that Sentora curates (@aave-dao/aave-address-book 5.4.1, AaveV4EthereumSentoraCurated).
  {
    label: 'SENTORA RLUSD YIELD',
    address: '0x9EbF0C19BF7dFE859820Cc09E846114b53814e52',
  },
  {
    label: 'SENTORA OUSD YIELD',
    address: '0xbb97b61Ad6747D337E5805F2d159d275BB1f0828',
  },
  {
    label: 'SENTORA BLUECHIP',
    address: '0xA37e7cdC557f3C7f745FB3F337b6439979662c46',
  },
] as const;
export const AAVE_V4_TOKENIZATION_SPOKES = [
  { label: 'CORE WETH', address: '0x7320CF22Ac095bA2a2e0a652F77efB836c2E751b' },
  { label: 'CORE USAT', address: '0x099dE2AE0b5122112549Dc4bB868edb66631e937' },
  {
    label: 'CORE wstETH',
    address: '0xcb0E7dA9c635628f6d4827355AeCa75aB8d3560f',
  },
  {
    label: 'CORE weETH',
    address: '0x559cEc2C840D9DBB18936Afc5E5341D78bfC7Cbe',
  },
  {
    label: 'CORE rsETH',
    address: '0x45a04Ca1A5cbEeA4B44356c75EDd29b33eB2527a',
  },
  { label: 'CORE USDT', address: '0x5eC44a70F309854fe04d495cFE1B5dA63DD1cc73' },
  { label: 'CORE USDC', address: '0x531E90a2376902DE8915789Fcc1075e3B0c153E7' },
  { label: 'CORE GHO', address: '0x58C14a5E061c9bC6926c5b853445290F296C2F7B' },
  {
    label: 'CORE RLUSD',
    address: '0xC8a125AE4275a78AADc53B46Ca10566Bc9B249E0',
  },
  { label: 'CORE USDG', address: '0xAC2435E3C25e8246870D33ce0a26988A46d5DB68' },
  {
    label: 'CORE frxUSD',
    address: '0x2226749630775ee20230Ad65214fB339087eF30D',
  },
  { label: 'CORE EURC', address: '0x6D9e2Cdd61CaF69af99b275704B6e272C41c6718' },
  { label: 'CORE WBTC', address: '0x82A9CC4656784E55Ef2E78F704028B5E1Bfc1732' },
  {
    label: 'CORE cbBTC',
    address: '0x33B41B74366F55327d959FfF6D6b6fBc2853dbB1',
  },
  { label: 'CORE LBTC', address: '0x7961F140B570490849DB878AE222570ea838799d' },
  { label: 'CORE XAUt', address: '0x4E712562fcb5337011398B6C630f55b60641cd5e' },
  { label: 'CORE AAVE', address: '0x0A65197b16C5969F92672051c9C9C0C75B369135' },
  { label: 'CORE LINK', address: '0xE69C2045095C8Ab3E2a7d77de2328faE5baF797c' },
  {
    label: 'CORE cirBTC',
    address: '0x092508a2Eb395cb3861a3fdB65405744d706476f',
  },
  {
    label: 'PLUS PT sUSDE 7MAY2026',
    address: '0x90774889c22D2F2Adf44da1f04C7c95542590df4',
  },
  {
    label: 'PLUS PT USDe 7MAY2026',
    address: '0xdd2Eb78BF9e6aC5068B95aD2d451e8c9Af10ac81',
  },
  {
    label: 'PLUS sUSDe',
    address: '0x24f8c062e1E0451736C1D6E023510DA262a41df4',
  },
  { label: 'PLUS USDe', address: '0x502Cd81da6a8F1785eb2eEE72713B7388E16A854' },
  { label: 'PLUS USDC', address: '0xc94bdd83D2c7655C280655D60954e79E88D4F949' },
  { label: 'PLUS GHO', address: '0xA54382db40EC602c0a173A08f9E86Ed40F9D4D10' },
  { label: 'PLUS USDT', address: '0x80835EB50694EE0e519743f67e5401e6FD300006' },
  {
    label: 'PRIME WETH',
    address: '0x2087513383330B961A3753B47627Bbf149F31c70',
  },
  {
    label: 'PRIME WBTC',
    address: '0x5AE3d87De89CA6Ce501e8317887F71EABED69E18',
  },
  {
    label: 'PRIME cbBTC',
    address: '0xD38098faf52D8E915EdED84fBF30F81C17906938',
  },
  {
    label: 'PRIME wstETH',
    address: '0xFCD3D3C69cd032DE0cc78fE529B7447D2fe7F666',
  },
  {
    label: 'PRIME USDC',
    address: '0x486415fb1F8b062c89ED548f871cf64304AACb31',
  },
  {
    label: 'PRIME USDT',
    address: '0x46c588DD8453aC259c1f6a54b4C9A93C2aC3762D',
  },
  { label: 'PRIME GHO', address: '0x900fD46d565d1ac8995928c0179052ec02a6D0E1' },
  {
    label: 'GLOBAL DOLLAR PT USDG 24SEP2026',
    address: '0x7Df10B4A01350D2A1d95cFbE7c9207d7210A2663',
  },
  {
    label: 'GLOBAL DOLLAR USDC',
    address: '0xaed7c529bD2878170B61C758DfAa215AC7a4FD07',
  },
  {
    label: 'GLOBAL DOLLAR USDT',
    address: '0xa0e97e45C2f89003730E467Bd484fA3eEcE5B4Cf',
  },
  {
    label: 'GLOBAL DOLLAR USDG',
    address: '0x378B4a7c394E22bd562F66eB612165893533c124',
  },
  {
    label: 'GLOBAL DOLLAR PAXG',
    address: '0x6493a23874b506D5Bb6038ea44aE9CC74cD00849',
  },
] as const;

// bgd-labs/aave-address-book/src/AaveV4Arc.sol; mainnet 5042.
export const AAVE_V4_ARC_SPOKES = [
  {
    label: 'MAIN',
    address: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
  },
  {
    label: 'FOREX',
    address: '0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB',
  },
  {
    label: 'USDC MAPLE',
    address: '0x18Dde098d25722C14e09842a6Fa7db6aAFC395a2',
  },
] as const;
export const AAVE_V4_ARC_TOKENIZATION_SPOKES = [
  {
    label: 'CORE USDC',
    address: '0x42EAB64310E1D1c66b4d8aF7C9C4ce253885eB83',
  },
  {
    label: 'CORE EURC',
    address: '0x5A10b1533C0f1f181DC8a428BF5Eb58B08fc8d2c',
  },
  {
    label: 'CORE cirBTC',
    address: '0x83D364DbAf4e7018E0b87dB3FaB3d1d8535a6F13',
  },
  {
    label: 'CORE WETH',
    address: '0xe8B890fea6e1E3915A337eD3136487F2f4f7e59D',
  },
] as const;
// bgd-labs/aave-address-book@967c772c19c63c8728c2a3bcf34f6bd5b0ff9abe, src/AaveV4Base.sol.
// Excludes the treasury Spoke; lending and tokenization use separate contracts.
export const AAVE_V4_BASE_SPOKES = [
  { label: 'MAG7', address: '0x17905Db0e4A3514467539956c084180616AE7B8D' },
] as const;
export const AAVE_V4_BASE_TOKENIZATION_SPOKES = [
  { label: 'EQUITIES USDC', address: '0x7081CE7EB1282c53CF38EA9B622f6269cb8FeFDc' },
] as const;
// bgd-labs/aave-address-book, src/AaveV4Avalanche.sol. Treasury is excluded.
export const AAVE_V4_AVALANCHE_SPOKES = [
  {label: 'MAIN', address: '0x435272CefF93a1E657E8ABfdf0A13e95900A3a56'},
  {label: 'FOREX', address: '0x6a37776B5E026dBdF043b4F933c323C84DD1B514'},
  {label: 'AVAX CORRELATED', address: '0x3b517594277c67307CF2d7CBE6FE1D4399B68c41'},
  {label: 'ETHENA ECOSYSTEM', address: '0xaf22446124e566e54845f65b722E4dCbf12b650A'},
] as const;
export const AAVE_V4_AVALANCHE_TOKENIZATION_SPOKES = [
  {label: 'CORE WAVAX', address: '0x1604D602f8A05CBA2d8Ff5d14DE4C3498f15B6B4'},
  {label: 'CORE BTCb', address: '0x7cd3Ccc737f442050a861EC6b00768AE96B2F58E'},
  {label: 'CORE USDC', address: '0x01D7f7B7CE2123192fECC20bd1caF3e4d9e4C10D'},
  {label: 'CORE USDt', address: '0x2E4BA06fF97E10D09FA4F5a270e97301eae729A9'},
  {label: 'CORE WETHe', address: '0xF5c849468318c8D5670020fdb96ae135FED37070'},
  {label: 'CORE EURC', address: '0x7b538a1840EAf2Ed92EEB67eE744AE627335e201'},
  {label: 'CORE sAVAX', address: '0x6c27A7435040B7cC512319d5690BeEF234dfE76e'},
  {label: 'CORE USAT', address: '0x653F2541E7d51a846e92fA6F7866bA92e465a379'},
] as const;
export function aaveV4Deployment(network: import('../../src/types.js').NetworkId) {
  const deployments = {
    avalanche: {name: 'Avalanche', spokes: AAVE_V4_AVALANCHE_SPOKES, tokenizations: AAVE_V4_AVALANCHE_TOKENIZATION_SPOKES},
    ethereum: { name: 'Ethereum', spokes: AAVE_V4_SPOKES, tokenizations: AAVE_V4_TOKENIZATION_SPOKES },
    arc: { name: 'Arc', spokes: AAVE_V4_ARC_SPOKES, tokenizations: AAVE_V4_ARC_TOKENIZATION_SPOKES },
    base: { name: 'Base', spokes: AAVE_V4_BASE_SPOKES, tokenizations: AAVE_V4_BASE_TOKENIZATION_SPOKES },
  };
  const deployment = deployments[network as keyof typeof deployments];
  const spokes = deployment?.spokes ?? [], tokenizations = deployment?.tokenizations ?? [];
  return { spokes, tokenizations, coverage: `${deployment?.name ?? network}: ${spokes.length} verified Aave v4 lending Spokes and ${tokenizations.length} tokenized-deposit contracts. Direct holdings only.` };
}
