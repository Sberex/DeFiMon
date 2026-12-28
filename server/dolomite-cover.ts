import type { NetworkId } from '../src/types.js';
import { dolomiteAbi } from './abis/dolomite.js';
import { sellOnExchanges, type Sell } from './collateral-sale.js';
import { isFull, PAID_BACK } from './covered-part.js';
import { coinsOf, dolomiteBalances, dolomiteMarkets, dolomiteToday, marginOf, partOf, type DolomiteMarketToday } from './dolomite.js';
import { dolomiteAccounts, type DolomiteAccounts } from './dolomite-accounts.js';
import { termCover, type TermLoan } from './midnight-cover.js';
import type { ChainClient } from './rpc.js';
/**
 * How much of a deposit the borrowers can pay back when everything in its market is lent out (DeFiMon Manifest rule 88). One account
 * can owe several coins against several others, so each loan gets its share of what is behind the account. A loan that is past its
 * limit is due now: its collateral counts as one sale, with the price drop of that sale, also when the lender leaves the loan open.
 */
export interface FullMarket {
  /** The part of all deposits that can be paid back, null when it can't be worked out. */ part: number | null;
  /** How much of the lent money is owed by loans past their limit, and against which coins. */ late: { part: number; behind: string[] } | null;
}
/** The largest loans are tested until this much of the debt is seen. The small ones after it count as paid back. */
const MOST_OF_DEBT = 0.995;
export type DolomiteCover = (market: DolomiteMarketToday) => Promise<FullMarket | undefined>;
/** Answers undefined while the market can pay out. */
export function createDolomiteCover(client: ChainClient, network: NetworkId, block: bigint, options: { accounts?: Pick<DolomiteAccounts, 'loansOf'>; markets?: typeof dolomiteMarkets; sell?: Sell } = {}): DolomiteCover {
  const { accounts = dolomiteAccounts, markets = dolomiteMarkets, sell = sellOnExchanges } = options, { margin, ownLimits, standsFor } = marginOf(network);
  return async market => {
    const whole = (n: number) => BigInt(Math.round(n * 1e6)); if (!isFull({ totalSupplyAssets: whole(market.supplied), totalBorrowAssets: whole(market.borrowed) }) || market.priceUsd === null) return undefined;
    try {
      const [list, borrowers] = await Promise.all([markets(client, network, block), accounts.loansOf(network, market.token)]), inside = await dolomiteBalances(client, network, borrowers, block);
      const owes = (i: number) => inside[i]!.find(b => b.market === market.id && b.amount < 0n)?.amount ?? 0n;
      const largest = borrowers.map((account, i) => ({ account, held: inside[i]!, debt: coinsOf(-owes(i), market.decimals) })).filter(l => l.debt > 0).sort((a, b) => b.debt - a.debt), all = largest.reduce((s, l) => s + l.debt, 0);
      let seen = 0; const tested = largest.filter(l => { if (seen >= all * MOST_OF_DEBT) return false; seen += l.debt; return true; }), used = [...new Set(tested.flatMap(l => l.held.map(b => b.market)))].map(id => list.find(m => m.id === id)!);
      const [today, values, own, common, spreads] = await Promise.all([
        dolomiteToday(client, network, used, block),
        client.multicall({ contracts: tested.map(l => ({ address: margin, abi: dolomiteAbi, functionName: 'getAdjustedAccountValues' as const, args: [{ owner: l.account.owner as `0x${string}`, number: l.account.number }] as const })), blockNumber: block, allowFailure: false, batchSize: 0 }),
        ownLimits ? client.multicall({ contracts: tested.map(l => ({ address: margin, abi: dolomiteAbi, functionName: 'getMarginRatioForAccount' as const, args: [{ owner: l.account.owner as `0x${string}`, number: l.account.number }] as const })), blockNumber: block, allowFailure: false, batchSize: 0 }) : [],
        client.readContract({ address: margin, abi: dolomiteAbi, functionName: 'getMarginRatio', blockNumber: block }),
        client.multicall({ contracts: used.map(m => ({ address: margin, abi: dolomiteAbi, functionName: 'getLiquidationSpreadForPair' as const, args: [m.id, market.id] as const })), blockNumber: block, allowFailure: false, batchSize: 0 }),
      ]);
      const of = (id: bigint) => today.find(m => m.id === id)!, seller = (token: string) => standsFor[token.toLowerCase()] ?? token;
      const loans = tested.map((l, i): TermLoan => {
        const [supplied, borrowed] = values[i]!, debts = l.held.filter(b => b.amount < 0n).map(b => ({ b, usd: coinsOf(-b.amount, of(b.market).decimals) * (of(b.market).priceUsd ?? 0) })), share = l.debt * market.priceUsd! / Math.max(debts.reduce((s, d) => s + d.usd, 0), l.debt * market.priceUsd!);
        return { debt: l.debt, ...(partOf(borrowed) * (1 + partOf(own[i] ?? common)) > partOf(supplied) ? { due: true as const } : {}), coins: l.held.filter(b => b.amount > 0n).map(b => ({ token: seller(of(b.market).coin.address), amount: coinsOf(b.amount, of(b.market).decimals) * share })) };
      });
      const facts = (token: string) => today.find(m => seller(m.coin.address).toLowerCase() === token.toLowerCase()), loan = { token: market.token, usd: market.priceUsd };
      // The list must hold all loans: what it leaves out is not known.
      const free = Math.max(0, market.supplied - market.borrowed) + all - seen;
      const part = all < market.borrowed * PAID_BACK ? null : await termCover({ claims: market.supplied, free, loans, penalty: token => partOf(spreads[today.indexOf(facts(token)!)]!), guess: token => facts(token)?.priceUsd ?? null, loanUsd: market.priceUsd }, (token, coins) => sell(client, network, margin, token, coins, loan));
      const late = loans.filter(l => l.due), behind = new Set(late.flatMap(l => tested[loans.indexOf(l)]!.held.filter(b => b.amount > 0n).map(b => of(b.market).coin.symbol)));
      return { part, late: late.length ? { part: late.reduce((s, l) => s + l.debt, 0) / all, behind: [...behind] } : null };
    } catch { return { part: null, late: null }; }
  };
}
