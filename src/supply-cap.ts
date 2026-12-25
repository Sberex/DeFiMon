/**
 * Many lenders accept only so many coins of each kind (a supply cap). A loan can move there only with as much collateral as
 * still fits, and a deposit only as far as the cap leaves room.
 */
export interface SupplyRoom {
  /** Whole coins that the lender still accepts. */
  free: number;
  /** All that it would hold then. Left out where the lender only says what it still accepts. */
  cap?: number;
  /** The coin goes in together with another one (a pair), so on its own it says nothing about how much loan it carries. */
  paired?: true;
}
export interface MovingLoan {
  /** All that the position owes, in USD, and how much of this collateral its present lender counts. */
  debtUsd: number | null; countedNow: number | null;
  /** Coins that are owed, and the coins of this collateral behind them. */
  borrowed: number; supplied: number;
  /** USD for one coin. */
  borrowedPrice: number | null; suppliedPrice: number | null;
  healthFactor: number | null;
}
/**
 * The part of a loan, in coins, that the room under the cap can carry. The health factor stays at least what it is now, and
 * the new lender's limit for taking a loan is kept. Without prices or a health factor the loan and its collateral move in
 * equal parts.
 */
export function loanThatFits(loan: MovingLoan, room: SupplyRoom, liquidationLimit: number | null, borrowLimit = liquidationLimit): number {
  const { borrowed, supplied, borrowedPrice, suppliedPrice, healthFactor } = loan;
  // All of the collateral fits, so the cap changes nothing.
  if (room.free >= supplied) return borrowed;
  const evenly = supplied > 0 ? borrowed * room.free / supplied : 0;
  if (room.paired || !borrowedPrice || !suppliedPrice || !liquidationLimit) return evenly;
  const worth = room.free * suppliedPrice / borrowedPrice, most = worth * (borrowLimit ?? liquidationLimit);
  return Math.min(borrowed, most, healthFactor !== null && healthFactor > 1 ? worth * liquidationLimit / healthFactor : evenly);
}
/** The health factors after such a part has moved: of the part itself, and of the loan that stays with its present lender. Null when not known. */
export function healthAfterPart(loan: MovingLoan, part: { amount: number; collateral: number }, liquidationLimit: number | null): { there: number | null; rest: number | null } {
  const { borrowedPrice, suppliedPrice, healthFactor, debtUsd, countedNow } = loan;
  if (!borrowedPrice || !suppliedPrice || !(part.amount > 0)) return { there: null, rest: null };
  const owed = part.amount * borrowedPrice, moved = part.collateral * suppliedPrice;
  return {
    there: liquidationLimit === null ? null : moved * liquidationLimit / owed,
    rest: healthFactor === null || debtUsd === null || countedNow === null || debtUsd <= owed ? null : (healthFactor * debtUsd - moved * countedNow) / (debtUsd - owed),
  };
}
