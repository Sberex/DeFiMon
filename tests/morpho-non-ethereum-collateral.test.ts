import { expect, it } from 'vitest';
import { encodeAbiParameters, parseAbiParameters, keccak256, type Address } from 'viem';
import { configuredContracts, verifyIndexedMarket } from '../scripts/discover-morpho-missing-collateral';
import { nonEthereumNetworks } from '../scripts/discover-morpho-non-ethereum-collateral';
const loan = '0x1111111111111111111111111111111111111111' as Address, collateral = '0x2222222222222222222222222222222222222222' as Address, oracle = '0x3333333333333333333333333333333333333333' as Address, irm = '0x4444444444444444444444444444444444444444' as Address;
const params = { loanToken: loan, collateralToken: collateral, oracle, irm, lltv: 915000000000000000n };
const marketId = keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'), [loan, collateral, oracle, irm, params.lltv]));
const asset = (address: Address) => ({ address, decimals: 18, name: 'Asset', symbol: 'TOKEN' });
const row = { marketId, collateralAsset: asset(collateral), loanAsset: asset(loan), oracle: { address: oracle } };
it('compares the exact collateral contract on its own chain across all token categories', () => {
  const config = { ETH_ONLY: { ethereum: collateral, _category: 'Savings stablecoin' }, BASE: { base: collateral, _category: 'Other' }, ARBITRUM: { arbitrum: loan.toUpperCase().replace('0X', '0x'), _category: 'Stablecoin' } };
  expect(configuredContracts(config, 'base')).toEqual(new Set([collateral]));
  expect(configuredContracts(config, 'arbitrum')).toEqual(new Set([loan]));
  expect(configuredContracts(config, 'monad')).toEqual(new Set());
});
it('includes every portfolio-supported non-Ethereum chain in coverage, including explicit unsupported chains', () => {
  expect(nonEthereumNetworks()).toEqual(['plasma', 'arbitrum', 'base', 'bsc', 'arc', 'monad', 'avalanche', 'hyperevm', 'robinhood', 'polygon', 'optimism']);
  expect(nonEthereumNetworks()).not.toContain('ethereum');
});
it('uses the actual core-bound oracle when the index omits oracle metadata, only after validating the full market ID', () => {
  expect(verifyIndexedMarket(row, params)).toBe(oracle);
  expect(verifyIndexedMarket({ ...row, oracle: null }, params)).toBe(oracle);
  expect(() => verifyIndexedMarket({ ...row, oracle: null }, { ...params, oracle: loan })).toThrow('Market identity mismatch');
});
it('rejects an index/core mismatch in oracle, collateral or loan token and rejects a changed LLTV', () => {
  expect(() => verifyIndexedMarket({ ...row, oracle: { address: loan } }, params)).toThrow();
  expect(() => verifyIndexedMarket({ ...row, collateralAsset: asset(loan) }, params)).toThrow();
  expect(() => verifyIndexedMarket({ ...row, loanAsset: asset(collateral) }, params)).toThrow();
  expect(() => verifyIndexedMarket(row, { ...params, lltv: params.lltv + 1n })).toThrow();
});
