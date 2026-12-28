import { formatUnits, parseAbi, type Address } from 'viem';
import type { Asset, NetworkId, Position, ProtocolResult } from '../../src/types.js';
import type { DebtLimit } from '../../src/treasury-loan.js';
import { COOLER, COOLER_COVERAGE, COOLER_NAME } from '../deployments/cooler.js';
import { rate } from '../rates.js';
import { usualBands } from '../../src/risk-outlook.js';
import { riskLevel } from '../risk.js';
import type { ChainClient } from '../rpc.js';
/**
 * Cooler Loans (docs/lending/lending-specification.md, "Loan from a treasury"). The contract compares the debt with a number of USDS for
 * each gOHM, which Olympus sets and can only raise. No market price is in it, so the health factor says how far the debt may
 * still grow, not how far a price may fall.
 */
const abi = parseAbi([
  'struct AccountPosition { uint256 collateral; uint256 currentDebt; uint256 maxOriginationDebtAmount; uint256 liquidationDebtAmount; uint256 healthFactor; uint256 currentLtv; uint256 totalDelegated; uint256 numDelegateAddresses; uint256 maxDelegateAddresses; }',
  'function accountPosition(address account) view returns (AccountPosition)', 'function interestRateWad() view returns (uint96)', 'function liquidationsPaused() view returns (bool)',
  'function collateralToken() view returns (address)', 'function debtToken() view returns (address)',
]);
const WAD = 18, whole = (n: bigint) => Number(formatUnits(n, WAD));
export async function readCooler(client: ChainClient, wallet: Address, blockNumber: bigint, network: NetworkId): Promise<ProtocolResult> {
  if (network !== 'ethereum') throw new Error(`${COOLER_NAME} is not deployed on this network`);
  const contract = { address: COOLER, abi } as const;
  const [account, perYear, paused, gohm, usds] = await client.multicall({ contracts: [
    { ...contract, functionName: 'accountPosition', args: [wallet] }, { ...contract, functionName: 'interestRateWad' }, { ...contract, functionName: 'liquidationsPaused' }, { ...contract, functionName: 'collateralToken' }, { ...contract, functionName: 'debtToken' },
  ], blockNumber, allowFailure: false, batchSize: 0 });
  const result = { id: 'cooler', name: COOLER_NAME, coverage: COOLER_COVERAGE, status: 'ok' as const };
  if (!account.collateral && !account.currentDebt) return { ...result, positions: [] };
  const held = whole(account.collateral), owed = whole(account.currentDebt), limit = whole(account.liquidationDebtAmount), apr = whole(perYear), health = account.currentDebt ? whole(account.healthFactor) : null;
  const pledged: Asset = { symbol: 'gOHM', address: gohm, supplied: held, borrowed: 0, priceUsd: null, collateral: true, liquidationThreshold: null, liquidationPriceUsd: null, lltvNote: 'The limit is a number of USDS for each gOHM and has nothing to do with its price.', supplyRate: rate(0, 'gOHM behind a loan is not lent out and earns nothing.') };
  const loan: Asset = { symbol: 'USDS', address: usds, supplied: 0, borrowed: owed, priceUsd: null, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: rate(apr, 'The rate that Olympus sets for all loans. It does not move with demand.'),
    loanRate: { model: 'set', pool: `cooler:${COOLER}`.toLowerCase(), borrowed: 0, supplied: 0, today: apr, curve: [{ a: apr }] } };
  const debtLimit: DebtLimit | undefined = owed ? { symbol: 'USDS', coins: limit, owed, apr, collateral: { symbol: 'gOHM', coins: held } } : undefined;
  const position: Position = {
    id: 'cooler-main', label: owed ? 'Loan from the Olympus treasury · gOHM / USDS' : 'gOHM without a loan', marketAddress: COOLER, suppliedUsd: null, debtUsd: owed ? null : 0, collateralValueUsd: null,
    healthFactor: health, risk: owed ? riskLevel(1, health, usualBands({ debtLimit })) : 'no-debt', liquidationModel: 'unavailable', assets: owed ? [pledged, loan] : [pledged],
    // The treasury keeps everything behind the loan and forgives the debt.
    ...(debtLimit ? { debtLimit, forcedSale: { penalty: 1, closes: 'collateral' as const } } : {}),
    notes: owed ? [
      `The health factor is the debt that this loan may reach, divided by the debt now. Olympus sets that limit in USDS for each gOHM. It can raise the limit and never lower it.`,
      'When the loan is closed, the treasury keeps all of the gOHM and the debt is gone. If the gOHM is worth less than the debt, nobody asks you for the rest.',
      ...(paused ? ['Olympus has paused the closing of loans for now.'] : []),
      'Balances, the limit and the rate are read from the contract at one block. Prices come from the market.',
    ] : ['This gOHM backs no loan now. It can be taken out.'],
  };
  return { ...result, positions: [position] };
}
