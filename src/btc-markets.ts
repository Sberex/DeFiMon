import config from '../config/token-matches.json';
import { networkOrder } from './networks';
import type { DiscoveryMarket, DiscoveryQuery, DiscoveryResult } from './market-discovery';

/** BTC Pegged Assets Markets Search: both sides accept only token groups tagged `_peg: "BTC"` or `"Savings BTC"`. */
export type BtcPeg = 'BTC' | 'Savings BTC';
export interface BtcMarketsQuery {
  /** Chosen supply groups; an empty list means Any BTC or Savings BTC asset. */
  supply: string[];
  /** Chosen borrow groups; an empty list means Any BTC or Savings BTC asset. */
  borrow: string[];
}
export const BTC_MARKETS_MAX_ASSETS = 20;
const tokens = Object.entries(config) as [string, Record<string, unknown>][];
export const btcAssetChoices = tokens
  .filter(([, token]) => token._peg === 'BTC' || token._peg === 'Savings BTC')
  .map(([id, token]) => ({ id, category: String(token._peg) as BtcPeg }))
  .sort((a, b) => a.id.localeCompare(b.id));
const btcIds = new Set(btcAssetChoices.map((t) => t.id));
export const BTC_MARKETS_QUERY_ERROR =
  'Choose BTC or Savings BTC assets for Supply asset and Borrow asset, or Any asset.';
export function parseBtcMarketsQuery(value: unknown): BtcMarketsQuery {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(BTC_MARKETS_QUERY_ERROR);
  const keys = Object.keys(value);
  if (keys.length !== 2 || keys.some((k) => k !== 'supply' && k !== 'borrow')) throw Error(BTC_MARKETS_QUERY_ERROR);
  const q = value as Record<string, unknown>;
  for (const side of [q.supply, q.borrow])
    if (
      !Array.isArray(side) ||
      side.length > BTC_MARKETS_MAX_ASSETS ||
      side.some((id) => typeof id !== 'string' || !btcIds.has(id)) ||
      new Set(side).size !== side.length
    )
      throw Error(BTC_MARKETS_QUERY_ERROR);
  return { supply: [...(q.supply as string[])].sort(), borrow: [...(q.borrow as string[])].sort() };
}
/** The underlying discovery run: a single chosen asset narrows the reads, otherwise the side stays open and is filtered afterwards. */
export function btcDiscoveryQuery(query: BtcMarketsQuery): DiscoveryQuery {
  return {
    supply: query.supply.length === 1 ? query.supply[0] : null,
    borrow: query.borrow.length === 1 ? query.borrow[0] : null,
  };
}
const contractsFor = (ids: string[]) =>
  new Set(
    tokens
      .filter(([id]) => ids.includes(id))
      .flatMap(([, t]) =>
        networkOrder.flatMap((n) => (typeof t[n] === 'string' ? [`${n}:${(t[n] as string).toLowerCase()}`] : [])),
      ),
  );
const allBtc = [...btcIds];
/** Keep markets whose supplied token is one of the chosen supply assets and whose borrowed token is one of the chosen borrow assets, matched by contract and network. */
export function btcMarkets(markets: DiscoveryMarket[], query: BtcMarketsQuery): DiscoveryMarket[] {
  const supply = contractsFor(query.supply.length ? query.supply : allBtc),
    borrow = contractsFor(query.borrow.length ? query.borrow : allBtc);
  return markets.filter(
    (m) =>
      !!m.borrowAsset &&
      supply.has(`${m.network}:${m.supplyAsset.address.toLowerCase()}`) &&
      borrow.has(`${m.network}:${m.borrowAsset.address.toLowerCase()}`),
  );
}
export interface BtcMarketsResult extends Omit<DiscoveryResult, 'query'> {
  query: BtcMarketsQuery;
}
export function btcMarketsResult(result: DiscoveryResult, query: BtcMarketsQuery): BtcMarketsResult {
  return { ...result, query, markets: btcMarkets(result.markets, query) };
}
