import parameters from '../config/config.json' with { type: 'json' };
import config from '../config/token-matches.json';
import { networkOrder } from './networks';
import type { DiscoveryMarket, DiscoveryQuery, DiscoveryResult } from './market-discovery';

/**
 * Pegged assets markets search (BTC and ETH): both sides accept only token groups tagged
 * `_peg: "<family>"` or `"Savings <family>"` in the token configuration.
 */
export type PegFamily = 'BTC' | 'ETH';
export type PeggedTag<F extends PegFamily = PegFamily> = F | `Savings ${F}`;
export interface PeggedMarketsQuery {
  /** Chosen supply groups; an empty list means Any pegged asset of the family. */
  supply: string[];
  /** Chosen borrow groups; an empty list means Any pegged asset of the family. */
  borrow: string[];
}
export const PEGGED_MARKETS_MAX_ASSETS: number = parameters.marketSearch.mostCoins;
const tokens = Object.entries(config) as [string, Record<string, unknown>][];

export interface PeggedMarketsFamily<F extends PegFamily = PegFamily> {
  family: F;
  title: string;
  endpoint: string;
  choices: { id: string; category: PeggedTag<F> }[];
  queryError: string;
  parse(value: unknown): PeggedMarketsQuery;
  markets(markets: DiscoveryMarket[], query: PeggedMarketsQuery): DiscoveryMarket[];
  result(result: DiscoveryResult, query: PeggedMarketsQuery): PeggedMarketsResult;
}

const contractsFor = (ids: string[]) =>
  new Set(
    tokens
      .filter(([id]) => ids.includes(id))
      .flatMap(([, t]) =>
        networkOrder.flatMap((n) => (typeof t[n] === 'string' ? [`${n}:${(t[n] as string).toLowerCase()}`] : [])),
      ),
  );

function peggedFamily<F extends PegFamily>(family: F): PeggedMarketsFamily<F> {
  const tags: string[] = [family, `Savings ${family}`];
  const choices = tokens
    .filter(([, token]) => tags.includes(token._peg as string))
    .map(([id, token]) => ({ id, category: String(token._peg) as PeggedTag<F> }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const ids = new Set(choices.map((t) => t.id)),
    all = [...ids];
  const queryError = `Choose ${family} or Savings ${family} assets for Supply asset and Borrow asset, or Any asset.`;
  function parse(value: unknown): PeggedMarketsQuery {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(queryError);
    const keys = Object.keys(value);
    if (keys.length !== 2 || keys.some((k) => k !== 'supply' && k !== 'borrow')) throw Error(queryError);
    const q = value as Record<string, unknown>;
    for (const side of [q.supply, q.borrow])
      if (
        !Array.isArray(side) ||
        side.length > PEGGED_MARKETS_MAX_ASSETS ||
        side.some((id) => typeof id !== 'string' || !ids.has(id)) ||
        new Set(side).size !== side.length
      )
        throw Error(queryError);
    return { supply: [...(q.supply as string[])].sort(), borrow: [...(q.borrow as string[])].sort() };
  }
  /** Keep markets whose supplied token is one of the chosen supply assets and whose borrowed token is one of the chosen borrow assets, matched by contract and network. */
  function markets(list: DiscoveryMarket[], query: PeggedMarketsQuery): DiscoveryMarket[] {
    const supply = contractsFor(query.supply.length ? query.supply : all),
      borrow = contractsFor(query.borrow.length ? query.borrow : all);
    return list.filter(
      (m) =>
        !!m.borrowAsset &&
        supply.has(`${m.network}:${m.supplyAsset.address.toLowerCase()}`) &&
        borrow.has(`${m.network}:${m.borrowAsset.address.toLowerCase()}`),
    );
  }
  return {
    family,
    title: `${family} pegged assets markets search`,
    endpoint: `/api/${family.toLowerCase()}-markets`,
    choices,
    queryError,
    parse,
    markets,
    result: (result, query) => ({ ...result, query, markets: markets(result.markets, query) }),
  };
}

export const btcPegged = peggedFamily('BTC');
export const ethPegged = peggedFamily('ETH');
export const peggedFamilies = [btcPegged, ethPegged] as const;

/** The underlying discovery run: a single chosen asset narrows the reads, otherwise the side stays open and is filtered afterwards. */
export function peggedDiscoveryQuery(query: PeggedMarketsQuery): DiscoveryQuery {
  return {
    supply: query.supply.length === 1 ? query.supply[0] : null,
    borrow: query.borrow.length === 1 ? query.borrow[0] : null,
  };
}
export interface PeggedMarketsResult extends Omit<DiscoveryResult, 'query'> {
  query: PeggedMarketsQuery;
}
