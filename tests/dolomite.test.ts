import { describe, expect, it, vi } from 'vitest';
import type { Address } from 'viem';
import { readDolomite } from '../server/adapters/dolomite';
import { createDolomiteAccounts, type DolomiteAccounts } from '../server/dolomite-accounts';
import { createDolomiteCover } from '../server/dolomite-cover';
import { createDolomiteMarkets, dolomiteToday } from '../server/dolomite';
import { DOLOMITE_INDEX, dolomiteContracts, dolomiteDeployments } from '../server/deployments/dolomite';
import { dolomiteLoanRate } from '../server/loan-rate-models';
import { campaignPlaces } from '../server/merkl-list';
import { createMonthRates } from '../server/month-rates';
import { protocolDeployment } from '../server/tx-history/protocol-deployments';
import type { ChainClient } from '../server/rpc';
import config from '../config/config.json';
import { forcedSaleCost } from '../src/forced-sale';
import { rateAfter } from '../src/loan-rate';
import { walletHoldings } from '../src/merkl-wallet';
import { positionLinks } from '../src/position-links';
import type { NetworkId, Portfolio } from '../src/types';

const a = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address, wad = (n: number) => BigInt(Math.round(n * 1e9)) * 10n ** 9n, YEAR = 365 * 86_400, DAY = 86_400, NOW = 1_800_000_000;
const WALLET = a(0xabc), VAULT = a(0xdef), LONG = 32240150336664509314013882100458201794439878083374431556084268488477773350727n;
interface Coin { token: Address; symbol: string; decimals: number; price: number; supply?: number; borrow?: number; free?: number; apr?: number; premium?: number; spread?: number; earns?: number; inside?: { at: Address; symbol: string }; vaults?: Record<string, Address> }
interface Account { owner: Address; number: bigint; /** Below zero: owed. */ coins: Record<number, number>; ratio?: number; spread?: number }
const ETH = 0, USD = 1, GAS = 2, POOL = 3;
const world = (extra: Partial<Record<number, Partial<Coin>>> = {}): Coin[] => ([
  { token: a(0x10), symbol: 'WETH', decimals: 18, price: 2_000, supply: 1_000, borrow: 100, free: 900, apr: 0.03 }, { token: a(0x11), symbol: 'USDC', decimals: 6, price: 1, supply: 100_000, borrow: 80_000, free: 20_000, apr: 0.1 },
  { token: a(0x12), symbol: 'GAS', decimals: 18, price: 5, supply: 1_000, borrow: 0, free: 1_000, premium: 0.25, spread: 1 }, { token: a(0x13), symbol: 'dGM', decimals: 18, price: 1.5, supply: 5_000, inside: { at: a(0x99), symbol: 'GM' }, vaults: { [WALLET]: VAULT } },
] as Coin[]).map((c, i) => ({ ...c, ...extra[i] }));
/** A small Dolomite: one ratio of 15%, a penalty of 5%, and 80% of the interest for the lenders. */
function lender(coins: Coin[], accounts: Account[]) {
  const RATIO = 0.15, value = (raw: number) => ({ value: wad(raw) }), of = (id: unknown) => coins[Number(id)]!, find = (x: unknown) => { const { owner, number } = (x ?? {}) as { owner?: string; number?: bigint }; return owner === undefined ? undefined : accounts.find(y => y.owner.toLowerCase() === owner.toLowerCase() && y.number === number); };
  const units = (n: number, c: Coin) => BigInt(Math.round(n * 1e6)) * 10n ** BigInt(c.decimals - 6);
  const answer = ({ address, functionName, args = [] }: { address: string; functionName: string; args?: readonly unknown[] }): unknown => {
    const coin = coins.find(c => c.token === address), c = of(args[0]), account = find(args[0]);
    switch (functionName) {
      case 'getNumMarkets': return BigInt(coins.length); case 'getMarketTokenAddress': return c.token; case 'symbol': return coin?.symbol ?? coins.find(x => x.inside?.at === address)!.inside!.symbol; case 'decimals': return coin!.decimals;
      case 'UNDERLYING_TOKEN': if (!coin?.inside) throw Error('no such function'); return coin.inside.at; case 'getVaultByAccount': return coin?.vaults?.[String(args[0])] ?? a(0); case 'balanceOf': return units(coin!.free ?? 0, coin!);
      case 'getMarginRatio': return value(RATIO); case 'getEarningsRate': return value(0.8); case 'getMarketEarningsRateOverride': return value(c.earns ?? 0); case 'getMarketMarginPremium': return value(c.premium ?? 0);
      // Interest of 10% since the start: the balance is the share times the index.
      case 'getMarketTotalPar': return { borrow: units((c.borrow ?? 0) / 1.1, c), supply: units((c.supply ?? 0) / 1.1, c) }; case 'getMarketCurrentIndex': return { borrow: wad(1.1), supply: wad(1.1), lastUpdate: NOW };
      case 'getMarketPrice': return { value: BigInt(Math.round(c.price * 1e6)) * 10n ** BigInt(30 - c.decimals) }; case 'getMarketInterestRate': return { value: BigInt(Math.round((c.apr ?? 0) * 1e18 / YEAR)) };
      case 'getAccountBalances': { const held = Object.entries(account?.coins ?? {}); return [held.map(([id]) => BigInt(id)), held.map(([id]) => of(id).token), held.map(([, n]) => ({ sign: n > 0, value: 1n })), held.map(([id, n]) => ({ sign: n > 0, value: units(Math.abs(n), of(id)) }))]; }
      case 'getAdjustedAccountValues': return [1, -1].map(side => ({ value: Object.entries(account!.coins).filter(([, n]) => n * side > 0).reduce((s, [id, n]) => s + BigInt(Math.round(Math.abs(n) * of(id).price * (account!.ratio || side > 0 && !of(id).premium ? 1 : side > 0 ? 1 / (1 + of(id).premium!) : 1 + (of(id).premium ?? 0)) * 1e9)) * 10n ** 27n, 0n) }));
      case 'getMarginRatioForAccount': return value(account!.ratio ?? RATIO); case 'getMarginRatioOverrideByAccount': return value(account!.ratio ?? 0);
      case 'getLiquidationSpreadForPair': return value(0.05 * (1 + (of(args[0]).spread ?? 0)) * (1 + (of(args[1]).spread ?? 0))); case 'getLiquidationSpreadForAccountAndPair': return value(find(args[0])!.spread ?? 0.05 * (1 + (of(args[1]).spread ?? 0)) * (1 + (of(args[2]).spread ?? 0)));
      default: throw Error(functionName);
    }
  };
  const client = { readContract: async (q: Parameters<typeof answer>[0]) => answer(q), multicall: async ({ contracts, allowFailure }: { contracts: Parameters<typeof answer>[0][]; allowFailure: boolean }) => contracts.map(q => { try { const result = answer(q); return allowFailure ? { status: 'success', result } : result; } catch (error) { if (!allowFailure) throw error; return { status: 'failure', error }; } }) } as unknown as ChainClient;
  const list: DolomiteAccounts = { list: async () => ({ of: owner => accounts.filter(x => x.number && x.owner.toLowerCase() === owner.toLowerCase()).map(x => x.number), fresh: true }), loansOf: async (_, token) => accounts.filter(x => Object.entries(x.coins).some(([id, n]) => n < 0 && of(id).token.toLowerCase() === token.toLowerCase())).map(({ owner, number }) => ({ owner, number })) };
  return { client, list };
}
const read = async (coins: Coin[], accounts: Account[], network: NetworkId = 'arbitrum', change: Partial<DolomiteAccounts> = {}, sell = async (token: string, n: number): Promise<number | null> => n * (coins.find(c => c.token === token || c.inside?.at === token)?.price ?? 0)) => {
  const { client, list } = lender(coins, accounts), markets = createDolomiteMarkets(), own = { ...list, ...change };
  return readDolomite(client, WALLET, 1n, network, { accounts: own, markets, cover: createDolomiteCover(client, network, 1n, { accounts: own, markets, sell: async (_c, _n, _h, token, n) => sell(token, n) }) });
};

describe('Dolomite’s accounts', () => {
  it('are positions of their own, with the lender’s health factor and rates', async () => {
    const { positions, status } = await read(world(), [{ owner: WALLET, number: 0n, coins: { [USD]: 500 } }, { owner: WALLET, number: LONG, coins: { [ETH]: 1, [GAS]: 100, [USD]: -1_000 } }]);
    expect(status).toBe('ok'); expect(positions.map(p => p.id)).toEqual(['dolomite-0', `dolomite-${LONG}`]); const [balance, loan] = positions as [typeof positions[0], typeof positions[0]];
    // Lenders get 80% of the interest that is paid on the 80% that is lent out.
    expect(balance).toMatchObject({ label: 'Dolomite Balance', suppliedUsd: 500, debtUsd: 0, healthFactor: null, risk: 'no-debt', receiptTokens: [] }); expect(balance.assets[0]!.supplyRate!.apr).toBeCloseTo(0.1 * 0.8 * 0.8, 6);
    // A coin with a premium of 25% counts with 80% of its value.
    expect(loan).toMatchObject({ label: 'WETH + GAS / USDC', suppliedUsd: 2_500, debtUsd: 1_000, liquidationModel: 'linear' }); expect(loan.healthFactor).toBeCloseTo((2_000 + 500 / 1.25) / 1_150, 6);
    const [eth, gas, usd] = loan.assets; expect(eth!.liquidationThreshold).toBeCloseTo(1 / 1.15, 9); expect(gas!.liquidationThreshold).toBeCloseTo(1 / 1.15 / 1.25, 9); expect(eth!.liquidationPriceUsd).toBeCloseTo(1_150 - 400, 4); expect(usd!.borrowRate!.apr).toBeCloseTo(0.1, 6);
    // 5% for ETH and 10% for the other coin, by what is behind the loan. Down to a health factor of 0.95 half of it is closed.
    expect(loan.forcedSale).toMatchObject({ closes: 'half', allBelow: 0.95 }); expect(loan.forcedSale!.penalty).toBeCloseTo((2_000 * 0.05 + 500 * 0.1) / 2_500, 9); expect(forcedSaleCost(loan.forcedSale!, 0.94, 1_000, 1_081)).toBeCloseTo(1_000 * 0.06, 6);
  });
  it('count a borrowed coin with a premium as more debt', async () => {
    const loan = (await read(world({ [GAS]: { borrow: 10 } }), [{ owner: WALLET, number: LONG, coins: { [USD]: 1_000, [GAS]: -100 } }])).positions[0]!;
    expect(loan.debtUsd).toBe(500); expect(loan.healthFactor).toBeCloseTo(1_000 / (500 * 1.25 * 1.15), 6); expect(loan.liquidationModel).toBe('linear'); expect(loan.assets[0]!.liquidationPriceUsd).toBeCloseTo(500 * 1.25 * 1.15 / 1_000, 6);
  });
  it('can have limits of their own on Ethereum, and then no premium counts', async () => {
    const loan = (await read(world(), [{ owner: WALLET, number: LONG, coins: { [GAS]: 300, [USD]: -1_000 }, ratio: 0.25, spread: 0.07 }], 'ethereum')).positions[0]!;
    expect(loan.healthFactor).toBeCloseTo(1_500 / 1_250, 6); expect(loan.liquidationModel).toBe('linear'); expect(loan.forcedSale!.penalty).toBeCloseTo(0.07, 9); expect(loan.notes.some(n => n.includes('at least 125.0% of the loan'))).toBe(true);
  });
  it('are found in the vault that a coin has for this wallet, and shown with the real coin', async () => {
    const { positions } = await read(world(), [{ owner: VAULT, number: 7n, coins: { [POOL]: 1_000, [ETH]: -0.5 } }, { owner: VAULT, number: 0n, coins: { [POOL]: 10 } }, { owner: a(0x777), number: 7n, coins: { [POOL]: 1_000 } }]);
    expect(positions.map(p => p.label)).toEqual(['GM in your vault', 'GM / WETH']); const loan = positions[1]!; expect(loan.id).toBe(`dolomite-${VAULT}-7`);
    expect(loan.assets[0]).toMatchObject({ symbol: 'GM', address: a(0x99), supplied: 1_000, ctokens: [{ market: a(0x13) }] }); expect(loan.assets[0]!.supplyRate!.apr).toBe(0); expect(loan.forcedSale).toMatchObject({ closes: 'all' }); expect(loan.notes.some(n => n.includes(VAULT))).toBe(true);
  });
  it('are left out when only a rest too small to matter is in them', async () => {
    const least = config.dolomite.ignoreAccountBelowUsd; expect((await read(world(), [{ owner: WALLET, number: 0n, coins: { [USD]: least / 2 } }, { owner: WALLET, number: LONG, coins: { [USD]: least * 2 } }])).positions.map(p => p.id)).toEqual([`dolomite-${LONG}`]);
  });
  it('are not called complete while the list of them is missing or old', async () => {
    const accounts = [{ owner: WALLET, number: 0n, coins: { [USD]: 500 } }], silent = await read(world(), accounts, 'arbitrum', { list: async () => { throw Error('no answer'); } }); expect(silent).toMatchObject({ status: 'partial', positions: [{ id: 'dolomite-0' }] }); expect(silent.message).toContain('Its loans can be missing');
    expect((await read(world(), [], 'arbitrum', { list: async () => ({ of: () => [], fresh: false }) })).message).toContain('a new one can be missing'); expect(await read(world(), [])).toMatchObject({ status: 'ok', positions: [] });
  });
  it('without a price are shown, but have no value', async () => { expect(await read(world({ [GAS]: { price: 0 } }), [{ owner: WALLET, number: 0n, coins: { [GAS]: 5 } }])).toMatchObject({ status: 'partial', positions: [{ suppliedUsd: null }] }); });
});

describe('a Dolomite market that is lent out completely', () => {
  const full = world({ [USD]: { supply: 100_000, borrow: 100_000, free: 0, apr: 0.3 } }), mine: Account = { owner: WALLET, number: 0n, coins: { [USD]: 10_000 } };
  const others = (gas: number): Account[] => [{ owner: a(1), number: 1n, coins: { [ETH]: 45, [USD]: -60_000 } }, { owner: a(2), number: 1n, coins: { [GAS]: gas, [USD]: -40_000 } }];
  it('pays a deposit back while all loans are within their limits', async () => {
    const p = (await read(full, [mine, ...others(12_000)])).positions[0]!; expect(p).toMatchObject({ suppliedUsd: 10_000, covered: { part: 1 } }); expect(p.assets[0]!.supplyRate!.apr).toBeCloseTo(0.24, 6);
  });
  it('counts a loan past its limit with what a sale of everything behind it brings', async () => {
    // $50,000 behind $40,000, but its limit is at $57,500. A small sale gets the price, a sale of all of it gets a tenth.
    const sales: number[] = [], sell = async (token: string, n: number) => { if (token === a(0x12)) sales.push(n); return token === a(0x12) ? n * (n > 1_000 ? 0.5 : 5) : n * 2_000; };
    const p = (await read(full, [mine, ...others(10_000)], 'arbitrum', {}, sell)).positions[0]!, part = (60_000 + 5_000 / 1.1) / 100_000; expect(sales).toEqual([200, 10_000]);
    expect(p.covered!.part).toBeCloseTo(part, 6); expect(p.suppliedUsd).toBeCloseTo(10_000 * part, 2); expect(p.assets[0]).toMatchObject({ supplyRate: { apr: 0 } }); expect(p.notes.some(n => n.includes('40% of all USDC loans') && n.includes('GAS'))).toBe(true);
  });
  it('says so when it can’t be worked out', async () => {
    expect((await read(full, [mine, others(10_000)[0]!])).positions[0]).toMatchObject({ suppliedUsd: null, covered: { part: null } }); expect((await read(full, [mine, ...others(10_000)], 'arbitrum', { loansOf: async () => { throw Error('no answer'); } })).positions[0]).toMatchObject({ covered: { part: null } });
  });
  it('is not tested while it can pay the deposit out', async () => { const loansOf = vi.fn(); expect((await read(world(), [mine, ...others(10_000)], 'arbitrum', { loansOf })).positions[0]!.covered).toBeUndefined(); expect(loansOf).not.toHaveBeenCalled(); });
  it('sells a coin that only one borrower can have as the coin that its issuer pays out', async () => {
    const [claim, real] = Object.entries(dolomiteDeployments.ethereum!.standsFor)[0]!, coins = world({ [USD]: { supply: 100_000, borrow: 100_000, free: 0 }, [GAS]: { token: claim as Address } }), asked: string[] = [];
    await read(coins, [mine, ...others(10_000)], 'ethereum', {}, async (token, n) => { asked.push(token); return n; }); expect(asked).toContain(real.toLowerCase()); expect(asked).not.toContain(claim);
  });
});

describe('the list of all accounts', () => {
  const index = (rows: () => { id: string; hasSupplyValue?: boolean; hasBorrowValue?: boolean }[], block = () => 100) => { const asked: string[] = []; return { asked, fetcher: (async (url: string, init: RequestInit) => { const { query } = JSON.parse(String(init.body)) as { query: string }; asked.push(`${url} ${query}`);
    const from = /id_gt: "([^"]*)"/.exec(query)?.[1] ?? '', to = /id_lt: "([^"]*)"/.exec(query)?.[1] ?? ''; return Response.json({ data: query.includes('_meta') ? { _meta: { block: { number: block() } } } : { marginAccounts: rows().filter(r => r.id > from && r.id < to).sort((x, y) => x.id < y.id ? -1 : 1).slice(0, 1000) } }); }) as unknown as typeof fetch }; };
  it('is loaded as a whole, so no question names a wallet', async () => {
    const many = Array.from({ length: 2_300 }, (_, i) => ({ id: `${a(0xf00000 + i % 7)}-${i + 1}` })), { asked, fetcher } = index(() => [...many, { id: `${WALLET}-${LONG}` }]), list = await createDolomiteAccounts(fetcher).list('ethereum');
    expect(list.of(WALLET.toUpperCase().replace('0X', '0x'))).toEqual([LONG]); expect(list.of(a(0xf00000))).toHaveLength(329); expect(list.of(a(5))).toEqual([]); expect(list.fresh).toBe(true); expect(asked.every(q => q.startsWith(`${DOLOMITE_INDEX}dolomite-ethereum/`) && !q.toLowerCase().includes(WALLET))).toBe(true);
  });
  it('then asks only for what changed, and not all the time', async () => {
    const step = config.dolomite.accountListMinutes * 60_000 + 1; let now = 0, block = 100, rows: { id: string; hasSupplyValue?: boolean; hasBorrowValue?: boolean }[] = [{ id: `${WALLET}-1` }]; const { asked, fetcher } = index(() => rows, () => block), accounts = createDolomiteAccounts(fetcher, () => now);
    await accounts.list('arbitrum'); const first = asked.length; await accounts.list('arbitrum'); expect(asked).toHaveLength(first);
    now += step; block = 200; rows = [{ id: `${WALLET}-1`, hasSupplyValue: false, hasBorrowValue: false }, { id: `${WALLET}-2`, hasSupplyValue: false, hasBorrowValue: true }]; expect((await accounts.list('arbitrum')).of(WALLET)).toEqual([2n]); expect(asked.at(-1)).toContain('_change_block: {number_gte: 100}'); expect(asked).toHaveLength(first + 2);
  });
  it('keeps the last list while the index is silent, and says when it got old', async () => {
    let now = 0, silent = false; const { asked, fetcher } = index(() => [{ id: `${WALLET}-1` }]), accounts = createDolomiteAccounts((async (...x: Parameters<typeof fetch>) => { if (silent) { asked.push('silent'); throw Error('no answer'); } return fetcher(...x); }) as typeof fetch, () => now); await accounts.list('ethereum');
    silent = true; now += config.dolomite.accountListMinutes * 60_000 + 1; expect(await accounts.list('ethereum').then(l => [l.of(WALLET), l.fresh])).toEqual([[1n], true]); now += config.dolomite.accountListOldAfterMinutes * 60_000 + 1; expect((await accounts.list('ethereum')).fresh).toBe(false);
    const never = createDolomiteAccounts((async () => { asked.push('silent'); throw Error('no answer'); }) as unknown as typeof fetch, () => now); await expect(never.list('ethereum')).rejects.toThrow('gave no list'); const tries = asked.length; await expect(never.list('ethereum')).rejects.toThrow('gave no list'); expect(asked).toHaveLength(tries);
  });
  it('is refused when it holds something else', async () => { await expect(createDolomiteAccounts(index(() => [{ id: '0x1-zero' }]).fetcher).list('ethereum')).rejects.toThrow(); });
});

it('follows Dolomite’s two lines, which end when all deposits are lent out', async () => {
  const model = async (use: number, apr: number) => { const { client } = lender(world({ [USD]: { supply: 1_000, borrow: 1_000 * use, apr } }), []), rates = { ...client, readContract: async (q: { functionName: string }) => q.functionName === 'getMarketInterestSetter' ? a(9) : q.functionName === 'getSettingsByToken' ? { lowerOptimalPercent: wad(0.06), upperOptimalPercent: wad(0.24), optimalUtilization: wad(0.9) } : client.readContract(q as never) } as unknown as ChainClient;
    const m = (await dolomiteToday(rates, 'arbitrum', (await createDolomiteMarkets()(rates, 'arbitrum', 1n)).slice(USD, USD + 1), 1n))[0]!; return dolomiteLoanRate(rates, 'arbitrum', a(8), m, 1n); };
  const m = (await model(0.45, 0.03))!; expect(rateAfter(0.03, m, 450)).toBeCloseTo(0.06, 6); expect(rateAfter(0.03, m, 500)).toBeCloseTo(0.18, 6); expect(rateAfter(0.03, m, 700)).toBeCloseTo(0.3, 6); expect((await model(1.006, 0.3))!.today).toBeCloseTo(0.3, 6); expect(await model(0.45, 0.1)).toBeNull();
});
it('has 30-day averages from the two counters of a market', async () => {
  const at = (rate: number, days: number) => wad(Math.exp(rate * days / 365)), client = { readContract: async ({ blockNumber }: { blockNumber: bigint }) => blockNumber === 1n ? { borrow: wad(1), supply: wad(1), lastUpdate: 0 } : { borrow: at(0.2, 30), supply: at(0.1, 30), lastUpdate: 0 } } as unknown as ChainClient;
  const rates = createMonthRates(async () => ({ client, chainName: 'Arbitrum', start: { number: 1n, timestamp: BigInt(NOW - 30 * DAY) }, end: { number: 2n, timestamp: BigInt(NOW) } }) as never), market = { margin: a(8), id: 1n }; expect(await rates('arbitrum', { kind: 'dolomite', ...market })).toBeCloseTo(0.2, 6); expect(await rates('arbitrum', { kind: 'dolomite-lent', ...market })).toBeCloseTo(0.1, 6);
});
it('matches Merkl’s net lending programmes with what was lent and borrowed in each account', async () => {
  const campaign = { type: 'DOLOMITE_NET_LENDING', computeChainId: 42161, params: { lendingToken: a(0x11), borrowTokens: [a(0x10)] } }, places = campaignPlaces(campaign); expect(places).toEqual([`dolomite:42161:${a(0x11)}|supply`]);
  const result = await read(world(), [{ owner: WALLET, number: 0n, coins: { [USD]: 500 } }, { owner: WALLET, number: LONG, coins: { [USD]: 3_000, [ETH]: -0.5 } }]), held = walletHoldings({ address: WALLET, chain: 'Arbitrum', protocols: [{ ...result, chain: 'Arbitrum' }], blockNumber: '1', updatedAt: '' } as unknown as Portfolio);
  expect(held.filter(h => h.places.includes(places[0]!)).reduce((s, h) => s + h.usd!, 0)).toBeCloseTo(3_500, 6); expect(held.some(h => h.places.includes(`dolomite:42161:${a(0x10)}|borrow`))).toBe(true);
  expect(positionLinks('dolomite', 'Arbitrum', result.positions[1]!)).toEqual([{ label: 'Dolomite’s contract', address: dolomiteDeployments.arbitrum!.margin, url: 'https://app.dolomite.io/borrow' }]);
});
it('names Dolomite’s contracts in History', () => {
  expect(new Set(dolomiteContracts.map(x => x.join())).size).toBe(dolomiteContracts.length); expect(dolomiteContracts.every(([, x]) => /^0x[\da-f]{40}$/.test(x))).toBe(true);
  for (const network of ['ethereum', 'arbitrum'] as const) expect(protocolDeployment(network, dolomiteDeployments[network]!.margin)).toMatchObject({ protocol: 'Dolomite', kind: 'Lending', status: 'overview' });
});
