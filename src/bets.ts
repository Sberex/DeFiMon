import { followed, forcedSaleAt, isCrypto, LOSSES, type HeldCoin, type Piece } from './losses';
/**
 * "What your wallet really bets on" (docs/derivatives/derivatives-specification.md, Risk, part 3). For each coin: what is held, owed, and traded long
 * and short on every exchange. Long and short of one coin are set off; different coins never are, even when they usually move together.
 */
export interface CoinBet {
  coin: string; /** Coins held, lent out, pledged or inside pools, in dollars; a sold put that is in the money too, because its coins will arrive. */ owned: number; owed: number; longs: number; shorts: number;
  /** What is left after the set-off: plus gains when prices rise. */ net: number; /** The part of the larger side that the other side covers. Null with one side only, or next to nothing on the other. */ hedged: number | null;
  /** A short covers coins that lie elsewhere, so the exchange cannot see them. `room` is the rise of this coin alone that closes the first such short by force; null when none does. */ outside: { room: number | null } | null;
  /** Coins of this kind are the margin of a long in the same coin: a fall costs twice. */ twice: boolean;
}
export interface RealBets { coins: CoinBet[]; /** All sides added up, and what is left after the set-off, in dollars. */ gross: number; net: number; largest: CoinBet | null }
const moves = (c: HeldCoin) => isCrypto(c) || c.moves === 'commodity';
export function realBets(all: Piece[]): RealBets {
  const rows = new Map<string, CoinBet & { at: Set<Piece>; heldAt: Set<Piece> }>();
  const of = (coin: string) => rows.get(coin) ?? rows.set(coin, { coin, owned: 0, owed: 0, longs: 0, shorts: 0, net: 0, hedged: null, outside: null, twice: false, at: new Set(), heldAt: new Set() }).get(coin)!;
  for (const p of all) {
    const margin = new Set((p.margins ?? []).flatMap(m => m.coins).map(c => followed(c)));
    for (const c of p.coins) if (moves(c)) { const r = of(followed(c)); r.owned += c.usd; r.heldAt.add(p); }
    for (const c of p.owed) if (moves(c)) of(followed(c)).owed += c.usd;
    for (const o of p.puts ?? []) if (o.strike > o.price) of(followed(o.coin)).owned += o.quantity * o.price;
    for (const b of p.bets ?? []) {
      const r = of(followed(b.coin, true)); r[b.side === 'long' ? 'longs' : 'shorts'] += b.coin.usd;
      if (b.side === 'long' && (margin.has(r.coin) && b.pool !== undefined || b.margin && followed(b.margin) === r.coin)) r.twice = true;
      if (b.side === 'short') r.at.add(p);
    }
  }
  const coins = [...rows.values()].map(({ at, heldAt, ...r }): CoinBet => {
    const up = r.owned + r.longs, down = r.owed + r.shorts, elsewhere = r.shorts > 0 && [...heldAt].some(p => !at.has(p)), hedge = Math.min(up, down) >= LOSSES.minimumUsd;
    return { ...r, net: up - down, hedged: hedge ? Math.min(up, down) / Math.max(up, down) : null, outside: hedge && elsewhere ? { room: forcedSaleAt([...at], c => followed(c, true) === r.coin, true)?.fall ?? null } : null };
  }).sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || b.owned + b.longs + b.owed + b.shorts - (a.owned + a.longs + a.owed + a.shorts));
  const sum = (f: (c: CoinBet) => number) => coins.reduce((s, c) => s + f(c), 0);
  return { coins, gross: sum(c => c.owned + c.owed + c.longs + c.shorts), net: sum(c => Math.abs(c.net)), largest: coins[0] ?? null };
}
/** Dollar coins that can be sent to an exchange now: in the wallet itself, or on an account without trades. Savings coins, vaults and stakes are not ready. */
export const readyToSend = (all: Piece[]) => all.reduce((s, p) => s + (p.idle && !p.debt || p.kind === 'wallet' ? p.coins.reduce((t, c) => t + (c.moves === 'stable' && !c.savings ? c.usd : 0), 0) : 0), 0);
