import type { ExchangeId } from '../../src/exchanges.js';
import type { NetworkId } from '../../src/types.js';
import type { Rpc } from '../tx-history/rpc.js';
import { scanLogs } from '../tx-history/scan.js';
import type { ChainTx, RawLog } from '../tx-history/types.js';
import { EXCHANGES } from './client.js';
/**
 * Money between a wallet and the exchanges that keep no list of it for others, read from their contracts, for History
 * (docs/derivatives/trading-exchanges.md, "Exchanges without records"). Aster and Polymarket Perps name the account in an event, so money that
 * somebody else paid in counts too. With GMX, Boros, Veranta and ALP, what the wallet pays or gets in a transaction with
 * the exchange is what its account there wins or loses.
 */
interface Contracts {
  /** An event of one of these, or a coin of the wallet that goes there or comes from there, makes it a transaction with the exchange. */ moves?: string[];
  /** Their events name the account and the amount. */ names?: string[];
  /** Shares and receipts that the exchange's own figure counts. They are not coins of the wallet as well. */ receipts?: string[];
}
const CONTRACTS = {
  aster: {
    bsc: { names: ['0x128463a60784c4d3f46c23af3f65ed859ba87974'], moves: ['0x1b6f2d3844c6ae7d56ceb3c3643b9060ba28feb0'], receipts: ['0x4e47057f45adf24ba41375a175da0357cb3480e5'] },
    ethereum: { names: ['0x604dd02d620633ae427888d41bfd15e38483736e'] }, arbitrum: { names: ['0x9e36cb86a159d479ced94fa05036f235ac40e1d5'] },
  },
  // The first contract of each network writes down everything that happens to a trade or an order. The others hold staked GMX.
  gmx: {
    arbitrum: {
      moves: ['0xc8ee91a54287db53897056e12d9819156d3822fb', '0xf6ba2b1a33c5bda5d7cd5fd971e859430f465719', '0x908c4d94d34924765f1edc22a1dd098397c59dd4', '0x0755d33e45ed2b874c9ebf5b279023c8bd1e5e93', '0x199070ddfd1cfb69173aa2f7e20906f26b363004', '0xa75287d2f8b217273e7fcd7e86ef07d33972042e', '0x7c100c0f55a15221a4c1c5a25db8c98a81df49b2', '0x0ccf3836dad54ed9abcc6c5d5db0ccd19291b4f6'],
      receipts: ['0xf42ae1d54fd613c9bb14810b0588faaa09a426ca', '0x908c4d94d34924765f1edc22a1dd098397c59dd4', '0x4d268a7d4c16ceb5a606c173bd974984343fea13', '0xd2d1162512f927a7e282ef43a362659e4f2a728f', '0x0755d33e45ed2b874c9ebf5b279023c8bd1e5e93'],
    },
    avalanche: {
      moves: ['0xdb17b211c34240b014ab6d61d4a31fa0c0e20c26', '0xca9b890200c9de2fd36a69f0edae22665dc729cd', '0x2bd10f8e93b3669b6d42e74eeedc65dd1b0a1342', '0xb0d12bf95cc1341d6c845c978daaf36f70b5910d', '0x472361d3ca5f49c8e633fb50385bfad1e018b445', '0x62331a7bd1dfb3a7642b7db50b5509e57ca3154a', '0x754ec029ef9926184b4cfdea7756fbbae7f326f7', '0x3a664088d3db8cc13d5201cb28e70176d4ddd0f1'],
      receipts: ['0xff1489227bbaac61a9209a08929e4c2a526ddd17', '0x2bd10f8e93b3669b6d42e74eeedc65dd1b0a1342', '0x908c4d94d34924765f1edc22a1dd098397c59dd4', '0x4d268a7d4c16ceb5a606c173bd974984343fea13', '0xb0d12bf95cc1341d6c845c978daaf36f70b5910d'],
    },
  },
  boros: { arbitrum: { moves: ['0x1080808080f145b14228443212e62447c112adad', '0x8080808080dab95efed788a9214e400ba552def6'] } },
  // Its pool is not here: avUSDC is a coin of the wallet with a price.
  veranta: { base: { moves: ['0x8a311d7048c35985aa31c131b9a13e03a5f7422d', '0xe9fb8c70af1b99f2baaa07aa926fcf3d237348dd', '0x44914408af82bc9983bbb330e3578e1105e11d4e'] } },
  polymarket: { polygon: { names: ['0xdca4af75705dbb50f62437045aff9921947917d2'] } },
} satisfies Partial<Record<ExchangeId, Partial<Record<NetworkId, Contracts>>>>;
export type FollowedId = keyof typeof CONTRACTS;
/** The exchanges whose month starts come from the values DeFiMon saves itself. */
export const followedIds = Object.keys(CONTRACTS) as FollowedId[];
export const isFollowed = (id: string): id is FollowedId => id in CONTRACTS;
const on = (place: FollowedId, network: NetworkId) => (CONTRACTS[place] as Partial<Record<NetworkId, Contracts>>)[network] ?? {}, end = (word: string | undefined) => `0x${(word ?? '').slice(-40).toLowerCase()}`;
/** The networks that have to be read in full before money moved there is known. GMX on Avalanche matters only to who uses it. */
export const paidOn = (place: FollowedId, accounts: string[]) => (Object.keys(CONTRACTS[place]) as NetworkId[]).filter(n => place !== 'gmx' || n === 'arbitrum' || accounts.includes(n));
export const receiptsOn = (network: NetworkId) => followedIds.flatMap(p => on(p, network).receipts ?? []);

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** A transaction of the wallet with an exchange. `mirrored`: what the wallet paid or got is the payment. Otherwise only the exchange's own event is one. `unsure`: it did more than that, so nobody can tell how much was paid. */
export interface WithExchange { place: FollowedId; mirrored: boolean; unsure?: boolean }
export function exchangeOf(t: ChainTx, wallet: string): WithExchange | null {
  const parties = new Set<string>(); if (t.tx.to && t.tx.from.toLowerCase() === wallet) parties.add(t.tx.to.toLowerCase());
  for (const l of t.receipt.logs) if (l.topics[0] !== TRANSFER) parties.add(l.address.toLowerCase()); else if (l.topics.length === 3) { const from = end(l.topics[1]), to = end(l.topics[2]); if (from === wallet) parties.add(to); if (to === wallet) parties.add(from); }
  for (const place of followedIds) { const c = on(place, t.network), named = c.names?.some(a => parties.has(a)); if (named || c.moves?.some(a => parties.has(a))) return { place, mirrored: !named }; }
  return null;
}

/** One payment by the exchange's own event. Plus: into the wallet's account there. */
export interface NamedPayment { place: FollowedId; network: NetworkId; hash: string; block: number; /** `native` for the network's own coin. */ token: string; units: bigint }
/** What Aster writes in place of a network's own coin. */
const ASTER_NATIVE = '0xfdae1ba7c826abdc4c99903c8056f82a1a04a615';
const ASTER_IN = '0x18081cde2fa64894914e1080b98cca17bb6d1acf633e57f6e26ebdb945ad830b', ASTER_OUT = '0xfe7813e2866053d5c3938554e517b554fce6666a6561bed9eaa7419b29fa9b68';
const POLYMARKET_IN = '0x364bb76a44233df8584c690de6da7810626a5e77192f3ebc942c35bcb1add24f', POLYMARKET_OUT = '0x86cbc22dc45124900f1adaeb2ff63af34d5b7f68c47c586397323098aa42cbf8';
export function namedPayments(network: NetworkId, logs: RawLog[], wallet: string): NamedPayment[] {
  return logs.flatMap((l): NamedPayment[] => {
    const place = followedIds.find(p => on(p, network).names?.includes(l.address.toLowerCase())); if (!place) return [];
    const word = (i: number) => l.data.slice(2 + 64 * i, 66 + 64 * i), units = (i: number) => BigInt(`0x${word(i) || 0}`), say = (token: string | undefined, amount: bigint) => [{ place, network, hash: l.transactionHash.toLowerCase(), block: parseInt(l.blockNumber, 16), token: end(token) === ASTER_NATIVE ? 'native' : end(token), units: amount }];
    const [event, first, second, third] = l.topics;
    if (event === ASTER_IN) return end(first) === wallet ? say(second, units(1)) : [];
    // Aster keeps its fee, so the wallet gets the rest.
    if (event === ASTER_OUT) return end(second) === wallet ? say(third, units(1) - units(0)) : [];
    if (event === POLYMARKET_IN) return end(first) === wallet ? say(second, units(0)) : [];
    if (event === POLYMARKET_OUT) return end(word(2)) === wallet ? say(second, -units(0)) : [];
    return [];
  });
}
/**
 * Polymarket Perps moves money for a trading wallet of its own beside the one that was checked, and a payout names the account only in the
 * part of the event that nobody can search by. So every payment of the contract is read for the time that is still missing.
 */
export async function polymarketPayments(rpc: Rpc, wallet: string, fromBlock: number, toBlock: number, maxRange: number): Promise<NamedPayment[]> {
  return namedPayments('polygon', await scanLogs(rpc, [{ address: CONTRACTS.polymarket.polygon.names[0], topics: [[POLYMARKET_IN, POLYMARKET_OUT]] }], fromBlock, toBlock, maxRange), wallet);
}
/** Switched on, so the last wallet check asked this exchange. */
export const isAsked = (place: FollowedId) => EXCHANGES.ask[place];
/** The dollar coin of Polymarket Perps. */
export const PUSD = '0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb';
