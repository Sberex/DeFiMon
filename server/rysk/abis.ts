import { parseAbi, parseAbiItem } from 'viem';
export const abi = parseAbi([
  'function controller() view returns (address)',
  'function factory() view returns (address)',
  'function marginPool() view returns (address)',
  'function mmarket() view returns (address)',
  'function implementation() view returns (address)',
  'function addressbook() view returns (address)',
  'function getController() view returns (address)',
  'function getControllerLogic() view returns (address)',
  'function getOracle() view returns (address)',
  'function getOtokenFactory() view returns (address)',
  'function getMarginPool() view returns (address)',
  'function getMarginCalculator() view returns (address)',
  'function getWhitelist() view returns (address)',
  'function getAccountVaultCounter(address) view returns (uint256)',
  'function getVaultWithDetails(address,uint256) view returns ((address[] shorts,address[] longs,address[] collateral,uint256[] quantities,uint256[] longAmounts,uint256[] balances),uint256,uint256)',
  'function getOtokenDetails() view returns (address,address,address,uint256,uint256,bool,bool)',
  'function getOtoken(address,address,address,uint256,uint256,bool,bool) view returns (address)',
  'function getExpiryPrice(address,uint256) view returns (uint256,bool)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
]);
export const minted = parseAbiItem(
  'event ShortOtokenMinted(address indexed series,address indexed owner,address indexed recipient,uint256 vault,uint256 amount)',
);
export const settled = parseAbiItem(
  'event VaultSettled(address indexed owner,address indexed series,address recipient,uint256 collateralPayout,uint256 strikePayout,uint256 vault,uint256 indexed kind)',
);
export const transfer = parseAbiItem('event Transfer(address indexed from,address indexed to,uint256 value)');
export const deposited = parseAbiItem(
  'event CollateralAssetDeposited(address indexed asset,address indexed owner,address indexed from,uint256 vault,uint256 amount)',
);
export const opened = parseAbiItem('event VaultOpened(address indexed owner,uint256 vault,uint256 indexed kind)');
