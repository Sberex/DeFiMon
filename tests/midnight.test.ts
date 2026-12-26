import { describe, expect, it, vi } from 'vitest';
import type { Address, Hex } from 'viem';
import { midnightPenalty, rateOf, readMidnight, saleOf } from '../server/adapters/midnight';
import { midnightContracts } from '../server/deployments/midnight';
import { termCover, type TermMarket } from '../server/midnight-cover';
import { midnightPrice, morphoApi, type MidnightBid, type MidnightHolding, type MidnightLoan } from '../server/morpho-api';
import { withOutlook } from '../server/risk-outlook';
import type { ChainClient } from '../server/rpc';
import { positionDetails } from '../server/chatgpt/positions';
import { riskLimits } from '../src/app-config';
import { exitCoins, readExit } from '../src/exits';
import { dateRisk, termText, valueToday, type FixedTerm } from '../src/fixed-term';
import { forcedSaleCost } from '../src/forced-sale';
import { positionHealth } from '../src/health';
import { LOSSES, loanRoom, lossSummary, pieces } from '../src/losses';
import { healthAtMarket } from '../src/market-health';
import { steppable } from '../src/planned-step';
import { recommendationPositions } from '../src/recommendations';
import { raisedText } from '../src/risk-outlook';
import { dangers } from '../src/simple-view';
import type { Portfolio, Position } from '../src/types';

const wallet = `0x${'1'.repeat(40)}` as Address, other = `0x${'2'.repeat(40)}` as Address, DAY = 86_400, now = 1_800_000_000, id = (n: number) => `0x${String(n).repeat(64)}` as Hex;
const USD = `0x${'a'.repeat(40)}` as Address, BTC = `0x${'b'.repeat(40)}` as Address, NEW = `0x${'c'.repeat(40)}` as Address, coins: Record<string, { symbol: string; decimals: number; usd: number | null }> = { [USD]: { symbol: 'USDC', decimals: 6, usd: 1 }, [BTC]: { symbol: 'cbBTC', decimals: 8, usd: 50_000 }, [NEW]: { symbol: 'NEW', decimals: 18, usd: 10 } };
const units = (n: number) => BigInt(Math.round(n * 1e6)), sat = (n: number) => BigInt(Math.round(n * 1e8));
interface Made { maturity: number; collateral: { token: Address; limit: number; /** What the lender's source says one coin costs, in dollars. Null when it does not answer. */ price: number | null }[]; credit?: bigint; pendingFee?: bigint; debt?: bigint; pledged?: bigint[]; withdrawable?: bigint; total?: bigint; threshold?: number; lockedApr?: number | null; bids?: MidnightBid[]; loans?: MidnightLoan[] }
const oracle = (m: number, i: number) => `0x${`${m}${i}`.padStart(40, 'd')}` as Address;
/** A made-up Midnight contract with one market for each entry. */
function read(markets: Made[], options: { complete?: boolean; sell?: (token: string, coins: number) => number | null } = {}) {
  const midnight = midnightContracts.ethereum!, at = (x: unknown) => markets[Number(String(x)[2]) - 1]!;
  const client = {
    getBlock: async () => ({ timestamp: BigInt(now) }),
    readContract: async ({ address, functionName, args = [] }: { address: string; functionName: string; args?: readonly unknown[] }): Promise<unknown> => {
      const coin = coins[address.toLowerCase()];
      if (functionName === 'symbol') return coin!.symbol; if (functionName === 'decimals') return coin!.decimals;
      if (functionName === 'price') { for (const [m, made] of markets.entries()) for (const [i, c] of made.collateral.entries()) if (oracle(m, i) === address) { if (c.price === null) throw new Error('silent'); return BigInt(Math.round(c.price * 1e6)) * 10n ** BigInt(36 + 6 - coins[c.token]!.decimals - 6); } }
      const m = functionName === 'updatePositionView' ? at(args[1]) : at(args[0]);
      switch (functionName) {
        case 'toMarket': return { chainId: 1n, midnight, loanToken: USD, collateralParams: m.collateral.map((c, i) => ({ token: c.token, lltv: BigInt(Math.round(c.limit * 1e4)) * 10n ** 14n, liquidationCursor: 3n * 10n ** 17n, oracle: oracle(markets.indexOf(m), i) })), maturity: BigInt(m.maturity), rcfThreshold: units(m.threshold ?? 0) };
        case 'updatePositionView': return [m.credit ?? 0n, m.pendingFee ?? 0n, 0n];
        case 'debt': return m.debt ?? 0n; case 'collateral': return m.pledged?.[Number(args[2])] ?? 0n;
        case 'withdrawable': return m.withdrawable ?? 0n; case 'totalUnits': return m.total ?? m.credit ?? 0n; case 'settlementFee': return 0n;
      }
      throw new Error(functionName);
    },
  } as unknown as ChainClient;
  const api = {
    midnightPositions: async () => ({ complete: options.complete ?? true, rows: markets.map((m, i): MidnightHolding => ({ id: id(i + 1), lockedApr: m.lockedApr === undefined ? 0.05 : m.lockedApr })) }),
    midnightBids: async (market: Hex) => at(market).bids ?? [], midnightLoans: async (market: Hex) => { const { loans } = at(market); if (!loans) throw new Error('no list'); return loans; },
    price: async (_: number, token: string) => coins[token.toLowerCase()]!.usd,
  };
  const sell = vi.fn(async (_c: unknown, _n: unknown, _h: unknown, token: string, amount: number) => options.sell ? options.sell(token.toLowerCase(), amount) : amount * coins[token.toLowerCase()]!.usd!);
  return readMidnight(client, wallet, 1n, 'ethereum', api, sell).then(result => ({ result, sell, p: result.positions[0]! }));
}
const btc = { token: BTC, limit: 0.86, price: 50_000 }, bid = (price: number, amount: number, maker: Address = other): MidnightBid => ({ maker, units: amount * 1e6, price });
const claim = (more: Partial<Made> = {}): Made => ({ maturity: now + 73 * DAY, collateral: [btc], credit: units(1010), ...more }), loan = (more: Partial<Made> = {}): Made => ({ maturity: now + 73 * DAY, collateral: [btc], debt: units(20_200), pledged: [sat(0.5)], ...more });
const portfolio = (positions: Position[]): Portfolio => ({ address: wallet, chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: [{ id: 'midnight', name: 'Morpho Midnight', status: 'ok', coverage: '', positions }] });

describe('the price of a unit and what others pay for a claim', () => {
  it('follows the contract’s price scale', () => {
    // Read from TickLib of the verified contract.
    for (const [tick, price] of [[3372, 0.5], [4488, 0.9961892], [4376, 0.9933566], [4240, 0.9869927], [4108, 0.9751751]] as const) expect(midnightPrice(tick)).toBeCloseTo(price, 7);
    expect(rateOf(1 / 1.01, 73 * DAY)).toBeCloseTo(0.05, 12); expect(rateOf(0, DAY)).toBeNull();
  });
  it('sells to the best offers first and never to the wallet itself', () => {
    const sale = saleOf(100e6, [bid(0.98, 60), bid(0.99, 50), bid(0.999, 1000, wallet)], wallet, 0); expect(sale.part).toBe(1); expect(sale.price).toBeCloseTo((0.99 * 50 + 0.98 * 50) / 100, 12);
    expect(saleOf(100e6, [bid(0.99, 25)], wallet, 0.01)).toEqual({ part: 0.25, price: expect.closeTo(0.98, 12) }); expect(saleOf(100e6, [bid(0.99, 500, wallet)], wallet, 0)).toEqual({ part: 0, price: 0 });
  });
});
describe('a claim with an end date (Manifest rule 97)', () => {
  it('is worth the amount due less the interest until its last day, at the rate others pay', async () => {
    // 1% for 73 days is 5% a year.
    const { p, result } = await read([claim({ lockedApr: 0.08, bids: [bid(1 / 1.01, 5000)] })]);
    expect(result.status).toBe('ok'); expect(p).toMatchObject({ depositOnly: true, debtUsd: 0, healthFactor: null, risk: 'no-debt', term: { kind: 'claim', due: 1010, lockedApr: 0.08, sellable: 1 } });
    expect(p.term!.marketApr).toBeCloseTo(0.05, 9); expect(p.suppliedUsd).toBeCloseTo(1000, 6); expect(p.assets[0]!.poolFree).toBeCloseTo(1000, 6);
    // What it earns is the rate that was locked in, whatever others pay today.
    expect(p.assets[0]!.supplyRate!.apr).toBe(0.08); expect(termText(p)).toContain('You get 1,010 USDC on 29 March 2027, in 73 days. You lent at 8.00% a year.');
  });
  it('goes by its own rate when nobody offers that much, and says how much could leave today', async () => {
    const { p } = await read([claim({ bids: [bid(0.99, 101), bid(0.999, 9000, wallet)] })]);
    expect(p.term).toMatchObject({ marketApr: null, sellable: 0.1 }); expect(p.suppliedUsd).toBeCloseTo(1000, 6); expect(p.assets[0]!.poolFree).toBeCloseTo(100, 6);
    expect(p.notes[0]).toContain('at your own rate of 5.00% a year'); expect(termText(p)).toContain('Others would buy 10.00% of it today.');
    // Without any rate the whole amount stands, and that is said.
    const unknown = await read([claim({ lockedApr: null })]); expect(unknown.p.suppliedUsd).toBe(1010); expect(unknown.p.assets[0]!.supplyRate!.apr).toBeNull(); expect(unknown.p.notes[0]).toContain('It is worth a little less');
  });
  it('takes the fee off that the contract still keeps back', async () => { expect((await read([claim({ pendingFee: units(10) })])).p.term!.due).toBe(1000); });
  it('earns nothing after its last day and can be taken out', async () => {
    const { p, sell } = await read([claim({ maturity: now - DAY, withdrawable: units(5000) })]);
    expect(p.suppliedUsd).toBe(1010); expect(p.assets[0]).toMatchObject({ poolFree: 1010, supplyRate30d: 0 }); expect(p.assets[0]!.supplyRate!.apr).toBe(0); expect(p.covered).toBeUndefined(); expect(sell).not.toHaveBeenCalled();
    expect(termText(p)).toContain('You can take all of it out now');
    // Until the last day the money can't move for a better rate. After it, it can.
    expect(recommendationPositions(portfolio([p]).protocols)).toHaveLength(1); expect(recommendationPositions(portfolio([(await read([claim()])).p]).protocols)).toHaveLength(0);
  });
  it('is out within a week only when its last day is, or when others buy it', async () => {
    const exit = async (made: Made) => { const [coin] = exitCoins(portfolio([(await read([made])).p])); return readExit(coin!, { network: 'ethereum', token: USD, checkedAt: '', redemption: { state: 'unknown', amount: null }, sale: { state: 'dollars', usd: null } }); };
    const big = { credit: units(101_000), bids: [bid(0.99, 10_100)] }, far = await exit(claim(big)); expect(far.verdict).toBe('late'); expect(far.now).toBeCloseTo(10_000, 0); expect(far.week).toBeCloseTo(10_000, 0); expect(far.lentOut).toBeUndefined();
    const near = await exit(claim({ ...big, maturity: now + 3 * DAY })); expect(near.verdict).toBe('late'); expect(near.week).toBeCloseTo(near.usd, 6); expect(near.now).toBeLessThan(near.usd / 5);
  });
});
describe('a loan with an end date (Manifest rules 97 and 98)', () => {
  it('owes the whole amount due at its lender, and today’s value in net value', async () => {
    const { p } = await read([loan({ bids: [bid(1 / 1.01, 50_000)] })]);
    // 0.5 BTC × 50,000 × 86% ÷ 20,200.
    expect(p.healthFactor).toBeCloseTo(21_500 / 20_200, 9); expect(p.debtUsd).toBeCloseTo(20_000, 4); expect(p.protocolDebtUsd).toBe(20_200); expect(p.suppliedUsd).toBe(25_000); expect(p.risk).toBe('high');
    expect(p.assets.find(a => a.symbol === 'cbBTC')).toMatchObject({ supplied: 0.5, collateral: true, liquidationThreshold: 0.86 }); expect(p.assets.find(a => a.symbol === 'cbBTC')!.liquidationPriceUsd).toBeCloseTo(20_200 / 0.5 / 0.86, 6);
    expect(p.assets[0]).toMatchObject({ borrowed: expect.closeTo(20_000, 4), borrowRate30d: 0.05, loanRate: { model: 'locked', today: 0.05 } });
    // The same figure at the market's price: the amount due counts there too.
    expect(healthAtMarket(p, a => coins[a]!.usd!)!.healthFactor).toBeCloseTo(p.healthFactor!, 9);
  });
  it('knows its own penalty and closes only what is needed, or all when little would be left', async () => {
    const { p } = await read([loan({ threshold: 10_000 })]); expect(p.forcedSale).toMatchObject({ closes: 'needed', target: 1, allUnderUsd: 10_000 }); expect(p.forcedSale!.penalty).toBeCloseTo(1 / (1 - 0.3 * 0.14) - 1, 9); expect(midnightPenalty(0.77, 0.3)).toBeCloseTo(0.0741, 4);
    const rule = { penalty: 0.044, closes: 'needed' as const, target: 1 }, part = forcedSaleCost(rule, 0.99, 1000, 1200); expect(part).toBeLessThan(10); expect(forcedSaleCost({ ...rule, allUnderUsd: 5000 }, 0.99, 1000, 1200)).toBeCloseTo(44, 9);
  });
  it('counts the loan’s own coin as collateral too, and each coin with its own limit', async () => {
    const { p } = await read([loan({ collateral: [btc, { token: USD, limit: 0.98, price: 1 }], pledged: [sat(0.4), units(5000)] })]);
    expect(p.assets).toHaveLength(2); expect(p.healthFactor).toBeCloseTo((20_000 * 0.86 + 5000 * 0.98) / 20_200, 9); expect(p.assets[0]).toMatchObject({ symbol: 'USDC', supplied: 5000, collateral: true, liquidationThreshold: 0.98 }); expect(p.label).toContain('cbBTC / USDC');
  });
  it('is closable after its last day, whatever its health factor is', async () => {
    const { p } = await read([loan({ maturity: now - DAY, pledged: [sat(2)] })]);
    expect(p.healthFactor).toBeGreaterThan(4); expect(p).toMatchObject({ risk: 'liquidatable', closableAnyTime: true, forcedSale: { closes: 'all' } }); expect(p.debtUsd).toBe(20_200); expect(termText(p)).toContain('Pay it back at once');
    expect(positionHealth(pieces(portfolio([p])), null)[0]).toMatchObject({ state: 'impaired' });
  });
  it('has no health factor when a price source is silent', async () => {
    const { p, result } = await read([loan({ collateral: [{ ...btc, price: null }] })]); expect(p.healthFactor).toBeNull(); expect(p.risk).toBe('unknown'); expect(result.status).toBe('partial'); expect(p.collateralOracleChecks).toMatchObject([{ status: 'unavailable' }]);
  });
});
describe('the last day as a risk of its own (Manifest rule 98)', () => {
  const flat = async () => new Map(Array.from({ length: riskLimits.leastPastDays + 30 }, (_, i) => [i, 100] as const)), soon = LOSSES.limits.daysToReact - 1, later = riskLimits.watchInterestDays - 1;
  const labelled = async (days: number, collateral = 5) => (await withOutlook([(await read([loan({ maturity: now + days * DAY, pledged: [sat(collateral)] })])).result], 'ethereum', flat))[0]!.positions[0]!;
  it('makes the label stricter as the day comes near, and never milder', async () => {
    expect((await labelled(300)).risk).toBe('lower'); const watch = await labelled(later), high = await labelled(soon);
    expect(watch).toMatchObject({ risk: 'watch', riskOutlook: { raisedFrom: 'lower' } }); expect(high.risk).toBe('high'); expect(raisedText(high)).toMatch(/^This loan ends in \d+ days, on /); expect(high.notes.at(-1)).toContain('stricter than the health factor alone');
    // A thin cushion stays High risk however far the day is.
    expect((await labelled(300, 0.48)).risk).toBe('high'); expect(raisedText(await labelled(300))).toBeNull();
    expect(positionDetails(high)).toMatchObject({ fixedTerm: { kind: 'loan', coinsDue: 20_200, coin: 'USDC', daysLeft: soon, ended: false }, whyRiskLabelIsStricter: expect.stringContaining('This loan ends') });
  });
  it('never says that interest closes it: the amount due holds all interest already', async () => {
    const [piece] = pieces(portfolio([await labelled(300)])), room = loanRoom(piece!); expect(room).toMatchObject({ known: true, days: null }); expect(room.full!.later).toBeCloseTo(room.full!.now, 12); expect((await labelled(300)).riskOutlook!.interestDays).toBeUndefined(); expect(steppable(piece!)).toBe(false);
  });
  it('is one of the dangers in Simple view', async () => {
    const all = portfolio([await labelled(soon)]), found = dangers(lossSummary(all, 229_800)!, null).find(d => d.id === 'ends'); expect(found).toMatchObject({ title: 'A loan has to be paid back soon' }); expect(found!.text).toContain('due on');
    expect(positionHealth(pieces(all), null)[0]!.reasons[0]).toContain('It has to be paid back by');
  });
  it('is for loans only', () => { const t: FixedTerm = { kind: 'claim', symbol: 'USDC', due: 10, endsAt: now + DAY, readAt: now, lockedApr: 0.1, marketApr: null }; expect(dateRisk(t)).toBeNull(); expect(dateRisk({ ...t, kind: 'loan' })).toBe('high'); expect(valueToday({ ...t, endsAt: now - DAY })).toBe(10); });
});
describe('what the borrowers can pay back (Manifest rule 88)', () => {
  const lent = { credit: units(100_000), total: units(200_000), bids: [] }, owes = (debt: number, amount: number): MidnightLoan => ({ debt: units(debt), coins: [{ token: BTC, amount: sat(amount) }] });
  it('is tested only where something points to a loss', async () => {
    const { p, sell } = await read([claim(lent)]); expect(p.covered).toBeUndefined(); expect(sell).not.toHaveBeenCalled();
    // The lender's price is far above the market's: the borrowers' coins are sold on the exchanges.
    const high = await read([claim({ ...lent, collateral: [{ ...btc, price: 90_000 }], loans: [owes(200_000, 5)] })]); expect(high.sell).toHaveBeenCalled(); expect(high.p.covered).toMatchObject({ part: 1 }); expect(high.p.assets[0]!.supplyRate!.apr).toBe(0.05);
  });
  it('counts only the covered part, without its interest', async () => {
    // Half the loans have 1 BTC for 100,000: a sale brings 50,000 less the penalty of 4.38%.
    const { p } = await read([claim({ ...lent, collateral: [{ ...btc, price: null }], loans: [owes(100_000, 5), owes(100_000, 1)] })], { sell: (_, n) => n * 50_000 }), part = (100_000 + 50_000 / (1 + midnightPenalty(0.86, 0.3))) / 200_000;
    expect(p.covered!.part).toBeCloseTo(part, 9); expect(p.suppliedUsd).toBeCloseTo(100_000 / 1.01 * part, 4); expect(p.assets[0]!.supplyRate!.apr).toBe(0); expect(p.assets[0]!.uncovered).toBeCloseTo(100_000 / 1.01 * (1 - part), 4);
  });
  it('is unknown, not zero, when the loans or the sale can’t be read', async () => {
    for (const x of [await read([claim({ ...lent, collateral: [{ ...btc, price: 0 }] })]), await read([claim({ ...lent, collateral: [{ ...btc, price: null }], loans: [owes(200_000, 1)] })], { sell: () => null })]) { expect(x.p.covered!.part).toBeNull(); expect(x.p.suppliedUsd).toBeNull(); }
  });
  const market = (more: Partial<TermMarket>): TermMarket => ({ claims: 100, free: 0, loans: [], penalty: () => 0, guess: () => null, loanUsd: 1, ...more });
  it('sells the coins of the loans that are not covered at once, with the price drop of that sale', async () => {
    // Small sales bring $10 a coin, a sale of 1,000 coins only $2.
    const sell = async (_: string, n: number) => n * (n > 100 ? 2 : 10), loans = [{ debt: 60, coins: [{ token: NEW, amount: 50 }] }, { debt: 40_000, coins: [{ token: NEW, amount: 1000 }] }];
    expect(await termCover(market({ claims: 40_060, loans }), sell)).toBeCloseTo((60 + 2000) / 40_060, 9);
  });
  it('says nothing when the list of loans is short, or when a coin with a price finds no buyer here', async () => {
    const loans = [{ debt: 50, coins: [{ token: NEW, amount: 100 }] }]; expect(await termCover(market({ loans }), async (_, n) => n)).toBeNull();
    expect(await termCover(market({ claims: 50, loans, guess: () => 1 }), async () => 0)).toBeNull(); expect(await termCover(market({ claims: 50, loans }), async () => 0)).toBe(0);
  });
});
describe('Morpho’s lookup service', () => {
  const api = (data: unknown) => morphoApi((async () => new Response(JSON.stringify({ data, cursor: null }))) as unknown as typeof fetch), row = { chain_id: 1, market_id: id(1), user_address: wallet, credit: '10', debt: '0', effective_apr: 0.04 };
  it('gives the wallet’s markets on one network, and refuses an answer about another wallet', async () => {
    const answers = (rows: unknown) => morphoApi((async (url: string) => new Response(JSON.stringify({ data: String(url).includes('/users/') ? rows : [{ chain_id: 1 }, { chain_id: 8453 }], cursor: null }))) as unknown as typeof fetch);
    expect(await answers([row, { ...row, chain_id: 8453, market_id: id(2) }]).midnightPositions(wallet, 1)).toEqual({ complete: true, rows: [{ id: id(1), lockedApr: 0.04 }] });
    await expect(answers([{ ...row, user_address: other }]).midnightPositions(wallet, 1)).rejects.toThrow();
  });
  it('gives the offers to lend with their price, and every loan with its coins', async () => {
    expect(await api([{ units: '5000000', offer: { buy: true, tick: 4376, maker: other } }]).midnightBids(id(1))).toEqual([{ maker: other, units: 5e6, price: 0.9933566 }]); await expect(api([{ units: '5', offer: { buy: false, tick: 4376, maker: other } }]).midnightBids(id(1))).rejects.toThrow();
    const lender = { market_id: id(1), debt: '0', collaterals: [] }, borrower = { market_id: id(1), debt: '7', collaterals: [{ token: BTC, amount: '3' }] }; expect(await api([lender, borrower]).midnightLoans(id(1))).toEqual([{ debt: 7n, coins: [{ token: expect.stringMatching(new RegExp(BTC, 'i')), amount: 3n }] }]);
    await expect(api([{ ...borrower, market_id: id(2) }]).midnightLoans(id(1))).rejects.toThrow();
  });
});
it('keeps what it read when one market fails, and names a list that was cut off', async () => {
  const { result } = await read([claim(), { ...claim(), collateral: undefined as never }], { complete: false }); expect(result.status).toBe('partial'); expect(result.balanceDiscoveryComplete).toBe(false); expect(result.positions[1]).toMatchObject({ suppliedUsd: null, risk: 'unknown' }); expect(result.message).toContain('cut off');
});
