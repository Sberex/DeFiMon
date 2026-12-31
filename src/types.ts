export type TokenCategory = 'Other' | 'Stablecoin' | 'Savings stablecoin';
export type NetworkId = 'ethereum' | 'plasma' | 'arbitrum' | 'base' | 'bsc' | 'arc' | 'monad' | 'avalanche' | 'hyperevm' | 'robinhood' | 'polygon' | 'optimism';
export type RateNetworkId = NetworkId;
export type RateChainName = ChainName;
export type ChainName = 'Ethereum' | 'Plasma' | 'Arbitrum' | 'Base' | 'Binance Smart Chain' | 'Arc' | 'Monad' | 'Avalanche' | 'HyperEVM' | 'Robinhood Chain' | 'Polygon' | 'Optimism';
export type ExtraTokens = Partial<Record<NetworkId, string[]>>;
export interface PendleContractReference { kind: 'PT' | 'YT' | 'SY' | 'LP'; chainId: number; ptAddress: string | null; ytAddress: string | null; syAddress: string; marketAddresses: string[]; expiry: string | null; relatedPairs: { ptAddress: string; ytAddress: string; expiry: string }[]; redemptionAssets?: string[];
  /** Pendle's explicit underlying asset (chain + contract) from the registry; PT/YT/SY/LP inherit its token-config category and peg. */
  underlyingAsset?: { chainId: number; address: string; symbol: string } }
export interface UsdPriceSource {
  /** `market`: DefiLlama. `lender`: no market price is known, so the price of the lender named in `description` counts everywhere. */
  kind: 'chainlink' | 'robinhood' | 'market' | 'lender'; network: NetworkId; address: string; description: string;
  blockNumber: string | null; updatedAt: string | null; status: 'ok' | 'unavailable'; quoteFeed?: string;
}
export interface WalletToken {
  usdPriceSource?: UsdPriceSource;
  address: string; symbol: string; balance: number | null; priceUsd: number | null; valueUsd: number | null;
  excludedReason?: string; category?: TokenCategory;
  pendleReference?: PendleContractReference;
  pendle?: PendleTokenInfo;
  pendleLp?: PendleLpInfo;
  intrinsicSupplyRate?: IntrinsicRate; interestBearing?: boolean;
  /** What Merkl pays for holding this coin. */
  merklSupplyRate?: MerklAprQuote;
}
export interface PendleLpAsset { address: string; symbol: string; balance: number | null; valueUsd: number | null }
export interface PendleLpInfo {
  marketAddress: string; syAddress: string; blockNumber: string; expiry: number | null; matured: boolean | null;
  syBalance: number | null; assets: PendleLpAsset[]; rewards: PendleLpAsset[];
  capitalValueUsd: number | null; rewardsValueUsd: number | null; valueComplete: boolean; notes: string[];
}
export interface PendleTokenInfo {
  kind: 'PT' | 'YT'; name: string; marketAddress: string; syAddress: string;
  quoteAsset: { address: string; symbol: string }; oraclePrice: number | null; quoteValue: number | null;
  impliedApy: number | null; underlyingApy: number | null; tvlUsd: number | null;
  expiry: number | null; matured: boolean | null; oracleAddress: string; blockNumber: string;
  marketUpdatedAt: string | null; notes: string[];
}
export interface PendleCoverage {
  status: 'ok' | 'partial' | 'error'; coverage: string; message?: string; marketCount: number; blockNumber: string | null; balanceDiscoveryComplete?: boolean;
  lpBalanceDiscoveryComplete?: boolean;
  /** PT/YT-only and LP-only warnings, shown on the matching Pendle cards. */
  pyMessage?: string; lpMessage?: string;
}
export interface WalletBalances {
  chain: ChainName; status: 'ok' | 'partial' | 'error'; tokens: WalletToken[];
  pricedValueUsd: number | null; unpricedCount: number; coverage: string; message?: string; pendle?: PendleCoverage;
  /** Status and warnings for the Wallet tokens tables only, without Pendle LP/PT/YT issues (those are shown in the Pendle section). */
  tokensStatus?: 'ok' | 'partial' | 'error'; tokensMessage?: string; interestDiscoveryComplete?: boolean; interestDiscoveryIssues?: string[];
}
export type Risk = 'no-debt' | 'lower' | 'watch' | 'high' | 'liquidatable' | 'unknown';
export interface InterestRate {
  apr: number | null; note: string; estimated?: boolean;
  /** A Pendle PT: the yearly rate with interest on interest that Pendle names. `apr` is the same growth as a simple yearly rate. */ impliedApy?: number;
  pendlePt?: { network: NetworkId; marketAddress: string | null; expiry: number | null; updatedAt: string | null };
}
export interface IntrinsicRate extends InterestRate {
  /** Time the server verified this quote; distinct from oracle observation time. */
  verifiedAt?: string;
  /** The coin's growth over the last 30 days, where `apr` is what its issuer publishes for now. Null when it could not be read, left out when `apr` itself is measured over 30 days. */ apr30d?: number | null;
  source: { chain: RateChainName; oracle: string; kind?: 'chainlink' | 'erc4626' | 'boring-accountant' | 'avant-price-storage' | 'staked-share' | 'unavailable' | 'lido' | 'pendle' | 'lista'; url?: string; label?: string; startBlockNumber?: string; windowDays?: number; blockNumber?: string; startRound?: string; endRound?: string; startTimestamp?: number; endTimestamp?: number; startRate?: number; endRate?: number };
}
export interface Asset {
  usdPriceSource?: UsdPriceSource;
  /** Protocol risk oracle quote, retained independently of USD reporting prices. */
  protocolPriceUsd?: number | null;
  pendleReference?: PendleContractReference;
  symbol: string; address: string; supplied: number; borrowed: number; priceUsd: number | null;
  collateral: boolean; liquidationThreshold: number | null; liquidationPriceUsd: number | null;
  /** Pledged amount when a row combines pledged collateral and ordinary deposits. */
  collateralSupplied?: number;
  /** Actual protocol LLTV when the calculation factor is weighted across balances. */
  lltv?: number; lltvNote?: string;
  priceSource?: 'fluid-oracle' | 'euler-oracle';
  supplyRate?: InterestRate; borrowRate?: InterestRate; intrinsicSupplyRate?: IntrinsicRate;
  /** How the rate of this loan moves with its pool (src/loan-rate.ts). Null when it could not be read, left out without a loan. */
  loanRate?: import('./loan-rate').LoanRateModel | null;
  /** What this loan's market charged on average over the last 30 days, before rewards. Null when not known, left out without a loan. */
  borrowRate30d?: number | null;
  /** What this deposit's borrowers paid it on average over the last 30 days, before rewards and without the coin's own growth. Null when not known, left out when the deposit is not lent out. */
  supplyRate30d?: number | null;
  /** A deposit that its protocol lends to others: coins the pool has left to pay out now. Null when that could not be read, left out when the deposit is not lent out. */
  poolFree?: number | null;
  /** The part of everything lent in a shared pool that its own books call lost (src/pool-loss.ts). Null when it could not be read, left out when the pool keeps no such count. */
  poolLoss?: number | null;
  /** The pool's lost loans still add interest there, so its rate promises money that nobody pays. */
  paperInterest?: true;
  /** Coins of a deposit that its borrowers can't pay back. They are owed on paper only and are not in `supplied` (Manifest rule 88). */
  uncovered?: number;
  /** Native Aave v3 variable debt; receipt-based incentives exclude stable-rate debt. */
  aaveVariableBorrowed?: number;
  merklSupplyRate?: MerklAprQuote; merklBorrowRate?: MerklAprQuote;
  /** Euler: the vaults behind this row, because one coin can lie in several. */
  eulerVaults?: { address: string; supplied: number; borrowed: number }[];
  /** Lenders with Compound v2's code, Curvance and Dolomite: the markets this coin is lent to or borrowed from. Two of them can hold the same coin. */
  ctokens?: { market: string; supplied: number; borrowed: number }[];
  v4Reserves?: { hub: string; assetId: string; supplied: number; borrowed: number }[];
}
export interface Position {
  protocolDebtUsd?: number | null;
  /** The asset a lender counts in when that is not USD (WETH for Compound's WETH markets). Its prices, debt and liquidation prices are in this asset until the USD valuation converts them and removes the mark. */
  priceUnit?: string;
  id: string; label: string; suppliedUsd: number | null; debtUsd: number | null; healthFactor: number | null;
  risk: Risk; assets: Asset[]; notes: string[];
  /** The kind of loan, when it has health-factor bands of its own (config/config.json `riskLevels`, server/risk.ts). `pegged`: supply and borrow all follow one price (a currency, ETH or BTC). The coins of `riskLevels.alsoPegged` get this only where their past prices are known (server/risk-outlook.ts). */
  riskBands?: import('./risk-outlook').LoanGroup;
  /** A currency such as USD, ETH, BTC, or a coin of `riskLevels.alsoPegged` (config/config.json). */
  pegFamily?: string;
  /** What interest and past prices say about this loan, and whether they made its label stricter (src/risk-outlook.ts). */
  riskOutlook?: import('./risk-outlook').RiskOutlook;
  /** Fluid: one share of the trading pool behind the collateral or the loan, now and 30 days ago (src/pool-trading.ts). */
  poolShares?: import('./pool-trading').PoolShares;
  /** The lender lets anybody close this loan at any time, at any health factor (a closed market at Compound v2, a forced wind-down at Venus). */
  closableAnyTime?: true;
  /** A claim or a loan with an end date: what is due, when, and at which rate (src/fixed-term.ts). Balances here are today's value of it. */
  term?: import('./fixed-term').FixedTerm;
  /** The lender closes this loan when the debt passes a number of coins, whatever the collateral is worth (src/treasury-loan.ts). `healthFactor` is then that number divided by the debt. */
  debtLimit?: import('./treasury-loan').DebtLimit;
  /** The health factor at the market's prices, beside the lender's own (src/market-health.ts). */
  marketHealth?: import('./market-health').MarketHealth;
  /** Unweighted pledged collateral value; uses reporting prices when configured. */
  collateralValueUsd?: number | null;
  vault?: { address: string; version: 1 | 2; roles: { role: 'creator' | 'curator' | 'owner'; source: 'onchain' | 'api' }[]; totalAssets: number | null; totalAssetsUsd: number | null };
  marketAddress?: string;
  depositOnly?: boolean;
  morphoMarket?: { loanAsset: { address: string; symbol: string }; collateralAsset: { address: string; symbol: string } | null; supplyOnly: boolean };
  collateralOracleChecks?: { asset: string; oracle: string; status: 'ok' | 'unavailable' | 'zero' }[];
  /** What the borrowers behind a deposit can pay back. Left out when nothing pointed to a loss. */
  covered?: import('./covered-part').CoveredDeposit;
  riskAssessment?: { reasons: string[] };
  receiptTokens?: string[];
  liquidationModel?: 'linear' | 'oracle-ratio' | 'unavailable';
  liquidationQuote?: { current: number; threshold: number; unit: string };
  /** What this lender's own rules take when it closes the loan by force. Left out when they could not be read. */
  forcedSale?: import('./forced-sale').ForcedSaleRule;
  /** Curve: where the exchange of the collateral starts and ends, measured from the lender's price now. */
  exchangeBand?: import('./forced-sale').ExchangeBand;
}
export interface ProtocolResult {
  id: string; name: string; status: 'ok' | 'partial' | 'error' | 'not-integrated'; coverage: string;
  message?: string; positions: Position[];
  /** Coins of the lender itself that wait for this wallet (src/lender-rewards.ts). Null when they could not be read, left out where a lender pays none. */
  rewards?: import('./lender-rewards').LenderReward[] | null;
  /** Personal holdings discovery is independent of optional owner/curator listings. */
  balanceDiscoveryComplete?: boolean;
  chain?: ChainName;
}
export interface Portfolio {
  rysk?: import('./rysk').RyskResult[];
  /** Hyperliquid's own exchange, read once for a check of all networks. */
  hyperliquid?: import('./hyperliquid').HyperliquidResult;
  /** Other exchanges where this wallet trades with margin, or that could not be read (src/exchanges.ts). */
  exchanges?: import('./exchanges').ExchangeResult[];
  /** What the coins of the open trades did on two hard days, for "What if". */ tradingDays?: import('./bad-day').TradingDays;
  uniswap?: import('./uniswap').UniswapResult[];
  /** Liquidity pools of every other exchange (src/pools.ts). */
  liquidity?: import('./pools').PoolResult[];
  walletHistory?: import('./wallet-history').WalletHistoryResponse;
  address: string; chain: ChainName | 'Ethereum + Plasma' | 'Ethereum + Plasma + Arbitrum' | 'Ethereum + Plasma + Arbitrum + Base' | 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain' | 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc' | 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad' | 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche' | 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM' | 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM + Robinhood Chain' | 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM + Robinhood Chain + Polygon' | 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM + Robinhood Chain + Polygon + Optimism'; blockNumber: string | null; updatedAt: string;
  /** Merkl programmes at this wallet's places (src/merkl-wallet.ts). Missing in checks saved before 25 December 2026. */
  merkl?: import('./merkl-wallet').WalletMerkl;
  protocols: ProtocolResult[];
  wallets?: WalletBalances[];
  networks?: { chain: ChainName; blockNumber: string | null; updatedAt: string; status: 'ok' | 'error'; message?: string }[];
}
export interface MerklTokenReward {
  usdPriceSource?: UsdPriceSource;
  address: string; symbol: string; decimals: number;
  unclaimed: number; pending: number; unclaimedRaw: string; pendingRaw: string;
  priceUsd: number | null; unclaimedUsd: number | null; pendingUsd: number | null;
}
export interface MerklNetworkRewards {
  chain: ChainName; status: 'ok' | 'partial' | 'error'; rewards: MerklTokenReward[];
  unclaimedUsd: number | null; pendingUsd: number | null; message?: string; disputeUntil?: number;
}
export interface MerklRewards {
  address: string; updatedAt: string; status: 'ok' | 'partial' | 'error';
  networks: MerklNetworkRewards[]; message?: string;
  aprStatus?: 'ok' | 'partial' | 'error'; opportunities?: MerklOpportunity[]; aprMessage?: string;
}
export interface MerklAprQuote extends InterestRate {
  components: { id: string; name: string; listedApr: number; appliedApr: number; note: string; url?: string; endsAt?: string }[];
}
/** One reward on Merkl's own list of what a wallet earns now. `rules` exist only in checks saved before 25 December 2026. */
export interface MerklOpportunity {
  id: string; chainId: number; protocol: string; type: string; action: 'LEND' | 'BORROW' | 'OTHER';
  name: string; identifier: string; tokens: string[]; apr: number;
  status: 'ready' | 'unsupported'; reason?: string;
  /** Dollars that Merkl paid this wallet for it on the last whole day in UTC. Missing when that is not known. */ paidUsd?: number;
  rules?: MerklMorphoCollateralRules | MerklV3Rules | { kind: 'fluid-vault'; vault: string } | { kind: 'aave-v4-net-borrow'; hubs: MerklV4Hub[] } | { kind: 'aave-v4-net-lend'; hubs: MerklV4Hub[]; healthFactorHooks: { spoke: string; maximum: number }[] };
}
export interface MerklMorphoCollateralRules {kind:'morpho-collateral';market:string;collateral:string;loan:string;lltv:string;core?:string}
export interface MerklV3Rules { kind:'aave-v3'; side:'LEND'|'BORROW'; net:boolean; target:{wrapper:string;underlying:string}; offsets:{wrapper:string;underlying:string}[]; excludedBorrowings:{wrapper:string;underlying:string}[]; pool?:string; requiredPool?:string; maximumHealthFactor?:number }
export interface MerklV4Hub { address: string; borrowAssets: { id: string; token: string }[]; supplyAssets: { id: string; token: string }[] }
