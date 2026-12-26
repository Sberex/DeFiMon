import { parseAbi, type Address } from 'viem';
import type { NetworkId, Position, ProtocolResult } from '../../src/types.js';
import { HYPERLEND, HYPERLEND_COVERAGE, HYPERLEND_LOOPS } from '../deployments/hyperlend.js';
import type { ChainClient } from '../rpc.js';
import { readAave } from './aave.js';

const abi = parseAbi(['function getUserStrategyManagers(address user) view returns (address[])', 'function owner() view returns (address)']);
const LOOPS_FAILED = 'HyperLoop positions could not be checked. Their balances and interest remain unknown. Refresh to retry.';

/** The wallet's account in the core pool, and each HyperLoop position. A loop's contract owes its loan alone, so it has a health factor of its own. */
export async function readHyperLend(client: ChainClient, wallet: Address, blockNumber: bigint, network: NetworkId = 'hyperevm'): Promise<ProtocolResult> {
  const loops = async (): Promise<Position[]> => {
    const contracts = await client.readContract({ address: HYPERLEND_LOOPS, abi, functionName: 'getUserStrategyManagers', args: [wallet], blockNumber });
    const read = await Promise.all([...new Set(contracts)].map(async contract => {
      // The list keeps a contract after it was handed to somebody else.
      const owner = await client.readContract({ address: contract, abi, functionName: 'owner', blockNumber });
      if (owner.toLowerCase() !== wallet.toLowerCase()) return [];
      const { positions } = await readAave(client, contract, blockNumber, network, HYPERLEND);
      return positions.map(p => ({ ...p, id: `hyperlend-loop-${contract.toLowerCase()}`, label: 'HyperLoop', notes: [`HyperLoop keeps this position in a contract of its own (${contract}), which belongs to the wallet. HyperLend’s dashboard does not show it with the other loans.`, ...p.notes] }));
    }));
    return read.flat();
  };
  const [core, looped] = await Promise.all([readAave(client, wallet, blockNumber, network, HYPERLEND), loops().catch(() => null)]);
  return { ...core, coverage: HYPERLEND_COVERAGE, positions: [...core.positions, ...(looped ?? [])], ...(looped ? {} : { status: 'partial' as const, balanceDiscoveryComplete: false, message: LOOPS_FAILED }) };
}
