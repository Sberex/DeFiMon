import type { NetworkId } from '../../src/types.js';
import type { StatementLine, UnseenPlace } from '../../src/manifest.js';
import { isNetworkId, networkNames } from '../../src/networks.js';
import type { BridgePair } from './bridges.js';
import type { LedgerRow } from './rebuild.js';
import { splitKey, type ChainTx, type InterpretedTx, type Party } from './types.js';
/**
 * Money in and money out (DeFiMon Manifest rule 3): only a person, an exchange or a payment address counts. Money sent to
 * a contract nobody has described, or to a network DeFiMon does not read, was not spent: it went where DeFiMon can't look,
 * and what comes back from there was not earned.
 */
export function moneyLine(move: Pick<InterpretedTx, 'category' | 'otherNetwork' | 'party'>, usd: number): StatementLine {
  if (move.category === 'Bridge') {
    // From a network DeFiMon reads, with nothing sent there from this wallet: somebody else sent it.
    if (usd > 0 && isNetworkId(move.otherNetwork)) return 'money-in';
    return 'unseen';
  }
  if (move.party?.contract) return 'unseen';
  return usd > 0 ? 'money-in' : 'money-out';
}
/** The other side of a transaction that only brought coins in or only took them out, or null when there is none to name. */
export async function partyOf(e: InterpretedTx, tx: ChainTx['tx'], wallet: string, isContract: (address: string) => Promise<boolean | null>): Promise<Party | null> {
  if (!['Transfer in', 'Transfer out', 'Swap'].includes(e.category)) return null;
  const gas = e.gasNative ?? 0, flows = [...e.deltas].filter(([k]) => splitKey(k).location === 'wallet').map(([k, v]) => ({ token: splitKey(k).token, amount: splitKey(k).token === 'native' ? v + gas : v })).filter(f => Math.abs(f.amount) > 1e-9);
  const coins = flows.filter(f => f.token !== 'native'), counted = coins.length ? coins : flows;
  if (!counted.length || (counted.some(f => f.amount > 0) && counted.some(f => f.amount < 0))) return null;
  const sender = tx.from.toLowerCase(), target = tx.to?.toLowerCase() ?? null;
  // A coin minted or burned, and a network's own coin paid inside a contract, name nobody: the contract called stands for them,
  // unless its caller sent the money along.
  const passed = !coins.length && sender !== wallet && Number(BigInt(tx.value)) / 1e18 >= Math.abs(counted[0]!.amount) * 0.999;
  const address = (coins.length ? e.parties?.[0] : undefined) ?? (passed || target === wallet ? sender : target);
  if (!address || address === wallet) return null;
  const contract = await isContract(address);
  return contract === null ? null : { address, contract };
}
/** Where the money went that DeFiMon can't follow, and what came back from there. */
export function unseenPlaces(rows: LedgerRow[], pairs: BridgePair[], nameOf: (network: NetworkId, address: string) => string | null): UnseenPlace[] {
  const matched = new Set(pairs.flatMap(p => [p.out, p.in])), places = new Map<string, UnseenPlace>(), round = (v: number) => Math.round(v * 100) / 100;
  for (const r of rows.filter(r => r.line === 'unseen' && !matched.has(r)).sort((a, b) => a.time - b.time)) {
    const usd = r.principalUsd ?? r.valueUsd, when = new Date(r.time * 1000).toISOString(), address = r.category === 'Bridge' ? undefined : r.party?.address; if (Math.abs(usd) < 0.01) continue;
    const name = address ? nameOf(r.network, address) ?? address : isNetworkId(r.otherNetwork) ? networkNames[r.otherNetwork] : r.otherNetwork ?? 'Another network';
    const key = address ? `${r.network}:${address}` : name, place = places.get(key) ?? { kind: address ? 'contract' as const : 'network' as const, name, network: r.network, ...(address ? { address } : {}), sentUsd: 0, receivedUsd: 0, transactions: 0, first: when, last: when };
    if (usd < 0) place.sentUsd = round(place.sentUsd - usd); else place.receivedUsd = round(place.receivedUsd + usd);
    place.transactions++; place.last = when; places.set(key, place);
  }
  return [...places.values()].sort((a, b) => Math.max(b.sentUsd, b.receivedUsd) - Math.max(a.sentUsd, a.receivedUsd));
}
