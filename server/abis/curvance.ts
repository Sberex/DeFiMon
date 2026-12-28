import { parseAbi } from 'viem';
/** The helper contract that reads all markets at once (https://docs.curvance.com/app/developer-docs/protocol-reader). */
export const curvanceReaderAbi = parseAbi([
  'struct TokenFacts { address _address; string name; string symbol; uint8 decimals; uint256 totalSupply; }',
  'struct StaticToken { address _address; string name; string symbol; uint8 decimals; TokenFacts asset; uint256 collateralCap; uint256 debtCap; bool isListed; bool mintPaused; bool collateralizationPaused; bool borrowPaused; bool isBorrowable; uint256 collRatio; uint256 maxLeverage; uint256 collReqSoft; uint256 collReqHard; uint256 liqIncBase; uint256 liqIncCurve; uint256 liqIncMin; uint256 liqIncMax; uint256 closeFactorBase; uint256 closeFactorCurve; uint256 closeFactorMin; uint256 closeFactorMax; uint256[2] adapters; uint256 irmTargetRate; uint256 irmMaxRate; uint256 irmTargetUtilization; uint256 interestFee; }',
  'struct StaticMarket { address _address; uint256[] adapters; uint256 cooldownLength; StaticToken[] tokens; }',
  'struct DynamicToken { address _address; uint256 totalSupply; uint256 exchangeRate; uint256 totalAssets; uint256 collateral; uint256 debt; uint256 sharePrice; uint256 assetPrice; uint256 sharePriceLower; uint256 assetPriceLower; uint256 borrowRate; uint256 predictedBorrowRate; uint256 utilizationRate; uint256 supplyRate; uint256 liquidity; }',
  'struct DynamicMarket { address _address; DynamicToken[] tokens; }',
  'struct UserToken { address _address; uint256 userAssetBalance; uint256 userShareBalance; uint256 userUnderlyingBalance; uint256 userCollateral; uint256 userDebt; uint256 liquidationPrice; }',
  'struct UserMarket { address _address; uint256 collateral; uint256 maxDebt; uint256 debt; uint256 positionHealth; uint256 cooldown; bool errorCodeHit; UserToken[] tokens; }',
  'struct UserLock { uint256 lockIndex; uint256 amount; uint256 unlockTime; }',
  'struct UserData { UserLock[] locks; UserMarket[] markets; }',
  'function getStaticMarketData() view returns (StaticMarket[])', 'function getDynamicMarketData() view returns (DynamicMarket[])', 'function getUserData(address account) view returns (UserData)',
]);
/** `exchangeRateUpdated` adds the open interest of a market first. The other answers of the contracts leave it out. */
export const curvanceTokenAbi = parseAbi([
  'function exchangeRateUpdated() returns (uint256)', 'function getYieldInformation() view returns (uint256 vestingRate, uint256 vestingEnd, uint256 lastVestingClaim, uint256 debtIndex)',
  'function IRM() view returns (address)', 'function assetsHeld() view returns (uint256)', 'function marketOutstandingDebt() view returns (uint256)',
]);
/** An auction may close a loan sooner than its limit says: at 9,990 of 10,000 in most markets, at 9,950 where the coins move freely. */
export const curvanceMarketAbi = parseAbi(['function AUCTION_BUFFER() view returns (uint256)']);
export const curvanceRateAbi = parseAbi([
  'function ratesConfig() view returns (uint256 baseRatePerSecond, uint256 vertexRatePerSecond, uint256 vertexStart, uint256 increaseThresholdStart, uint256 decreaseThresholdEnd, uint256 adjustmentVelocity, uint256 decayPerAdjustment, uint256 vertexMultiplierMax)',
  'function vertexMultiplier() view returns (uint256)', 'function ADJUSTMENT_RATE() view returns (uint256)',
]);
