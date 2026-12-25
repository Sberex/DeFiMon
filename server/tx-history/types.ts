import { exchangeNames, type ExchangeId } from '../../src/exchanges.js';
import type { HistoryPlace } from '../../src/networks.js';
import type { NetworkId } from '../../src/types.js';
/** One log as returned by eth_getLogs / receipts (hex strings, lower-case addresses). */
export interface RawLog { address: string; topics: string[]; data: string; logIndex: string; transactionHash: string; blockNumber: string }
export interface RawTx { hash: string; from: string; to: string | null; value: string; input: string; transactionIndex: string; blockNumber: string; gasPrice?: string }
export interface RawReceipt { transactionHash: string; status: string; gasUsed: string; effectiveGasPrice?: string; /** OP Stack networks only. */ l1Fee?: string; logs: RawLog[]; blockNumber: string; transactionIndex: string; from: string; to: string | null }
/** Everything the engine needs to read one transaction of the wallet. */
export interface ChainTx { network: NetworkId; hash: string; block: number; index: number; timestamp: number; tx: RawTx; receipt: RawReceipt;
  /** Token events between other people that were left out of a mass send: contract, event and how many. */ others?: [address: string, topic: string, count: number][] }
/**
 * Where a holding sits. `wallet` is the wallet itself; every other location is one isolated position
 * (Aave pool, Aave v4 Spoke, Compound market, Morpho market, Fluid NFT, a pending redemption…).
 * `id` matches the Wallet overview position id where one exists, so the rebuild can start from a snapshot.
 */
export interface Location { id: string; label: string; protocol: string; kind: 'wallet' | 'lending' | 'smart-vault' | 'lp' | 'redemption' | 'pending' | 'rewards' | 'held' | 'exchange' }
/** Location of Merkl rewards earned but not claimed yet (held in USD). */
export const MERKL_LOCATION = 'merkl';
/** The whole account on Hyperliquid's exchange, sub-accounts included (held in USD). */
export const EXCHANGE = 'hypercore', EXCHANGE_ACCOUNT: Location = { id: EXCHANGE, label: 'Exchange account', protocol: 'Hyperliquid', kind: 'exchange' };
/** The same for every other trading exchange: one location for all its accounts. */
export const exchangeAccount = (place: 'hyperliquid' | ExchangeId): Location => place === 'hyperliquid' ? EXCHANGE_ACCOUNT : { id: `exchange:${place}`, label: 'Exchange account', protocol: exchangeNames[place], kind: 'exchange' };
export const isExchangeAccount = (location: string) => location === EXCHANGE || location.startsWith('exchange:');
/** Holding key: `${place}|${locationId}|${token}` (token = lower-case address or "native"). */
export type HoldingKey = string;
export const holdingKey = (network: HistoryPlace, location: string, token: string): HoldingKey => `${network}|${location}|${token}`;
export const splitKey = (key: HoldingKey) => { const [network, location, token] = key.split('|') as [HistoryPlace, string, string]; return { network, location, token }; };
/** One loan in one month: where the change of its rate by the wallet's own borrowing is kept. */
export const ownRateKey = (month: string, network: string, location: string, token: string) => `${month}|${network}|${location}|${token}`;
export type TxCategory = 'Failed' | 'Bridge' | 'Position' | 'Reward' | 'Swap' | 'Transfer out' | 'Transfer in' | 'Spam' | 'Gas only';
/** Rate observed in a transaction's logs, used for interest between transactions. APR as a fraction. */
export interface RateObservation { location: string; token: string; side: 'supply' | 'borrow'; apr: number }
/** The other side of a payment. A person, an exchange or a smart account that people control is not a `contract`. */
export interface Party { address: string; contract: boolean }
export interface InterpretedTx {
  network: NetworkId; hash: string; block: number; index: number; timestamp: number; category: TxCategory;
  /** Signed amount changes in token units: positive = more supplied / held, negative = more debt / less held. */
  gasNative?: number;
  deltas: Map<HoldingKey, number>;
  rates: RateObservation[];
  /** Location ids of positions that this transaction opened (e.g. a Fluid NFT minted to the wallet). */
  opened: string[];
  notes: string[];
  /** The number of the bridge message sent or received (LayerZero, Chainlink CCIP, Circle CCTP v1): the same on both networks. */
  bridgeGuid?: string;
  /** The network at the other end of the bridge: DeFiMon's id, or the name of a network it does not read. */
  otherNetwork?: string;
  /** Who the wallet's coins came from or went to, burns and mints left out. */
  parties?: string[];
  /** For money that only came in or only went out: the other side, and whether that is a contract nobody has described. */
  party?: Party;
  spam?: string;
  /** An option of the wallet was sold (what came in is its premium) or ended (what is missing went to the buyer). */
  option?: 'sold' | 'ended';
  /** What was found out about the swap in it (attacks.ts): a bot trading around it, and how much worse it could have ended. */
  attack?: { bot: string; before: string; after: string; lost: { token: string; amount: number }[] };
  allowed?: number;
  /** Set for a swap: whether the trades around it could be looked at. */ looked?: boolean;
}
export interface TokenInfo { address: string; symbol: string; decimals: number; name?: string }
