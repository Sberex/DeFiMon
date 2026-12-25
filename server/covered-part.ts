import { formatUnits, parseAbi, zeroAddress, type Address, type Hex } from 'viem';
import { lendingLimits as limits } from '../src/app-config.js';
import { morphoPenalty } from '../src/forced-sale.js';
import type { NetworkId } from '../src/types.js';
import type { IsolatedMarket } from './lending-check.js';
import { morphoApi, type MorphoLoan } from './morpho-api.js';
import { networks } from './networks.js';
import type { VaultContents } from './morpho-rates.js';
import type { ChainClient } from './rpc.js';
import { walletPrices } from './wallet-prices.js';
/**
 * How much of the money lent to one market its borrowers can pay back (DeFiMon Manifest rule 88): the free coins, and for
 * every loan the smaller of its debt and what a sale of its collateral brings at the market's price. Used for Morpho and the
 * lenders that run its code.
 */
const abi = parseAbi(['function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)']);
/** Every loan of a market, or null where no service lists them. */
export type LoansOf = (network: NetworkId, id: Hex) => Promise<MorphoLoan[] | null>;
const morphoLoans: LoansOf = (network, id) => morphoApi().loans(networks[network].id, id);
interface Coin { decimals: number; priceUsd: number | null }
export interface CoverQuestion extends IsolatedMarket {
  id: Hex; /** What the market owes this lender, in the loan coin's smallest unit. */ claim: bigint; state: IsolatedMarket['state'] & { totalBorrowShares: bigint };
  /** What the lender's own source answers. Null when it is silent. Left out when it was not asked. */
  lenderPrice?: bigint | null;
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
export function createCoverTest(client: ChainClient, network: NetworkId, block: bigint, core: Address, options: { loansOf?: LoansOf; prices?: typeof walletPrices } = {}) {
  const { loansOf = morphoLoans, prices = walletPrices } = options;
  return async ({ id, claim, params, state, lenderPrice, ...known }: CoverQuestion): Promise<number | null | undefined> => {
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
      const [loanPlaces, places, held, loans] = await Promise.all([known.loan?.decimals ?? read(params.loanToken, 'decimals').then(Number), known.collateral?.decimals ?? read(token, 'decimals').then(Number), read(token, 'balanceOf', [core]) as Promise<bigint>, loansOf(network, id).catch(() => null)]);
      let price = quoted;
      if (price === null) { const found = await prices(client, network, block, [{ address: params.loanToken, decimals: loanPlaces }, { address: token, decimals: places }]); price = ratio({ decimals: loanPlaces, priceUsd: known.loan?.priceUsd ?? found.get(params.loanToken.toLowerCase()) ?? null }, { decimals: places, priceUsd: known.collateral?.priceUsd ?? found.get(token.toLowerCase()) ?? null }); }
      const amount = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals)), lent = amount(totalSupplyAssets, loanPlaces), owed = amount(totalBorrowAssets, loanPlaces), free = Math.max(0, lent - owed);
      const brings = (raw: bigint) => { const n = amount(raw, places); return n < DUST ? 0 : price === null ? NaN : n * price / (1 + penalty); };
      // The lender's books can name more collateral than its contract still holds. Only what is there can be sold.
      const most = brings(held), part = (paid: number) => Number.isNaN(paid) ? null : Math.min(1, Math.max((free + paid) / lent, free / amount(claim, loanPlaces)));
      const shares = Number(totalBorrowShares), listed = loans?.reduce((s, l) => s + Number(l.shares), 0) ?? 0;
      if (loans && shares > 0 && listed > shares * MOST_LOANS) {
        // The largest loans come first. The few small ones after the list count as paid back.
        const paid = loans.reduce((s, l) => s + Math.min(owed * Number(l.shares) / shares, brings(l.collateral)), owed * Math.max(0, 1 - listed / shares));
        return part(loans.every(l => brings(l.collateral) === 0) ? paid : Math.min(paid, most));
      }
      // Without the list only the upper limit is known: all collateral in the contract, also that of other markets.
      const upper = part(Math.min(owed, most));
      return upper !== null && upper < PAID_BACK ? upper : silent || upper === null ? null : undefined;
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
