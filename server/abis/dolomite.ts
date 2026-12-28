import { parseAbi } from 'viem';
/** DolomiteMargin (https://docs.dolomite.io/developer-documentation/dolomite-margin-getters). Prices have 36 places less the coin's own, all other parts of one have 18. */
export const dolomiteAbi = parseAbi([
  'struct Account { address owner; uint256 number; }', 'struct Part { uint256 value; }', 'struct Par { bool sign; uint128 value; }', 'struct Wei { bool sign; uint256 value; }',
  'struct Total { uint128 borrow; uint128 supply; }', 'struct Index { uint112 borrow; uint112 supply; uint32 lastUpdate; }',
  'function getNumMarkets() view returns (uint256)', 'function getMarketTokenAddress(uint256 market) view returns (address)',
  'function getAccountBalances(Account account) view returns (uint256[] markets, address[] tokens, Par[] par, Wei[] amounts)',
  'function getAdjustedAccountValues(Account account) view returns (Part supplied, Part borrowed)',
  'function getMarginRatio() view returns (Part)', 'function getEarningsRate() view returns (Part)', 'function getLiquidationSpreadForPair(uint256 held, uint256 owed) view returns (Part)',
  'function getMarketTotalPar(uint256 market) view returns (Total)', 'function getMarketCurrentIndex(uint256 market) view returns (Index)', 'function getMarketPrice(uint256 market) view returns (Part)',
  'function getMarketInterestRate(uint256 market) view returns (Part)', 'function getMarketInterestSetter(uint256 market) view returns (address)',
  'function getMarketMarginPremium(uint256 market) view returns (Part)', 'function getMarketSpreadPremium(uint256 market) view returns (Part)', 'function getLiquidationSpread() view returns (Part)',
  // Only where limits can be set for one account.
  'function getMarketEarningsRateOverride(uint256 market) view returns (Part)', 'function getMarginRatioForAccount(Account account) view returns (Part)',
  'function getMarginRatioOverrideByAccount(Account account) view returns (Part)', 'function getLiquidationSpreadForAccountAndPair(Account account, uint256 held, uint256 owed) view returns (Part)',
]);
/** The coin that stands for another one in a vault of its own. Each wallet has its own vault for it. */
export const dolomiteCoinAbi = parseAbi([
  'function UNDERLYING_TOKEN() view returns (address)', 'function getVaultByAccount(address account) view returns (address)', 'function balanceOf(address account) view returns (uint256)',
  'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
]);
/** Two lines: `lowerOptimalPercent` a year at the bend, and `upperOptimalPercent` on top of it when everything is lent out. */
export const dolomiteRateAbi = parseAbi(['struct Lines { uint256 lowerOptimalPercent; uint256 upperOptimalPercent; uint256 optimalUtilization; }', 'function getSettingsByToken(address token) view returns (Lines)']);
