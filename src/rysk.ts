export type RyskNetwork = 'ethereum' | 'hyperevm';
export type RyskToken = { address: string; symbol: string; decimals: number; priceUsd: number | null };
export type Payment = { token: RyskToken; raw: string; amount: number; tx: string; block: string };
export interface RyskPosition {
  id: string;
  vault: string;
  series: string;
  put: boolean;
  expiry: number;
  owner: string;
  state: 'active' | 'pending' | 'partial' | 'settled' | 'unknown';
  underlying: RyskToken;
  strikeAsset: RyskToken;
  collateral: RyskToken;
  strike: number;
  strikeRaw: string;
  strikeUsd: number | null;
  quantity: number;
  quantityRaw: string;
  originalRaw?: string;
  locked: number;
  lockedRaw: string;
  grossUsd: number | null;
  intrinsicUsd: number | null;
  liabilityUsd: number | null;
  netUsd: number | null;
  /** Valued as exercised (put below / call above the strike) under the intrinsic rule. */
  exercised?: boolean | null;
  finalUsd: number | null;
  premium?: Payment;
  opened?: number;
  entryBlock?: string;
  premiumApr?: number;
  premiumYield?: number;
  premiumUsd?: number;
  capitalUsd?: number;
  proceeds: Payment[];
  settlementTx?: string;
}
export interface RyskResult {
  network: RyskNetwork;
  chain: 'Ethereum' | 'HyperEVM';
  block: string;
  timestamp: number;
  status: 'ok' | 'partial' | 'error';
  warnings: string[];
  positions: RyskPosition[];
  counter?: string;
  unknownVaults: string[];
}
export function ryskTotals(results: RyskResult[] = []) {
  const unique = new Map(results.flatMap((r) => r.positions.map((p) => [p.id, p] as const)));
  const open = [...unique.values()].filter((p) => p.state !== 'settled');
  const missing = open.filter((p) => p.netUsd === null).length;
  return {
    open: open.length,
    missing,
    partial: missing > 0 || results.some((r) => r.status !== 'ok'),
    hasKnown: open.some((p) => p.netUsd !== null) || results.some((r) => r.status === 'ok'),
    valueUsd: open.reduce((v, p) => v + (p.netUsd ?? 0), 0),
    gross: open.every((p) => p.grossUsd !== null) ? open.reduce((v, p) => v + p.grossUsd!, 0) : null,
    liability: open.every((p) => p.liabilityUsd !== null) ? open.reduce((v, p) => v + p.liabilityUsd!, 0) : null,
  };
}
