// Ethereum mainnet. Confirmed via shareToken(), asset(), lpTokenAddress(), sUSD3() and factory().
export const vaults = {
  re: '0x4691c475be804fa85f91c2d6d0adf03114de3093',
  reUSD: '0x5086bf358635b81d8c47c66d1c8b9e567db70c72',
  usdx: '0xa1fa7777974312f7d801a8880714a218f76233f8',
  susdx: '0xeb892628d1e58bc475a6dcb7f5dbc4f591632aa4',
  origin: '0xad958c4c0c90bf0216e0f5472f074a9ab30f595f',
  ogUSDx: '0x29e0fd0771bfab37897e7f9ae8c5eba7caaf0bfd',
  usd3: '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc',
  susd3: '0xf689555121e529ff0463e191f9bd9d1e496164a7',
  helper: '0x2a66f992bf227d2e50ef19edd21503c3c4f3f682',
  marginHelper: '0x061654840ae779b902d3a4d615de1ceda4da01ce',
  factory: '0x95431c2fbfe3e0f17a61ef1d7601eb34ae6cd6ba',
  usdc: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  usdt: '0xdac17f958d2ee523a2206206994597c13d831ec7',
} as const;

export const stableVaults = {
  're-protocol': { name: 'Re Protocol', coverage: 'Ethereum · Insurance Capital Layer reUSD shares held directly. Off-chain redemption requests excluded.' },
  axis: { name: 'Axis', coverage: 'Ethereum · sUSDx, pending and claimable USDx, Axis Origin shares and dated claims within 30 days either side of this block.' },
  '3jane': { name: '3Jane', coverage: 'Ethereum · USD3, sUSD3 and LCC vault margin. Funding commitments are contingent and excluded from balances. Credit lines and unclaimed rewards excluded.' },
};
