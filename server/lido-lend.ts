import { parseAbi } from 'viem';
import type { ChainClient } from './rpc.js';
import { LIDO_LEND as d } from './deployments/lido-lend.js';
import { accruedMorphoMarket } from './morpho-rates.js';
export const lidoLendVaultAbi = parseAbi([
  'function asset() view returns(address)', 'function marketId() view returns(bytes32)',
  'function balanceOf(address) view returns(uint256)', 'function convertToAssets(uint256) view returns(uint256)',
  'function totalAssets() view returns(uint256)',
]);
export const lidoLendControllerAbi = parseAbi([
  'function positionOf(address) view returns((uint256 active,uint256 activating,uint256 dust,uint256 unlockTime,uint256 flagCount,bool banned,uint256 debtAssets,uint256 settlementLtv,bool isNextToSettle,uint256 personalSliceAssets,uint256 queueRootSliceAssets))',
  'function isFrozen() view returns(bool)',
  'function collateralActivationConfig() view returns((uint40 minActivationDelay,uint40 maxActivationDelay,uint128 maxDelayInflow,uint128 minDepositAmount,uint40 activatingLockDuration,uint128 minActivationAmount,uint40 maxGuardiansQuorumDelay,uint40 delayPerStrike,uint40 delayPerSuspect))',
]);
export const lidoLendGuardianAbi = parseAbi(['function getQuorumFrontier() view returns(uint40)']);
export async function verifiedLidoLendMarket(client: ChainClient, block: bigint) {
  const quote = await accruedMorphoMarket(client, d.core, d.id, block);
  const p = quote.params;
  for (const [actual, expected] of [[p.loanToken,d.loan],[p.collateralToken,d.collateral],[p.oracle,d.oracle],[p.irm,d.irm]])
    if (actual.toLowerCase() !== expected.toLowerCase()) throw Error('Lido Lend deployment mismatch');
  if(p.lltv !== d.lltv || quote.state.lastUpdate === 0n) throw Error('Invalid Lido Lend market');
  return quote;
}
