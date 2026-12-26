import type { Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
/**
 * Morpho Midnight: loans with a fixed rate and an end date. One contract for each network, holding every market there.
 * Addresses: https://docs.morpho.org/developers/contracts/addresses.md, verified code on Sourcify (26 December 2026).
 */
export const midnightContracts: Partial<Record<NetworkId, Address>> = {
  ethereum: '0x471686c42792F93528B000beF54bC10E3aa2045f',
  base: '0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A',
  arbitrum: '0xD2bBF921881c5BeF86D6181EaEd3da7c4661ccfE',
  arc: '0x208786922BE56fDE2D1Fa60e6b9eC5D723e8d7b0',
  robinhood: '0x6120765Ba5336150BbdDdD0Cd9108B5bFD369632',
};
export const MIDNIGHT_NAME = 'Morpho Midnight';
export const MIDNIGHT_COVERAGE = 'Morpho Midnight on this network: money lent or borrowed at a fixed rate until a fixed day, and the collateral of each loan. Offers that nobody has taken yet are not positions, so they are left out. Vaults that lend here are listed under Morpho. New positions may take time to appear in Morpho’s lookup service.';
