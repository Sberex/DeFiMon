import parameters from '../config/config.json' with { type: 'json' };
import { suggestedAmount, type RoomMarket, type RoomMarketNow } from '../src/room-alerts.js';
import type { NetworkId } from '../src/types.js';
import { marketPrices, type MarketPriceReader } from './market-prices.js';
import { readRoom, roomMarket } from './market-room.js';
import { networks } from './networks.js';
import type { RoomChoice, RoomObservation } from './room-alerts.js';
import { makeClient, type ChainClient } from './rpc.js';
/** Reads each market of the saved choices once, all coins of a network at one block. */
export async function observeRoom(choices: RoomChoice[], clientFor: (network: NetworkId) => ChainClient = n => makeClient(n), prices: MarketPriceReader = marketPrices, now = Date.now): Promise<RoomObservation[]> {
  const snapshots = new Map<NetworkId, Promise<{ client: ChainClient; block: bigint }>>(), groups = new Map<string, RoomChoice[]>();
  const snapshot = (network: NetworkId) => { if (!snapshots.has(network)) snapshots.set(network, (async () => { const client = clientFor(network); if (await client.getChainId() !== networks[network].id) throw new Error('Wrong network'); return { client, block: await client.getBlockNumber() }; })()); return snapshots.get(network)!; };
  for (const c of choices) { const key = `${c.network}:${c.protocol}:${c.alert.market}`; groups.set(key, [...(groups.get(key) ?? []), c]); }
  return (await Promise.all([...groups.values()].map(async (group): Promise<RoomObservation[]> => {
    const { network, protocol, alert } = group[0]!, market = roomMarket(network, protocol, alert.market), at = () => new Date(now()).toISOString(); let block = 0n;
    const failed = (watch: RoomChoice, status: 'error' | 'inactive', message: string): RoomObservation => ({ watch, checkedAt: at(), blockNumber: String(block), status, message });
    if (!market) return group.map(w => failed(w, 'inactive', 'DeFiMon does not read this market any more.'));
    try {
      const s = await snapshot(network); block = s.block;
      const { coins, complete } = await readRoom(s.client, market, block), wanted = group.map(w => coins.find(c => c.reserve === w.alert.reserve)), price = await prices(network, wanted.flatMap(c => c ? [c.token] : [])).catch(() => new Map<string, { priceUsd: number }>());
      return group.map((watch, i): RoomObservation => { const coin = wanted[i]; return coin ? { watch, checkedAt: at(), blockNumber: String(block), status: 'ok', coin, priceUsd: price.get(coin.token)?.priceUsd ?? null } : complete ? failed(watch, 'inactive', 'The market does not have this coin any more.') : failed(watch, 'error', 'The coin could not be read.'); });
    } catch { return group.map(w => failed(w, 'error', 'The market could not be read. The last reading is kept.')); }
  }))).flat();
}
const KEPT_MS = 60_000;
/** One market for the form on the Alerts page, kept for a minute and shared by everybody who asks. The question names no wallet. */
export function createRoomService(clientFor: (network: NetworkId) => ChainClient = n => makeClient(n), prices: MarketPriceReader = marketPrices, now = Date.now) {
  const kept = new Map<string, { until: number; value: Promise<RoomMarketNow> }>();
  return (market: RoomMarket): Promise<RoomMarketNow> => {
    const key = `${market.network}:${market.protocol}:${market.market}`, found = kept.get(key); if (found && found.until > now()) return found.value;
    const entry = { until: now() + KEPT_MS, value: (async () => {
      const client = clientFor(market.network), { coins, complete } = await readRoom(client, market, await client.getBlockNumber()), usd = await prices(market.network, coins.filter(c => c.cap !== null).map(c => c.token)).catch(() => new Map<string, { priceUsd: number }>());
      return { market, complete, checkedAt: new Date(now()).toISOString(), coins: coins.map(c => { const priceUsd = usd.get(c.token)?.priceUsd ?? null; return { ...c, priceUsd, suggested: suggestedAmount(priceUsd, parameters.alerts.roomSuggestedUsd) }; }) };
    })() };
    kept.set(key, entry); entry.value.catch(() => { if (kept.get(key) === entry) kept.delete(key); });
    return entry.value;
  };
}
