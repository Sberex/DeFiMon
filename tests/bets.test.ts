import { describe, expect, it } from 'vitest';
import tokens from '../config/token-matches.json' with { type: 'json' };
import { readyToSend, realBets } from '../src/bets.js';
import { betText } from '../src/BetsView.js';
import { equityOf, type ExchangeAccount, type ExchangeResult, type ExchangeShare, type ExchangeTrade } from '../src/exchanges.js';
import { exitSummary, readExit, type ExitCoin } from '../src/exits.js';
import { crossings } from '../src/limits.js';
import { followed, halfGone, lossSummary, pieces, tradeEvents, tradingAccounts } from '../src/losses.js';
import { dangers } from '../src/simple-view.js';
import type { ChainName, Portfolio } from '../src/types.js';
import { slowPart, whenFree } from '../src/when.js';
// Invented wallets. Part 3, 5 and 6 of the risk chapter in docs/derivatives/derivatives-specification.md, and "When can you have it?".
const at = '2026-12-25T10:00:00.000Z', now = Date.parse(at), DAY = 86_400_000, address = (tokens as unknown as Record<string, Record<string, string>>);
const dollars = (amount: number) => ({ symbol: 'USDC', address: null, amount, priceUsd: 1, valueUsd: amount, backs: 1, stable: true });
const trade = (coin: string, side: 'long' | 'short', sizeUsd: number, more: Partial<ExchangeTrade> = {}): ExchangeTrade => ({ id: `${coin}-${side}`, market: coin, coin, kind: 'crypto', side, size: 1, sizeUsd, entryPrice: sizeUsd, markPrice: sizeUsd, valueUsd: 0, isolatedUsd: null, maintenanceUsd: sizeUsd / 50, closePrice: null, leverage: null, priceUsd: null, fundingUsd: null, fundingApr: null, ...more });
const account = (id: string, coins: ExchangeAccount['coins'], trades: ExchangeTrade[]): ExchangeAccount => { const a = { id, name: null, coins, trades, waitingUsd: 0, equityUsd: 0, ownTotalUsd: null, month: null }; return { ...a, equityUsd: equityOf(a) }; };
const exchange = (id: ExchangeResult['exchange'], accounts: ExchangeAccount[], shares: ExchangeShare[] = []): ExchangeResult => ({ exchange: id, url: '', status: 'ok', updatedAt: at, warnings: [], accounts, shares });
const share = (id: string, valueUsd: number, more: Partial<ExchangeShare> = {}): ExchangeShare => ({ id, name: id, kind: 'pool', url: null, amount: 1, symbol: id, valueUsd, paidUsd: null, resultUsd: null, wayOut: 'Some day', freeOn: null, notes: [], coin: 'USDC', ...more });
const held = (chain: ChainName, network: string, symbol: string, valueUsd: number) => ({ chain, status: 'ok' as const, tokens: [{ address: address[symbol]![network]!, symbol, balance: 1, priceUsd: valueUsd, valueUsd }], pricedValueUsd: valueUsd, unpricedCount: 0, coverage: '' });
const wallet = (wallets: ReturnType<typeof held>[], exchanges: ExchangeResult[]) => ({ address: '0x' + '1'.repeat(40), chain: 'Ethereum', updatedAt: at, blockNumber: '1', protocols: [], wallets, exchanges }) as unknown as Portfolio;
/** 10 WBTC in the wallet, a short of 950,000 on Lighter backed by 100,000, and a long of ETH backed by ETH on GMX. */
const hedged = () => wallet([held('Ethereum', 'ethereum', 'WBTC', 1_000_000), held('Base', 'base', 'USDC', 30_000)], [
  exchange('lighter', [account('1', [dollars(100_000)], [trade('BTC', 'short', 950_000)]), account('2', [dollars(5_000)], [])]),
  exchange('gmx', [account('Arbitrum', [{ symbol: 'ETH', address: null, amount: 1, priceUsd: 20_000, valueUsd: 20_000, backs: 1, stable: false }], [trade('ETH', 'long', 100_000, { isolatedUsd: 20_000, maintenanceUsd: 1_000, margin: { symbol: 'ETH', usd: 20_000, stable: false, sameCoin: true } })])]),
]);

describe('what the wallet really bets on', () => {
  it('sets off a coin against a short of it on an exchange, and says that the exchange cannot see the coin', () => {
    const b = realBets(pieces(hedged())), btc = b.coins.find(c => c.coin === 'BTC')!, eth = b.coins.find(c => c.coin === 'ETH')!;
    expect(btc).toMatchObject({ owned: 1_000_000, shorts: 950_000, net: 50_000, hedged: 0.95, twice: false });
    // 100,000 less 19,000 needed, over 950,000 and the need that grows with it.
    expect(btc.outside!.room).toBeCloseTo(81_000 / 969_000, 4);
    expect(eth).toMatchObject({ owned: 20_000, longs: 100_000, net: 120_000, hedged: null, outside: null, twice: true });
    expect(b.gross).toBe(2_070_000); expect(b.net).toBe(170_000); expect(b.largest!.coin).toBe('ETH');
    expect(betText(btc)).toBe('BTC: you own $1,000,000 and are short $950,000. Together you gain or lose like $50,000 of BTC.');
  });
  it('knows staked and wrapped forms and prices by the thousand, and never sets off two different coins', () => {
    const b = realBets(pieces(wallet([held('HyperEVM', 'hyperevm', 'kHYPE', 40_000)], [exchange('aster', [account('main', [dollars(50_000)], [trade('HYPE', 'short', 10_000), trade('SOL', 'short', 30_000)])])])));
    expect(b.coins.map(c => [c.coin, c.net])).toEqual([['HYPE', 30_000], ['SOL', -30_000]]); expect(b.net).toBe(60_000);
    expect(followed({ coin: '1000PEPE', moves: 'other' }, true)).toBe('PEPE'); expect(followed({ coin: 'kBONK', moves: 'other' }, true)).toBe('BONK'); expect(followed({ coin: 'GOLD', moves: 'commodity' }, true)).toBe('XAU');
  });
  it('says nothing about a hedge when the other side is next to nothing', () => {
    const b = realBets(pieces(wallet([held('Ethereum', 'ethereum', 'WBTC', 60)], [exchange('lighter', [account('1', [dollars(50_000)], [trade('BTC', 'short', 90_000)])])])));
    expect(b.coins[0]).toMatchObject({ hedged: null, outside: null });
  });
});

describe('money when a trade goes wrong', () => {
  it('counts dollars that are ready, and what half of the money costs', () => {
    const p = hedged(), [first] = tradingAccounts(p).filter(a => a.name === 'Lighter');
    expect(readyToSend(pieces(p))).toBe(35_000); expect(first).toMatchObject({ spare: 81_000, net: -950_000, biggest: { coin: 'BTC', side: 'short', usd: 950_000 } });
    // Half would be lost after a rise of 5.3%, before the forced close at 8.4%.
    expect(halfGone(first!)).toMatchObject({ up: true, closesFirst: false }); expect(halfGone(first!).together).toBeCloseTo(50_000 / 950_000, 6);
    expect(halfGone({ own: 100, net: 150, biggest: { coin: 'A', side: 'long', usd: 40 }, falls: 0.1, rises: null })).toEqual({ up: false, together: 0.1, closesFirst: true, alone: null });
  });
  it('tests trades one by one and together, a lost hedge, and funding', () => {
    const events = Object.fromEntries(tradeEvents(pieces(hedged())).map(e => [e.name, e]));
    // BTC up 10% takes all 100,000. ETH down 10% takes 10,000 of the trade; the ETH behind it stands still in this test.
    expect(events['Every trade goes wrong at once']).toMatchObject({ loss: 110_000, forcedSales: 1 });
    expect(events['Your largest trade alone goes wrong']).toMatchObject({ detail: 'BTC rises 25%, all else stands still', loss: 100_000 });
    expect(events['An exchange closes your hedge, then prices fall']!.loss).toBeCloseTo(200_000 + 20_000, 6);
    expect(events['Funding turns against you']!.loss).toBeCloseTo(31_500, 6);
  });
  it('is a danger in Simple view, in plain words', () => {
    const p = hedged(), found = dangers(lossSummary(p, 1_155_000), null).find(d => d.id === 'trades')!;
    expect(found).toMatchObject({ title: 'Exchanges may close trades on 2 accounts', usd: 120_000 });
    expect(found.text).toBe('On the tightest one you have $100,000 on Lighter, with a bet of $950,000 on falling prices. If prices rise 8.4%, the exchange closes your trades and most of that money is gone.');
  });
  it('warns before a forced close, once for each account', () => {
    const found = crossings(hedged(), 1_155_000, null).filter(c => c.id.startsWith('close:'));
    expect(found).toEqual([{ id: 'close:Lighter:1', text: 'Lighter (Main account): the exchange closes your trades by force if prices rise 8.4%. High risk starts under 9.1%.' }]);
  });
});

describe('when can you have it', () => {
  const coin: ExitCoin = { network: 'base', token: address.USDC!.base!, symbol: 'USDC', amount: 30_000, inVault: false, usd: 30_000, holders: [] };
  const exits = exitSummary([readExit(coin, { network: 'base', token: coin.token, checkedAt: at, redemption: { state: 'unknown', amount: null }, sale: { state: 'dollars', usd: null } })]);
  it('puts every place in the group of its longest wait, and names what nobody tested', () => {
    const p = wallet([held('Base', 'base', 'USDC', 30_000), held('Ethereum', 'ethereum', 'WBTC', 700)], [exchange('ostium', [], [share('olp', 10_000, { waitDays: 5 }), share('locked', 8_000, { waitDays: 5, freeOn: now + 200 * DAY }), share('no-word', 2_000)]),
      exchange('nado', [account('a', [dollars(4_000), { ...dollars(6_000), symbol: 'NLP', waitDays: 4, note: 'Four days' }], [])])]);
    const s = whenFree(p, pieces(p), exits, now);
    expect(s.totals).toEqual({ now: 34_000, day: 0, week: 16_000, month: 0, later: 10_000 }); expect(s.untested).toBe(700); expect(s.beyond).toBe(true); expect(slowPart(s)).toBeCloseTo(10 / 60, 6);
    expect(s.rows.find(r => r.label === 'locked')).toMatchObject({ wait: 'later', why: 'Locked until 13 July 2027' });
    expect(crossings(p, 60_700, exits).find(c => c.id === 'slow-exit')!.text).toBe('17% of your money can’t be had within 7 days, or nobody says when. Your limit is 15%.');
  });
});
