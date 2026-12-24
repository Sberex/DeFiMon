import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, createPublicClient, http, parseAbi, type Address, type PublicClient } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { dexResolverAbi, vaultResolverAbi } from '../abis/fluid.js';
import { networks } from '../networks.js';
import { alchemyFetch } from '../nodes.js';
import { FLUID_VAULT_FACTORY } from './labels.js';
const factoryAbi = parseAbi(['function ownerOf(uint256) view returns (address)']);
/** Who owned the position NFT at a block: null when it did not exist, undefined where the factory is not at its usual address. */
async function ownerAt(client: PublicClient, nftId: bigint, blockNumber: bigint): Promise<string | null | undefined> {
  try { return await client.readContract({ address: FLUID_VAULT_FACTORY, abi: factoryAbi, functionName: 'ownerOf', args: [nftId], blockNumber }); }
  catch (error) {
    if (!(error instanceof BaseError)) throw error;
    if (error.walk(e => e instanceof ContractFunctionZeroDataError)) return undefined;
    if (error.walk(e => e instanceof ContractFunctionRevertedError)) return null;
    throw error;
  }
}
/**
 * Token amounts of a Fluid smart (DEX) vault position at a past block. Smart vaults hold DEX pool shares, whose token
 * value moves with pool trades and fees, so transactions alone cannot say what the position held: it is read on chain,
 * the same way Wallet overview reads it (vault resolver position, DEX resolver tokens per share). Supply is positive,
 * debt negative; token addresses lower-case. Empty when the wallet did not own the position then: it was not opened yet,
 * or someone else had it. Null when the read fails (then the replay keeps its own figure).
 */
export async function smartVaultAt(archiveUrl: string, network: NetworkId, nftId: bigint, block: number, wallet: string): Promise<Map<string, number> | null> {
  const deployment = networks[network]?.fluid;
  if (!deployment || /^0x0{40}$/i.test(deployment.vault)) return null;
  const client = createPublicClient({ transport: http(archiveUrl, { retryCount: 3, timeout: 30_000, fetchFn: alchemyFetch }) });
  const blockNumber = BigInt(block);
  try {
    const owner = await ownerAt(client, nftId, blockNumber);
    if (owner !== undefined && owner?.toLowerCase() !== wallet.toLowerCase()) return new Map();
    const [position, vault] = await client.readContract({ address: deployment.vault, abi: vaultResolverAbi, functionName: 'positionByNftId', args: [nftId], blockNumber });
    const out = new Map<string, number>();
    const decimals = new Map<string, number>();
    const dec = async (token: Address) => {
      const k = token.toLowerCase();
      if (!decimals.has(k)) decimals.set(k, k === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' ? 18 : Number(await client.readContract({ address: token, abi: [{ type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] }] as const, functionName: 'decimals', blockNumber })));
      return decimals.get(k)!;
    };
    const add = async (token: Address, raw: bigint, sign: 1 | -1) => { if (raw === 0n) return; const k = token.toLowerCase(); out.set(k, (out.get(k) ?? 0) + sign * Number(raw) / 10 ** await dec(token)); };
    const side = async (raw: bigint, smart: boolean, pool: Address, pair: { token0: Address; token1: Address }, sign: 1 | -1) => {
      if (raw === 0n) return;
      if (!smart) { await add(pair.token0, raw, sign); return; }
      const { result: state } = await client.simulateContract({ address: deployment.dex, abi: dexResolverAbi, functionName: 'getDexState', args: [pool], blockNumber });
      const per = sign === 1 ? [state.token0PerSupplyShare, state.token1PerSupplyShare] : [state.token0PerBorrowShare, state.token1PerBorrowShare];
      if (per.every(r => r === 0n)) throw new Error('Pool reserves unavailable');
      await add(pair.token0, raw * per[0]! / 10n ** 18n, sign); await add(pair.token1, raw * per[1]! / 10n ** 18n, sign);
    };
    const c = vault.constantVariables;
    await side(position.supply, vault.isSmartCol, c.supply, c.supplyToken, 1);
    await side(position.borrow, vault.isSmartDebt, c.borrow, c.borrowToken, -1);
    return out;
  } catch { return null; }
}
