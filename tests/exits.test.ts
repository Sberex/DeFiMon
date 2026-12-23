import { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { encodeAbiParameters } from 'viem';
import { exitCoins, exitSummary, readExit, type ExitCoin, type ExitReading, type Redemption, type Sale } from '../src/exits.js';
import { exitText } from '../src/ExitCheck.js';
import type { Portfolio } from '../src/types.js';
import { createApp } from '../server/app.js';
import { exitService, parseExitQueries, quoteSale, readRedemption, type ExitQuery } from '../server/exits.js';
// Manifest rule 33: an exit is tested, not assumed.
const VAULT = '0x3000000000000000000000000000000000000003', DOLLAR = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', WALLET = '0x5ca1ab1e0000000000000000000000000000beef', LENDER = '0x4000000000000000000000000000000000000004', E18 = 10n ** 18n;
const query = (q: Partial<ExitQuery> = {}): ExitQuery => ({ network: 'ethereum', token: VAULT, amount: 1_000, inVault: false, holders: [LENDER, WALLET], ...q });

describe('what a vault pays today', () => {
  /** A vault holding dollars for its shares. `max` = the most a holder may redeem, `goes` = whether a redemption goes through. */
  const vault = (v: { asset?: boolean; held?: Record<string, bigint>; max?: bigint | null; cooldown?: bigint; goes?: boolean }) => {
    const tries: { account: unknown; data: string }[] = [];
    return { tries, client: {
      readContract: async ({ address, functionName, args }: { address: string; functionName: string; args: unknown[] }) => {
        if (functionName === 'asset' && v.asset !== false) return DOLLAR; if (functionName === 'decimals') return address === DOLLAR ? 6 : 18; if (functionName === 'symbol') return 'USDC';
        if (functionName === 'balanceOf') return (v.held ?? { [LENDER]: 50_000n * E18 })[String(args[0]).toLowerCase()] ?? 0n;
        if (functionName === 'maxRedeem' && v.max !== null) return v.max ?? 50_000n * E18; if (functionName === 'cooldownDuration' && v.cooldown !== undefined) return v.cooldown;
        if (functionName === 'convertToShares') return (args[0] as bigint) * 10n ** 12n / 2n; throw new Error('reverted');
      },
      call: async (c: { account: unknown; data: string }) => { tries.push(c); if (v.goes === false) throw new Error('reverted'); return { data: encodeAbiParameters([{ type: 'uint256' }], [1n]) }; },
    } as unknown as Parameters<typeof readRedemption>[0] };
  };
  const state = async (v: Parameters<typeof vault>[0], q?: Partial<ExitQuery>) => (await readRedemption(vault(v).client, query(q))).redemption;
  it('is open when a redemption of the whole amount goes through, tried from the contract that holds the coins', async () => {
    const v = vault({}); expect((await readRedemption(v.client, query())).redemption).toEqual({ state: 'open', amount: 1_000, paidIn: 'USDC' }); expect(v.tries).toHaveLength(1); expect(v.tries[0]!.account).toBe(LENDER);
  });
  it('pays only a part, or nothing, when the vault says so', async () => {
    expect(await state({ max: 8n * E18 })).toEqual({ state: 'part', amount: 8, paidIn: 'USDC' }); expect(await state({ max: 0n })).toEqual({ state: 'closed', amount: 0, paidIn: 'USDC' });
  });
  it('needs a wait when the vault has a cooldown and refuses a redemption now, whatever it says it would pay', async () => {
    expect(await state({ cooldown: 604_800n, goes: false })).toEqual({ state: 'wait', amount: 1_000, days: 7, paidIn: 'USDC' }); expect(await state({ cooldown: 0n })).toMatchObject({ state: 'open' });
  });
  it('is unknown, never closed, for a coin that is no standard vault, for coins nobody was found to hold, and when the try fails without a reason', async () => {
    expect(await state({ asset: false })).toEqual({ state: 'unknown', amount: null }); expect(await state({ held: {} })).toMatchObject({ state: 'unknown' }); expect(await state({ goes: false })).toMatchObject({ state: 'unknown' }); expect(await state({ max: null })).toMatchObject({ state: 'unknown' });
  });
  it('turns a deposit counted in the vault’s asset into shares', async () => { expect((await readRedemption(vault({}).client, query({ inVault: true }))).shares).toBe(500); });
});

describe('what a sale pays today', () => {
  const services = (kyber: unknown, pendle: { status: number; body: unknown } = { status: 400, body: { message: 'Token not found' } }) => vi.fn(async (url: string | URL | Request) => String(url).includes('kyberswap') ? Response.json(kyber) : Response.json(pendle.body, { status: pendle.status }));
  const route = (inUsd: number, outUsd: number) => ({ data: { routeSummary: { amountInUsd: String(inUsd), amountOutUsd: String(outUsd) } } });
  const sale = (f: ReturnType<typeof services>, amount = 1_000) => quoteSale(f as unknown as typeof fetch, query(), amount, 18, async () => 6);
  it('asks once when the price is fair, for a rounded amount and without the wallet', async () => {
    const f = services(route(1_230, 1_229)); expect(await sale(f, 1_234.5678)).toMatchObject({ state: 'quoted', source: 'KyberSwap', fair: true, usd: expect.closeTo(1_229 * 1_234.5678 / 1_230, 6) });
    expect(f).toHaveBeenCalledTimes(1); const url = String(f.mock.calls[0]![0]); expect(url).toContain('amountIn=1230000000000000000000'); expect(url).not.toContain(WALLET.slice(2));
  });
  it('asks for the other dollar coin and at Pendle while the price is poor, and takes the best', async () => {
    const f = services(route(1_000, 400), { status: 200, body: { routes: [{ outputs: [{ token: DOLLAR, amount: '950000000' }] }] } });
    expect(await sale(f)).toMatchObject({ state: 'quoted', usd: 950, source: 'Pendle', fair: false });
  });
  it('says no buyer was found only when every service answered so', async () => {
    expect(await sale(services({ message: 'route not found' }))).toEqual({ state: 'none', usd: null }); expect(await sale(services({ message: 'too many requests' }))).toEqual({ state: 'unknown', usd: null });
    expect(await sale(services({ message: 'route not found' }, { status: 500, body: null }))).toEqual({ state: 'unknown', usd: null });
  });
  it('needs no price for a dollar coin', async () => { const f = services({}); expect(await exitService({ client: () => { throw new Error('not needed'); }, fetcher: f as unknown as typeof fetch })([query({ token: DOLLAR })])).toMatchObject([{ sale: { state: 'dollars', usd: null } }]); expect(f).not.toHaveBeenCalled(); });
  it('looks on another network when a coin that lives on several has no buyer on its own, and keeps the answer', async () => {
    // sUSDai has the same address on Plasma and on Ethereum.
    const susdai = '0x0b2b2b2076d95dda7817e785989fe353fe955ef9', f = vi.fn(async (url: string | URL | Request) => Response.json(String(url).includes('kyberswap.com/ethereum') ? route(1_130, 1_129) : { message: 'route not found' }, { status: String(url).includes('kyberswap') ? 200 : 400 }));
    const reads = { readContract: async ({ functionName }: { functionName: string }) => { if (functionName === 'decimals') return 18; throw new Error('reverted'); }, call: async () => { throw new Error('reverted'); } };
    const check = exitService({ client: () => reads as never, fetcher: f as unknown as typeof fetch, now: () => 1_000 }), q = query({ network: 'plasma', token: susdai });
    expect(await check([q])).toEqual([{ network: 'plasma', token: susdai, checkedAt: '1970-01-01T00:00:01.000Z', redemption: { state: 'unknown', amount: null }, sale: { state: 'none', usd: null }, elsewhere: { network: 'ethereum', usd: 1_129 } }]);
    const calls = f.mock.calls.length; await check([q]); expect(f.mock.calls.length).toBe(calls);
  });
});

describe('the answer for one coin', () => {
  const coin: ExitCoin = { network: 'ethereum', token: VAULT, symbol: 'sUSDx', amount: 1_000, usd: 1_000, holders: [], inVault: false };
  const read = (redemption: Redemption, sale: Sale, extra: Partial<ExitReading> = {}) => readExit(coin, { network: 'ethereum', token: VAULT, checkedAt: '2026-12-22T18:00:00.000Z', redemption, sale, ...extra });
  const none: Redemption = { state: 'unknown', amount: null }, sold = (usd: number): Sale => ({ state: 'quoted', usd });
  it('takes the better way out, never the sum of both', () => { expect(read({ state: 'part', amount: 300 }, sold(400))).toMatchObject({ now: 400, week: 400, saleLoss: 600, verdict: 'stuck' }); expect(read({ state: 'open', amount: 1_000 }, sold(400))).toMatchObject({ now: 1_000, verdict: 'open' }); });
  it('tells a cost from a wait, a move and being stuck', () => {
    expect(read(none, sold(995)).verdict).toBe('open'); expect(read(none, sold(900)).verdict).toBe('costly'); expect(read({ state: 'wait', amount: 1_000, days: 7 }, sold(80))).toMatchObject({ now: 80, week: 1_000, verdict: 'late' });
    expect(read({ state: 'wait', amount: 1_000, days: 30 }, sold(80))).toMatchObject({ week: 80, verdict: 'stuck' }); expect(read(none, { state: 'none', usd: null }, { elsewhere: { network: 'base', usd: 998 } })).toMatchObject({ now: 0, week: 998, verdict: 'move' });
  });
  it('never calls a coin stuck because a check failed', () => { expect(read(none, { state: 'unknown', usd: null })).toMatchObject({ now: null, week: null, verdict: 'unknown' }); expect(readExit(coin, null).verdict).toBe('unknown'); expect(read({ state: 'closed', amount: 0 }, { state: 'unknown', usd: null }).verdict).toBe('unknown'); });
  it('says it in plain words', () => {
    expect(exitText(read({ state: 'part', amount: 3, paidIn: 'USDC' }, sold(400)))).toBe('Sold all at once it brings $400, 60% under its value. Its vault can pay only 0.3% of it now, in USDC.');
    expect(exitText(read({ state: 'wait', amount: 1_000, days: 7, paidIn: 'USDx' }, sold(998)))).toBe('Sold all at once it brings $998. Its vault pays after 7 days, in USDx.');
    expect(exitText(read(none, { state: 'none', usd: null }))).toBe('No buyer was found on Ethereum. Whether its issuer pays it back could not be tested.');
    expect(exitText(read(none, { state: 'none', usd: null }, { elsewhere: { network: 'base', usd: 998 } }))).toBe('No buyer was found on Ethereum. Moved to Base, it would sell for $998.');
  });
  it('adds up, with what is not known apart', () => { expect(exitSummary([read(none, sold(900)), read(none, { state: 'unknown', usd: null })])).toMatchObject({ value: 2_000, now: 900, week: 900, unknown: 1_000 }); });
});

describe('the coins to test', () => {
  const asset = (symbol: string, address: string, supplied: number, priceUsd: number | null) => ({ symbol, address, supplied, borrowed: 0, priceUsd, collateral: true, liquidationThreshold: null, liquidationPriceUsd: null });
  const portfolio = { address: WALLET, chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: [{ id: 'morpho', name: 'Morpho', status: 'ok', coverage: '', chain: 'Ethereum', positions: [
    { id: 'a', label: 'Loan', suppliedUsd: 0, debtUsd: 0, healthFactor: null, risk: 'lower', notes: [], marketAddress: LENDER, assets: [asset('sUSDx', VAULT, 2_000, 1.1), asset('Unpriced', DOLLAR, 5_000, null)] },
    { id: 'b', label: 'Savings vault', suppliedUsd: 0, debtUsd: 0, healthFactor: null, risk: 'no-debt', notes: [], marketAddress: LENDER, receiptTokens: [LENDER], assets: [asset('USDC', DOLLAR, 3_000, 1)] }] }],
    wallets: [{ chain: 'Ethereum', status: 'ok', coverage: '', pricedValueUsd: 0, unpricedCount: 0, tokens: [{ address: VAULT, symbol: 'sUSDx', balance: 500, priceUsd: 1.1, valueUsd: 550 }, { address: 'native', symbol: 'ETH', balance: 0.1, priceUsd: 3_000, valueUsd: 300 }] }] } as unknown as Portfolio;
  it('a deposit in a lending pool can only leave as far as the pool has free coins', () => {
    const lent = { ...portfolio, wallets: [], protocols: [{ ...portfolio.protocols[0]!, positions: [{ ...portfolio.protocols[0]!.positions[0]!, assets: [{ ...asset('USDC', DOLLAR, 3_000, 1), poolFree: 500 }] }] }] } as Portfolio, [coin] = exitCoins(lent);
    expect(coin).toMatchObject({ usd: 3_000, lentOut: 2_500 });
    const exit = readExit(coin!, { network: 'ethereum', token: DOLLAR, checkedAt: '', redemption: { state: 'unknown', amount: null }, sale: { state: 'dollars', usd: 3_000 } });
    expect(exit).toMatchObject({ now: 500, week: 3_000, verdict: 'late' }); expect(exitText(exit)).toBe('It is a dollar coin already. $2,500 of it sits in a lending pool that has no free coins to pay it out now.');
    // An unknown pool is not said to be empty here, and one with enough coins changes nothing.
    for (const poolFree of [null, 9_000]) { const [open] = exitCoins({ ...lent, protocols: [{ ...lent.protocols[0]!, positions: [{ ...lent.protocols[0]!.positions[0]!, assets: [{ ...asset('USDC', DOLLAR, 3_000, 1), poolFree }] }] }] } as Portfolio); expect(open).not.toHaveProperty('lentOut'); }
  });
  it('adds up every place a coin sits in, tests a savings deposit at its vault, and leaves out small and unpriced ones', () => {
    expect(exitCoins(portfolio)).toEqual([{ network: 'ethereum', token: LENDER, symbol: 'Savings vault', amount: 3_000, usd: 3_000, holders: [WALLET], inVault: true }, { network: 'ethereum', token: VAULT, symbol: 'sUSDx', amount: 2_500, usd: expect.closeTo(2_750, 6), holders: [LENDER, WALLET], inVault: false }]);
  });
  it('POST /api/exits checks its input and answers with one reading per coin', async () => {
    const check = vi.fn(async (q: ExitQuery[]) => q.map(x => ({ network: x.network, token: x.token, checkedAt: '', redemption: { state: 'unknown' as const, amount: null }, sale: { state: 'unknown' as const, usd: null } })));
    const args: unknown[] = Array(21).fill(undefined); args[13] = null; args[14] = null; args[15] = null; args[18] = check;
    const server = (createApp as (...a: unknown[]) => ReturnType<typeof createApp>)(...args).listen(0, '127.0.0.1'); await new Promise<void>(r => server.once('listening', r));
    const post = (body: unknown) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/exits`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), coins = [query()];
    try {
      expect(await (await post({ coins })).json()).toMatchObject({ exits: [{ token: VAULT }] });
      for (const bad of [{}, { coins: [] }, { coins: [{ ...coins[0], amount: -1 }] }, { coins: [{ ...coins[0], network: 'mars' }] }, { coins: [{ ...coins[0], token: 'x' }] }, { coins, more: 1 }]) expect((await post(bad)).status).toBe(400);
      expect(() => parseExitQueries({ coins: Array(31).fill(coins[0]) })).toThrow();
    } finally { await new Promise(r => server.close(r)); }
  });
});
