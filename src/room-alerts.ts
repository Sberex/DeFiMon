import { isNetworkId } from './networks';
import type { NetworkId } from './types';
/**
 * "Room in a full market" (docs/alerts/telegram-alerts.md, alert 8). Many lenders take only so many coins of each kind, up to a cap.
 * The alert is about a market and a coin that somebody chose, so the wallet needs no position there.
 */
export interface RoomPlace {
  network: NetworkId; protocol: string;
  /** The contract of the market: a Compound market, the address provider of an Aave pool, a Spoke of Aave v4, or a Compound v2 controller. */ market: string;
  /** The coin in it: its contract, `hub/number` at Aave v4, or the coin's own market at a lender with Compound v2's code. */ reserve: string;
}
export interface RoomAlertInput extends RoomPlace { /** Coins that have to fit before it is told. */ least: number; enabled: boolean }
export interface RoomAlert extends RoomAlertInput { /** The coin's name, from the chain. */ symbol: string; /** When it was last changed. */ updatedAt: string }
/** One market in the list to choose from. */
export interface RoomMarket { network: NetworkId; protocol: string; market: string; name: string; /** The lender's own page. */ url: string }
/** One coin of a market, in whole coins. */
export interface RoomCoin {
  reserve: string; token: string; symbol: string;
  /** Null when the lender set no cap. */ cap: number | null;
  /** What still fits. 0 while the lender takes no deposits of it, null without a cap. */ free: number | null;
  /** The lender takes deposits of it now. */ open: boolean;
}
export interface RoomMarketNow { market: RoomMarket; coins: (RoomCoin & { /** A first amount for the form, worth about `alerts.roomSuggestedUsd`. */ suggested: number | null; priceUsd: number | null })[]; /** Some coins could not be read. */ complete: boolean; checkedAt: string }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v), only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
const contract = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-f]{40}$/i.test(v);
export function parseRoomAlertInput(value: unknown): RoomAlertInput {
  if (!object(value) || !only(value, ['network', 'protocol', 'market', 'reserve', 'least', 'enabled']) || !isNetworkId(value.network) || typeof value.protocol !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(value.protocol) || !contract(value.market)
    || typeof value.reserve !== 'string' || !/^0x[0-9a-f]{40}(\/\d{1,9})?$/i.test(value.reserve) || typeof value.least !== 'number' || !Number.isFinite(value.least) || value.least <= 0 || value.least > 1e18 || typeof value.enabled !== 'boolean') throw new Error('Choose a market, a coin and an amount above zero.');
  return { network: value.network, protocol: value.protocol, market: value.market.toLowerCase(), reserve: value.reserve.toLowerCase(), least: value.least, enabled: value.enabled };
}
export function parseRoomAlert(value: unknown): RoomAlert {
  if (!object(value)) throw new Error('Invalid room alert.');
  const { symbol, updatedAt, ...input } = value;
  if (typeof symbol !== 'string' || !symbol.trim() || symbol.length > 128 || typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt)) || new Date(updatedAt).toISOString() !== updatedAt) throw new Error('Invalid room alert.');
  return { ...parseRoomAlertInput(input), symbol, updatedAt };
}
/** The place in the shape that the files of the other alerts use for a position. */
export const roomPositionId = (p: Pick<RoomPlace, 'market' | 'reserve'>) => `room:${p.market}:${p.reserve}`.toLowerCase();
export const roomKey = (p: RoomPlace) => `${p.network}:${p.protocol}:${roomPositionId(p)}`;
/** The latest choice for each place. One that is off stays in the file, so an older copy can't turn it on again. */
export function mergeRoomAlerts(a: RoomAlert[] = [], b: RoomAlert[] = []): RoomAlert[] {
  const rows = new Map(a.map(r => [roomKey(r), r]));
  for (const r of b) { const old = rows.get(roomKey(r)); if (!old || r.updatedAt >= old.updatedAt) rows.set(roomKey(r), r); }
  return [...rows.values()].sort((x, y) => roomKey(x).localeCompare(roomKey(y)));
}
/** What fits now as one number: nothing in a closed market, endless without a cap. */
export const fitsNow = (c: Pick<RoomCoin, 'free' | 'open'>) => !c.open ? 0 : c.free ?? Infinity;
/** Whole coins, rounded down, because one coin too many is refused. */
export function roomAmount(v: number): string {
  if (!(v > 0)) return '0';
  const step = v >= 1000 ? 1 : 10 ** (Math.floor(Math.log10(v)) - 3);
  // The division leaves 0.28999… of 0.29, so a step is only lost when it is really missing.
  return (Math.floor(v / step + 1e-9) * step).toLocaleString('en-US', v >= 1000 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 4, useGrouping: true });
}
/** About this many dollars of a coin, as a number that is easy to read: 1, 2, 2.5 or 5 with zeros. */
export function suggestedAmount(priceUsd: number | null, dollars: number): number | null {
  if (!priceUsd || !(priceUsd > 0)) return null;
  const exact = dollars / priceUsd, unit = 10 ** Math.floor(Math.log10(exact)), nearest = [1, 2, 2.5, 5, 10].map(n => n * unit).sort((a, b) => Math.abs(a - exact) - Math.abs(b - exact))[0]!;
  // A coin that is worth next to nothing gets no suggestion.
  return nearest > 1e9 ? null : Number(nearest.toPrecision(3));
}
