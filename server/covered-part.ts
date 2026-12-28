import { formatUnits, parseAbi, zeroAddress, type Address, type Hex } from 'viem';
import { lendingLimits as limits } from '../src/app-config.js';
import { EXITS } from '../src/exits.js';
import { morphoPenalty } from '../src/forced-sale.js';
import type { NetworkId } from '../src/types.js';
import { sellOnExchanges, type Sell } from './collateral-sale.js';
import type { IsolatedMarket } from './lending-check.js';
import { morphoApi, type MorphoLoan } from './morpho-api.js';
import { networks } from './networks.js';
import type { VaultContents } from './morpho-rates.js';
import type { ChainClient } from './rpc.js';
import { walletPrices } from './wallet-prices.js';
/**
 * How much of the money lent to one market its borrowers can pay back (DeFiMon Manifest rule 88): the free coins, the loans
 * that their collateral covers, and for every other loan what a sale of its collateral brings. What it brings is asked on the
 * exchanges for the whole amount, with the price drop of that sale (server/collateral-sale.ts): the lender's own price and a
 * price list are often far above what anybody pays. Used for Morpho and the lenders that run its code.
 */
const abi = parseAbi(['function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)']);
/** Every loan of a market, or null where no service lists them. */
export type LoansOf = (network: NetworkId, id: Hex) => Promise<MorphoLoan[] | null>;
const morphoLoans: LoansOf = (network, id) => morphoApi().loans(networks[network].id, id);
/** On the lender's own list, a coin that no exchange buys counts at its known price, because its issuer buys it back (the owner's choice for rule 51). */
export type IsListed = (network: NetworkId, id: Hex) => Promise<boolean>;
const morphoListed: IsListed = async (network, id) => (await morphoApi().listedMarkets(networks[network].id)).has(id.toLowerCase());
interface Coin { decimals: number; priceUsd: number | null }
export interface CoverQuestion extends IsolatedMarket {
  id: Hex; /** What the market owes this lender, in the loan coin's smallest unit. */ claim: bigint; state: IsolatedMarket['state'] & { totalBorrowShares: bigint };
  /** What the lender's own source answers. Null when it is silent. Left out when it was not asked. */
  lenderPrice?: bigint | null;
  /** The lender closed the market: nobody can lend or borrow there any more, so no new money can pay the lenders out. */
  closed?: boolean;
  /** What is known about both coins already. */
  loan?: Coin; collateral?: Coin;
}
export const isFull = ({ totalSupplyAssets: lent, totalBorrowAssets: loans }: IsolatedMarket['state']) => loans > 0n && Number(lent - loans) < Number(lent) * limits.fullBelowPercent / 100;
/** This much paid back counts as all of it: prices of two services differ by about as much. */
export const PAID_BACK = limits.paidBackFromPercent / 100;

/**
 * Answers undefined where nothing points to a loss, so the deposit counts in full without a test. Otherwise the part of the
 * claim that can be paid back, and null when that can't be worked out.
 */
export function createCoverTest(client: ChainClient, network: NetworkId, block: bigint, core: Address, options: { loansOf?: LoansOf; listed?: IsListed; prices?: typeof walletPrices; sell?: Sell } = {}) {
  const { loansOf = morphoLoans, listed = morphoListed, prices = walletPrices, sell = sellOnExchanges } = options;
  return async ({ id, claim, params, state, lenderPrice, closed, ...known }: CoverQuestion): Promise<number | null | undefined> => {
    const { totalSupplyAssets, totalBorrowAssets, totalBorrowShares } = state, token = params.collateralToken, same = token.toLowerCase() === params.loanToken.toLowerCase();
    if (!totalBorrowAssets || !totalSupplyAssets || token.toLowerCase() === zeroAddress) return undefined;
    const full = isFull(state), silent = lenderPrice !== undefined && (lenderPrice === null || lenderPrice <= 0n), limit = Number(params.lltv) / 1e18, penalty = morphoPenalty(limit);
    const ratio = (loan?: Coin, collateral?: Coin) => same ? 1 : loan?.priceUsd && collateral?.priceUsd ? collateral.priceUsd / loan.priceUsd : null;
    const quoted = ratio(known.loan, known.collateral), lender = !silent && lenderPrice && known.loan && known.collateral ? Number(formatUnits(lenderPrice, 36 + known.loan.decimals - known.collateral.decimals)) : null;
    // A loan at its limit would no longer be covered at the market's price.
    const apart = quoted !== null && lender !== null && lender * limit > quoted;
    if (!full && !silent && !apart) return undefined;
    // Whoever can take everything out now has lost nothing, whatever happens to the others.
    if (claim <= totalSupplyAssets - totalBorrowAssets) return 1;
    try {
      const read = (address: Address, functionName: 'decimals' | 'balanceOf', args?: [Address]) => client.readContract({ address, abi, functionName, args, blockNumber: block } as never) as Promise<number | bigint>;
      const [loanPlaces, places, inside, list, onList] = await Promise.all([known.loan?.decimals ?? read(params.loanToken, 'decimals').then(Number), known.collateral?.decimals ?? read(token, 'decimals').then(Number), read(token, 'balanceOf', [core]) as Promise<bigint>, loansOf(network, id).catch(() => null), listed(network, id).catch(() => false)]);
      const loan = { token: params.loanToken, usd: known.loan?.priceUsd ?? null }; let market = quoted;
      if (market === null) { const found = await prices(client, network, block, [{ address: params.loanToken, decimals: loanPlaces }, { address: token, decimals: places }]); loan.usd ??= found.get(params.loanToken.toLowerCase()) ?? null; market = ratio({ decimals: loanPlaces, priceUsd: loan.usd }, { decimals: places, priceUsd: known.collateral?.priceUsd ?? found.get(token.toLowerCase()) ?? null }); }
      const amount = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals)), lent = amount(totalSupplyAssets, loanPlaces), owed = amount(totalBorrowAssets, loanPlaces), free = Math.max(0, lent - owed), held = amount(inside, places);
      const part = (paid: number) => Math.min(1, Math.max((free + paid) / lent, free / amount(claim, loanPlaces)));
      const shares = Number(totalBorrowShares), inList = list?.reduce((s, l) => s + Number(l.shares), 0) ?? 0, exact = !!list && shares > 0 && inList > shares * MOST_LOANS;
      // Without the list only the upper limit is known: all collateral in the contract, also that of other markets. The largest
      // loans come first in the list. The few small ones after it count as paid back.
      const loans = exact ? list.map(l => ({ debt: owed * Number(l.shares) / shares, coins: amount(l.collateral, places) })) : [{ debt: owed, coins: held }], rest = exact ? owed * Math.max(0, 1 - inList / shares) : 0;
      // The lender's books can name more collateral than its contract still holds. Only what is there can be sold.
      const named = loans.reduce((s, l) => s + l.coins, 0), there = named > held ? held / named : 1; for (const l of loans) l.coins = l.coins * there < DUST ? 0 : l.coins * there;
      const all = Math.min(named, held), worth = (l: { coins: number }, price: number) => l.coins ? l.coins * price / (1 + penalty) : 0, paidAt = (price: number) => rest + loans.reduce((s, l) => s + Math.min(l.debt, worth(l, price)), 0);
      const upper = (paid: number) => { const p = part(paid); return exact || p < PAID_BACK ? p : silent ? null : undefined; };
      if (all < DUST) return upper(paidAt(0));
      if (same) return upper(paidAt(1));
      if (loan.usd === null) return null;
      const debtor = { token: params.loanToken as string, usd: loan.usd }, asks = async (coins: number) => { const usd = await sell(client, network, core, token, coins, debtor); return usd === null ? null : usd / coins / debtor.usd; };
      // First the price of a small sale: are the loans covered at all?
      const guess = market ?? (lenderPrice && lenderPrice > 0n ? amount(lenderPrice, 36 + loanPlaces - places) : owed / all), small = await asks(Math.min(all, EXITS.smallSaleUsd / debtor.usd / guess));
      const covers = (price: number | null) => price !== null && part(paidAt(price)) >= PAID_BACK, noBuyer = small === 0;
      if (small === null && !covers(market) || noBuyer && (onList ? market === null : covers(market))) return null;
      const price = small === null || onList ? Math.max(small ?? 0, market ?? 0) : small;
      if (!closed && covers(price)) return upper(paidAt(price));
      // Then all collateral of the loans that it does not cover, at once. Nobody pays the small price for that much. In a closed market
      // no lender can be paid by the next one, so there all loans hang on what the exchanges would take.
      const bad = closed ? loans : loans.filter(l => l.debt > worth(l, price)), coins = bad.reduce((s, l) => s + l.coins, 0), whole = !price || !coins ? 0 : noBuyer ? price : await asks(coins);
      if (whole === null) return null;
      return upper(rest + loans.reduce((s, l) => s + (bad.includes(l) ? Math.min(l.debt, worth(l, Math.min(whole, price))) : l.debt), 0));
    } catch { return null; }
  };
}
/** Less than this of a coin is worth nothing, whatever its price. */
const DUST = 1e-9;
/** The list of loans is used when it holds at least this part of the debt. */
const MOST_LOANS = 0.99;

export interface VaultCover { part: number; /** What the counted part earns a year, after the vault's fees. */ apr: number; /** Lost, or in markets that can't pay back. */ failed: number; /** In markets whose value is not known. */ unknown: number }
/** The same for a vault, from the test of each market it lends to: `part` is what `createCoverTest` answered. Null when nothing is missing. */
export function vaultCover({ total, idle, net }: Pick<VaultContents, 'total' | 'idle' | 'net'>, markets: { amount: number; apr: number; part: number | null | undefined }[]): VaultCover | null {
  const lent = markets.reduce((s, m) => s + m.amount, 0), all = Math.max(Number(total), Number(idle) + lent), sum = (list: typeof markets, of: (m: typeof markets[number]) => number) => list.reduce((s, m) => s + m.amount * of(m), 0) / all;
  const bad = markets.filter(m => m.part !== undefined && (m.part === null || m.part < PAID_BACK)), unknown = sum(bad, m => m.part === null ? 1 : 0);
  // Without a loss the markets and the idle money add up to the vault's total.
  const lost = Math.max(0, 1 - (Number(idle) + lent) / all), part = Math.max(0, 1 - lost - sum(bad, m => 1 - (m.part ?? 0))), whole = part >= PAID_BACK;
  if (whole && !bad.length) return null;
  const paid = net(sum(markets.filter(m => !bad.includes(m)), m => m.apr));
  return { part: whole ? 1 : part, apr: whole ? paid : part > 0 ? paid / part : 0, failed: lost + sum(bad, () => 1) - unknown, unknown };
}
