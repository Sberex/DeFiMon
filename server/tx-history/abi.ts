import { parseAbi, toEventSelector, type AbiEvent } from 'viem';
/**
 * Events the transaction history engine reads. Signatures are the protocols' own:
 * ERC-20/WETH9; Aave v3 Pool (aave-dao/aave-v3-origin IPool) and v2 LendingPool (aave/protocol-v2 ILendingPool); Aave v4 Spoke/Hub (aave/aave-v4@8be3e0d ISpoke/IHub);
 * Compound v3 Comet (compound-finance/comet CometMainInterface); Morpho Blue (morpho-org/morpho-blue EventsLib, also
 * used by Lido Lend); Fluid vault T1 and Liquidity LogOperate (Instadapp/fluid-contracts-public); ERC-4626/ERC-7540;
 * LayerZero OFT; Merkl Distributor Claimed; Euler v2 EVault (euler-xyz/euler-vault-kit Events.sol: Borrow, Repay, VaultStatus).
 */
export const historyAbi = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Deposit(address indexed dst, uint256 wad)',
  'event Withdrawal(address indexed src, uint256 wad)',
  // Aave v3 Pool
  'event Supply(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint16 indexed referralCode)',
  'event Withdraw(address indexed reserve, address indexed user, address indexed to, uint256 amount)',
  'event Borrow(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint8 interestRateMode, uint256 borrowRate, uint16 indexed referralCode)',
  'event Repay(address indexed reserve, address indexed user, address indexed repayer, uint256 amount, bool useATokens)',
  'event LiquidationCall(address indexed collateralAsset, address indexed debtAsset, address indexed user, uint256 debtToCover, uint256 liquidatedCollateralAmount, address liquidator, bool receiveAToken)',
  'event ReserveDataUpdated(address indexed reserve, uint256 liquidityRate, uint256 stableBorrowRate, uint256 variableBorrowRate, uint256 liquidityIndex, uint256 variableBorrowIndex)',
  'event BalanceTransfer(address indexed from, address indexed to, uint256 value, uint256 index)',
  // Aave v2 LendingPool, where they differ from v3 (aave/protocol-v2 ILendingPool)
  'event Deposit(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint16 indexed referral)',
  'event Borrow(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint256 borrowRateMode, uint256 borrowRate, uint16 indexed referral)',
  'event Repay(address indexed reserve, address indexed user, address indexed repayer, uint256 amount)',
  // Aave v1 LendingPool (aave/aave-protocol LendingPool.sol)
  'event Borrow(address indexed _reserve, address indexed _user, uint256 _amount, uint256 _borrowRateMode, uint256 _borrowRate, uint256 _originationFee, uint256 _borrowBalanceIncrease, uint16 indexed _referral, uint256 _timestamp)',
  'event Repay(address indexed _reserve, address indexed _user, address indexed _repayer, uint256 _amountMinusFees, uint256 _fees, uint256 _borrowBalanceIncrease, uint256 _timestamp)',
  // Aave v4 Spoke and Hub
  'event LiquidationCall(uint256 indexed collateralReserveId, uint256 indexed debtReserveId, address indexed user, address liquidator, bool receiveShares, uint256 debtAmountRestored, uint256 drawnSharesLiquidated, (int256 sharesDelta, int256 offsetRayDelta, uint256 restoredPremiumRay) premiumDelta, uint256 collateralAmountRemoved, uint256 collateralSharesLiquidated, uint256 collateralSharesToLiquidator)',
  'event Supply(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 suppliedShares, uint256 suppliedAmount)',
  'event Withdraw(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 withdrawnShares, uint256 withdrawnAmount)',
  'event Borrow(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 drawnShares, uint256 drawnAmount)',
  'event Repay(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 drawnShares, uint256 totalAmountRepaid, (int256 sharesDelta, int256 offsetDeltaRay, uint256 restoredPremiumRay) premiumDelta)',
  'event UpdateAsset(uint256 indexed assetId, uint256 drawnIndex, uint256 drawnRate, uint256 accruedFees)',
  // Compound v3
  'event Supply(address indexed from, address indexed dst, uint256 amount)',
  'event Withdraw(address indexed src, address indexed to, uint256 amount)',
  'event SupplyCollateral(address indexed from, address indexed dst, address indexed asset, uint256 amount)',
  'event WithdrawCollateral(address indexed src, address indexed to, address indexed asset, uint256 amount)',
  'event AbsorbDebt(address indexed absorber, address indexed borrower, uint256 basePaidOut, uint256 usdValue)',
  'event AbsorbCollateral(address indexed absorber, address indexed borrower, address indexed asset, uint256 collateralAbsorbed, uint256 usdValue)',
  // Morpho Blue / Lido Lend
  'event Supply(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares)',
  'event Withdraw(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)',
  'event Borrow(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)',
  'event Repay(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares)',
  'event SupplyCollateral(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets)',
  'event WithdrawCollateral(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets)',
  'event Liquidate(bytes32 indexed id, address indexed caller, address indexed borrower, uint256 repaidAssets, uint256 repaidShares, uint256 seizedAssets, uint256 badDebtAssets, uint256 badDebtShares)',
  'event AccrueInterest(bytes32 indexed id, uint256 prevBorrowRate, uint256 interest, uint256 feeShares)',
  // Fluid
  'event LogOperate(address user_, uint256 nftId_, int256 colAmt_, int256 debtAmt_, address to_)',
  'event LogOperate(address indexed user, address indexed token, int256 supplyAmount, int256 borrowAmount, address withdrawTo, address borrowTo, uint256 totalAmounts, uint256 exchangePricesAndConfig)',
  // ERC-4626 / ERC-7540
  'event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)',
  'event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)',
  'event RedeemRequest(address indexed controller, address indexed owner, uint256 indexed requestId, address sender, uint256 shares)',
  // Euler v2 EVault (deposits and withdrawals use the ERC-4626 events above; accounts are EVC sub-accounts)
  'event Borrow(address indexed account, uint256 assets)',
  'event Repay(address indexed account, uint256 assets)',
  'event VaultStatus(uint256 totalShares, uint256 totalBorrows, uint256 accumulatedFees, uint256 cash, uint256 interestAccumulator, uint256 interestRate, uint256 timestamp)',
  // Curve loan controllers (crvUSD and LlamaLend v1, curvefi/curve-stablecoin contracts/Controller.vy) and their AMM's rate
  'event UserState(address indexed user, uint256 collateral, uint256 debt, int256 n1, int256 n2, uint256 liquidation_discount)',
  'event Borrow(address indexed user, uint256 collateral_increase, uint256 loan_increase)',
  'event Repay(address indexed user, uint256 collateral_decrease, uint256 loan_decrease)',
  'event RemoveCollateral(address indexed user, uint256 collateral_decrease)',
  'event Liquidate(address indexed liquidator, address indexed user, uint256 collateral_received, uint256 stablecoin_received, uint256 debt)',
  'event SetRate(uint256 rate, uint256 rate_mul, uint256 time)',
  // Fraxlend pairs: loans (FraxFinance/fraxlend FraxlendPairCore; lending shares are ERC-4626 shares). AddInterest lost one field in the second version.
  'event AddCollateral(address indexed sender, address indexed borrower, uint256 collateralAmount)',
  'event RemoveCollateral(address indexed sender, uint256 collateralAmount, address indexed receiver, address indexed borrower)',
  'event BorrowAsset(address indexed borrower, address indexed receiver, uint256 borrowAmount, uint256 sharesAdded)',
  'event RepayAsset(address indexed payer, address indexed borrower, uint256 amountToRepay, uint256 shares)',
  'event AddInterest(uint256 interestEarned, uint256 rate, uint256 deltaTime, uint256 feesAmount, uint256 feesShare)',
  'event AddInterest(uint256 interestEarned, uint256 rate, uint256 feesAmount, uint256 feesShare)',
  // Bridges and rewards
  'event OFTSent(bytes32 indexed guid, uint32 dstEid, address indexed fromAddress, uint256 amountSentLD, uint256 amountReceivedLD)',
  'event OFTReceived(bytes32 indexed guid, uint32 srcEid, address indexed toAddress, uint256 amountReceivedLD)',
  'event DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller, uint256 maxFee, uint32 indexed minFinalityThreshold, bytes hookData)',
  'event MintAndWithdraw(address indexed mintRecipient, uint256 amount, address indexed mintToken, uint256 feeCollected)',
  'event Claimed(address indexed user, address indexed token, uint256 amount)',
]);
/** Events keyed by topic0 and by the number of indexed topics (some protocols reuse a name with other arguments). */
export const eventsByTopic = new Map<string, AbiEvent>();
for (const item of historyAbi) if (item.type === 'event') eventsByTopic.set(toEventSelector(item), item);
export const TOPIC = Object.fromEntries([...eventsByTopic].map(([topic, e]) => [`${e.name}(${e.inputs.map(i => i.type).join(',')})`, topic])) as Record<string, string>;
export const RATE_RAY = 10n ** 27n;
