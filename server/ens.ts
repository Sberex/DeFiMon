import parameters from '../config/config.json' with { type: 'json' };
import { BaseError, ContractFunctionRevertedError, ccipReadTunnel, decodeErrorResult, getAddress, parseAbi, type Address, type Hex } from 'viem';
import { normalize } from 'viem/ens';
import { isWalletName } from '../src/wallet-route.js';
import { makeClient } from './rpc.js';

/** A wallet name in its normal spelling, and the wallet its owner points it at on Ethereum. */
export type WalletName = { name: string; address: Address };
export type NameResolver = (name: string) => Promise<WalletName>;
/** `message` is written for the person who typed the name. */
export class WalletNameError extends Error {
  constructor(readonly kind: 'invalid' | 'unknown' | 'unavailable', message: string) { super(message); }
}

/**
 * Some names (such as name.base.eth) are kept outside Ethereum, on web addresses that the name's owner chooses.
 * ENS's own gateway visits those addresses, so this server never opens an address picked by a stranger.
 * https://docs.ens.domains/resolvers/universal
 */
export const ENS_GATEWAY = 'https://ccip-v3.ens.xyz';
export const ensGatewayOnly = ccipReadTunnel({ batchGateways: [ENS_GATEWAY] }).request;

const LOOKUP_MS = parameters.walletNames.timeoutSeconds * 1000, FOUND_MS = parameters.walletNames.cacheMinutes * 60_000, UNKNOWN_MS = parameters.walletNames.unknownCacheSeconds * 1000, MOST_KEPT = 500, MOST_ACTIVE = parameters.walletNames.lookupsAtOnce;
// The answers of ENS's Universal Resolver that mean "this name points at no wallet". Anything else is a failed read.
const noWallet = new Set(['ResolverNotFound', 'ResolverNotContract', 'UnsupportedResolverProfile']);
/** A service that keeps names outside Ethereum answers 404 for a name it doesn't have. */
function notFoundOutside(data: { errorName: string; args?: readonly unknown[] } | undefined) {
  if (data?.errorName !== 'ResolverError') return false;
  try { return decodeErrorResult({ abi: parseAbi(['error HttpError(uint16 status, string message)']), data: data.args?.[0] as Hex }).args[0] === 404; } catch { return false; }
}

async function readEns(name: string): Promise<Address | null> {
  const client = makeClient('ethereum', undefined, AbortSignal.timeout(LOOKUP_MS), { ccipRequest: ensGatewayOnly });
  try { return await client.getEnsAddress({ name, strict: true }); }
  catch (error) {
    const revert = error instanceof BaseError ? error.walk(e => e instanceof ContractFunctionRevertedError) : null;
    if (revert instanceof ContractFunctionRevertedError && (noWallet.has(revert.data?.errorName ?? '') || notFoundOutside(revert.data))) return null;
    throw error;
  }
}

/** Names can be pointed at another wallet, so an answer is kept for five minutes only. */
export function createNameResolver(read: (name: string) => Promise<Address | null> = readEns): NameResolver {
  const lookups = new Map<string, { until: number; value: Promise<Address | null> }>();
  let active = 0;
  return async typed => {
    let name: string;
    try { name = normalize(typed.trim()); } catch { name = ''; }
    if (!isWalletName(name)) throw new WalletNameError('invalid', 'This is not a valid ENS name. Check the spelling, or enter the wallet address.');
    const unavailable = () => new WalletNameError('unavailable', `The name ${name} could not be looked up right now. Try again shortly, or enter the wallet address.`);
    for (const [key, lookup] of lookups) if (lookup.until < Date.now()) lookups.delete(key);
    let lookup = lookups.get(name);
    if (!lookup) {
      if (active >= MOST_ACTIVE) throw unavailable();
      active++;
      const created = lookup = { until: Infinity, value: Promise.resolve().then(() => read(name)).finally(() => { active--; }) };
      if (lookups.size >= MOST_KEPT) lookups.delete(lookups.keys().next().value!);
      lookups.set(name, created);
      created.value.then(address => { created.until = Date.now() + (address ? FOUND_MS : UNKNOWN_MS); }, () => { if (lookups.get(name) === created) lookups.delete(name); });
    }
    let address: Address | null;
    try { address = await lookup.value; } catch { throw unavailable(); }
    if (!address || /^0x0{40}$/i.test(address)) throw new WalletNameError('unknown', `No wallet is linked to the name ${name}. Check the spelling, or enter the wallet address.`);
    return { name, address: getAddress(address) };
  };
}
export const resolveWalletName = createNameResolver();
