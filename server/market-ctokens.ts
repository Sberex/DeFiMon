import type { Address } from 'viem';
import type { MarketAlternative } from '../src/market-comparison.js';
import { allLent, ctokenCoins, ctokenGroups, ctokenMarkets, lostShare, readCTokens, type CTokenMarket } from './ctokens.js';
import { marketTerms } from './deposit-rate.js';
import { ctokenLender } from './deployments/ctoken-lenders.js';
import { ctokenLoanRate } from './loan-rate-models.js';
import { liquidityQuote, remaining } from './market-liquidity.js';
import { limited, marketPair, matchesBorrow, matchesSupply, option, type Reader } from './market-readers.js';
import { asksDeposit, rateFacts, type FoundMarket } from './rate-facts.js';
import { roomLeft, withRoom } from './supply-room.js';

/** Places to lend, and pairs of collateral and loan, at a lender with Compound v2's code (docs/lending/lending-specification.md). */
export const createCTokenMarketReader = (protocol: string): Reader => async (client, network, block, targets, warn) => {
  const lender = ctokenLender(protocol, network); if (!lender) return [];
  const all = [...await ctokenMarkets(client, lender, block)], coins = await ctokenCoins(client, lender, all, block), skipped: Address[] = [];
  const wanted = all.filter((_, i) => { const coin = coins[i]?.token.toLowerCase(); return coin && targets.some(t => matchesSupply(t, coin) || !!t.borrowed && matchesBorrow(t, coin)); });
  if (!wanted.length) return [];
  const [{ markets }, groups] = await Promise.all([readCTokens(client, lender, wanted, block, undefined, skipped), targets.some(t => t.borrowed) ? ctokenGroups(client, lender, block).catch(() => { warn(`${lender.name}’s groups of similar coins could not be read.`); return []; }) : []]);
  if (skipped.length) warn('Some markets could not be checked.');
  const rows = await limited(markets, async m => {
    const token = m.token.toLowerCase(), lends = targets.some(t => !t.borrowed && matchesSupply(t, token)), borrows = targets.some(t => t.borrowed && matchesBorrow(t, token));
    const loanRate = borrows || lends && asksDeposit(targets, t => matchesSupply(t, token)) ? await ctokenLoanRate(client, network, protocol, m, block) : null, sum = allLent(m), lost = lostShare(lender, m);
    return { m, token, loanRate, room: m.caps.supply === null ? undefined : roomLeft(m.caps.supply, sum, m.decimals), loss: lost ? { poolLoss: lost } : {}, free: m.caps.borrow === null ? m.cash : [m.cash, remaining(m.caps.borrow, m.borrowed)].reduce((a, b) => a < b ? a : b) };
  }, warn);
  // Two markets can hold the same coin (BNB and its wrapped form at Venus), so the market's own coin stands in the label where it matters.
  const twice = (m: CTokenMarket) => markets.filter(x => x.token.toLowerCase() === m.token.toLowerCase()).length > 1 ? ` · ${m.symbol} market` : '';
  const open = (s: typeof rows[number]) => s.m.open.supply && s.m.supplyApr !== null && (s.room === undefined || s.room.free > 0), cash = (m: CTokenMarket, raw: bigint, note: string) => liquidityQuote(raw, m.decimals, m.symbol, m.token, note);
  const place = (found: MarketAlternative, route: string): MarketAlternative => ({ ...found, url: lender.url, route: route.toLowerCase() });
  return targets.flatMap((t): FoundMarket[] => rows.filter(s => open(s) && matchesSupply(t, s.token)).flatMap((s): FoundMarket[] => {
    if (!t.borrowed) return [{ ...place(option(marketPair(t, s.token), lender.name, network, block, lender.comptroller, `${lender.title}${twice(s.m)}`, s.m.supplyApr!, null, null), s.m.market), ...s.loss, liquidity: cash(s.m, s.m.cash, 'Coins in this market that lenders can take back now.'), ...(t.discovery ? {} : withRoom(s.room)), ...rateFacts(t, { kind: 'ctoken-lent', market: s.m.market }, marketTerms(s.loanRate)) }];
    return rows.filter(b => b.m.market !== s.m.market && matchesBorrow(t, b.token) && b.m.borrowApr !== null).flatMap((b): FoundMarket[] => {
      const row = (limit: { loanLimit: number; saleLimit: number }, mode?: { id: bigint; label: string }): FoundMarket => ({
        ...place(option(marketPair(t, s.token, b.token), lender.name, network, block, lender.comptroller, `${lender.title}${mode ? ` · ${mode.label} mode` : ''}${twice(s.m)}${twice(b.m)}`, s.m.supplyApr!, b.m.borrowApr!, limit.saleLimit,
          `Variable borrowing APR. ${mode ? `The higher limit counts only after the wallet chose ${lender.name}’s “${mode.label}” mode, which lets it borrow the coins of that group alone. ` : ''}The collateral has to be switched on as collateral first. It is lent out there too.`), `${s.m.market}:${b.m.market}${mode ? `:${mode.id}` : ''}`),
        collateralLtv: limit.loanLimit, ...s.loss, liquidity: cash(b.m, b.free, 'Coins in this market that nobody has borrowed, limited by its borrow cap.'), loanRate: b.loanRate, ...(t.discovery ? {} : withRoom(s.room)), ...rateFacts(t, { kind: 'ctoken', market: b.m.market }),
      });
      const usual = b.m.open.borrow && b.free > 0n && s.m.loanLimit > 0 && s.m.saleLimit > 0 ? [row(s.m)] : [];
      const inGroups = groups.flatMap(g => { const c = g.markets.get(s.m.market.toLowerCase()), l = g.markets.get(b.m.market.toLowerCase()); return c && l?.borrow && c.loanLimit > 0 && (!usual.length || c.saleLimit > s.m.saleLimit) && b.free > 0n ? [row(c, g)] : []; });
      return [...usual, ...inGroups];
    });
  }));
};
