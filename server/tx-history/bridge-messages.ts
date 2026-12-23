import { toEventSelector } from 'viem';
import type { NetworkId } from '../../src/types.js';
import networks from '../../config/bridge-networks.json' with { type: 'json' };
import type { RawLog } from './types.js';
/**
 * The message a bridge sent or delivered in a transaction. Its number is the same on both networks, so the two ends are
 * paired exactly (DeFiMon Manifest: in transit), and it names the network at the other end.
 */
export interface BridgeMessage {
  /** The message's number, or null where the bridge writes it on one side only (Circle's CCTP v2). */
  id: string | null;
  /** The network at the other end: DeFiMon's own id when it reads that network, else its name. Null when not known. */
  other: string | null;
}
const word = (l: RawLog, i: number) => l.data.slice(2 + i * 64, 66 + i * 64), number = (hex: string | undefined) => hex ? BigInt(hex.startsWith('0x') ? hex : `0x${hex}`).toString() : '';
const layerZero = (l: RawLog) => (networks.layerzero as Record<string, string>)[number(word(l, 0))] ?? null;
const cctp = (hex: string) => (networks.cctp as Record<string, string>)[number(hex)] ?? null;
const ccip = (hex: string | undefined) => (networks.ccip as Record<string, string>)[number(hex)] ?? null;
/** Circle's first version numbers its messages per sending network. */
const circleId = (sender: string | null, nonce: string | undefined) => sender && nonce ? `cctp:${sender}:${number(nonce)}` : null;
/** Hyperliquid's own bridge on Arbitrum. What it pays out left the exchange, and what it gets arrives there (hyperliquid.gitbook.io, "Bridge2"). */
export const HYPERLIQUID_BRIDGE = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';
type Reader = (l: RawLog, network: NetworkId) => BridgeMessage;
const SENT = new Map<string, Reader>([
  [toEventSelector('OFTSent(bytes32,uint32,address,uint256,uint256)'), l => ({ id: l.topics[1]!, other: layerZero(l) })],
  [toEventSelector('DepositForBurn(address,uint256,address,bytes32,uint32,bytes32,bytes32,uint256,uint32,bytes)'), l => ({ id: null, other: cctp(word(l, 2)) })],
  [toEventSelector('DepositForBurn(uint64,address,uint256,address,bytes32,uint32,bytes32,bytes32)'), (l, n) => ({ id: circleId(n, l.topics[1]), other: cctp(word(l, 2)) })],
  // Chainlink CCIP: v2, v1.6 and v1.5.
  [toEventSelector('CCIPMessageSent(uint64,address,bytes32,address,uint256,bytes,(address,uint32,uint32,uint256,bytes)[],bytes[])'), l => ({ id: l.topics[3]!, other: ccip(l.topics[1]) })],
  [toEventSelector('CCIPMessageSent(uint64,uint64,((bytes32,uint64,uint64,uint64,uint64),address,bytes,bytes,bytes,address,uint256,uint256,(address,bytes,bytes,uint256,bytes)[]))'), l => ({ id: `0x${word(l, 1)}`, other: ccip(l.topics[1]) })],
  [toEventSelector('CCIPSendRequested((uint64,address,address,uint64,uint256,bool,uint64,address,uint256,bytes,(address,uint256)[],bytes[],bytes32))'), l => ({ id: `0x${word(l, 13)}`, other: null })],
]);
const DELIVERED = new Map<string, Reader>([
  [toEventSelector('OFTReceived(bytes32,uint32,address,uint256)'), l => ({ id: l.topics[1]!, other: layerZero(l) })],
  [toEventSelector('MessageReceived(address,uint32,bytes32,bytes32,uint32,bytes)'), l => ({ id: null, other: cctp(word(l, 0)) })],
  [toEventSelector('MessageReceived(address,uint32,uint64,bytes32,bytes)'), l => ({ id: circleId(cctp(word(l, 0)), l.topics[2]), other: cctp(word(l, 0)) })],
  [toEventSelector('ExecutionStateChanged(uint64,uint64,bytes32,uint8,bytes)'), l => ({ id: l.topics[3]!, other: ccip(l.topics[1]) })],
  [toEventSelector('ExecutionStateChanged(uint64,uint64,bytes32,bytes32,uint8,bytes,uint256)'), l => ({ id: l.topics[3]!, other: ccip(l.topics[1]) })],
  [toEventSelector('ExecutionStateChanged(uint64,bytes32,uint8,bytes)'), l => ({ id: l.topics[2]!, other: null })],
]);
/**
 * The message that carried the wallet's coins. `moved` is the place in the logs of the wallet's own transfer: one
 * transaction can deliver messages for several people, and a bridge writes each message right after its transfer.
 */
export function bridgeMessage(logs: RawLog[], direction: 'sent' | 'delivered', network: NetworkId, moved = -1): BridgeMessage | null {
  const readers = direction === 'sent' ? SENT : DELIVERED, found = logs.flatMap((l, at) => { const read = readers.get(l.topics[0] ?? ''); return read ? [{ at, l, read }] : []; });
  const mine = found.find(f => f.at > moved) ?? found.at(-1); if (!mine) return null;
  try { return mine.read(mine.l, network); } catch { return { id: null, other: null }; }
}
/**
 * Where a message that only passes through its first network goes next. Some orders buy a coin on the way (PYUSD sent to
 * Arbitrum, sUSDai sent on to Solana): the network they end on stands in the call as a second LayerZero number. Null
 * when the call names no other network, or more than one.
 */
export function onwardNetwork(callData: string, first: string, from: NetworkId): string | null {
  const words = callData.slice(10).match(/.{64}/g) ?? [], names = new Set(words.filter(w => /^0{60}/.test(w)).map(w => (networks.layerzero as Record<string, string>)[number(w)]).filter((n): n is string => !!n && n !== first && n !== from));
  return names.size === 1 ? [...names][0]! : null;
}
