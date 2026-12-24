import parameters from '../config/config.json' with { type: 'json' };
import { formatUnits, parseAbi, parseUnits, zeroAddress, type Address, type Hex } from 'viem';
import { lendingLimits as limits } from '../src/app-config.js';
import type { ExitReading } from '../src/exits.js';
import { clearDangers, saleCaution, saleDanger, sizeDangers, type BackingCoin, type LeftOutMarket, type LendingFacts, type SaleTest } from '../src/lending-quality.js';
import type { MarketAlternative } from '../src/market-comparison.js';
import type { NetworkId } from '../src/types.js';
import { exitService, type ExitQuery } from './exits.js';
import type { ChainClient } from './rpc.js';
import { walletPrices } from './wallet-prices.js';
/** Reads what stands behind money lent to one market, and leaves out places where it could be lost (src/lending-quality.ts, Manifest rules 48 to 53). */
const abi = parseAbi(['function price() view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function balanceOf(address) view returns (uint256)',
  'function asset() view returns (address)', 'function convertToAssets(uint256) view returns (uint256)']);

export interface IsolatedMarket { params: { loanToken: Address; collateralToken: Address; oracle: Address; lltv: bigint }; state: { totalSupplyAssets: bigint; totalBorrowAssets: bigint } }
/** Morpho and the lenders that run its code keep the collateral of all markets in one contract, so what it holds is the most that can stand behind one of them. */
export async function marketFacts(client: ChainClient, core: Address, block: bigint, { params, state }: IsolatedMarket, readPrice?: () => Promise<bigint>, listed = false): Promise<LendingFacts> {
  const read = <T,>(address: Address, functionName: string, args: unknown[] = []) => client.readContract({ address, abi, functionName, args, blockNumber: block } as never) as Promise<T>;
  const token = params.collateralToken, coins = Number(await read<number>(params.loanToken, 'decimals')), amount = (raw: bigint) => Number(formatUnits(raw, coins));
  const lent = amount(state.totalSupplyAssets), loans = amount(state.totalBorrowAssets), facts = { lent, free: Math.max(0, lent - loans), uncovered: 0, broken: 0, backing: [] as BackingCoin[] };
  if (token.toLowerCase() === zeroAddress || !loans) return facts;
  const [places, symbol, held, raw] = await Promise.all([read<number>(token, 'decimals'), read<string>(token, 'symbol').catch(() => `${token.slice(0, 8)}…`), read<bigint>(token, 'balanceOf', [core]), (readPrice ? readPrice() : read<bigint>(params.oracle, 'price')).catch(() => 0n)]);
  const price = raw > 0n ? Number(formatUnits(raw, 36 + coins - Number(places))) : null;
  return { ...facts, uncovered: price === null ? 0 : Math.max(0, 1 - Number(formatUnits(held, Number(places))) * price / loans), backing: [{ token: token.toLowerCase(), symbol: symbol.slice(0, 48), price, limit: Number(params.lltv) / 1e18, loans, ...(listed ? { listed } : {}) }] };
}
export interface VaultPart { id: Hex; amount: bigint }
/** The parts of a vault's money, one for each market, also where the vault lends to it in two ways. */
export function partsOf({ total, parts }: { total: bigint; parts: VaultPart[] }): { id: Hex; part: number }[] {
  const sums = new Map<Hex, bigint>();
  for (const { id, amount } of parts) sums.set(id, (sums.get(id) ?? 0n) + amount);
  return [...sums].map(([id, amount]) => ({ id, part: total > 0n ? Number(amount) / Number(total) : 0 }));
}
/** A vault is as good as the markets it lends to. */
export async function vaultFacts(total: bigint, parts: VaultPart[], decimals: number, market: (id: Hex) => Promise<{ apr: number; facts: LendingFacts }>): Promise<LendingFacts> {
  const amount = (raw: bigint) => Number(formatUnits(raw, decimals)), lent = amount(total), idle = Math.max(0, lent - parts.reduce((n, p) => n + amount(p.amount), 0));
  const facts: LendingFacts = { lent, free: idle, uncovered: 0, broken: 0, backing: [] };
  for (const { part, found } of await Promise.all(parts.map(async part => ({ part, found: await market(part.id) })))) {
    const inside = amount(part.amount), share = lent > 0 ? inside / lent : 0;
    // A full market is not broken by that alone. What can't be taken out of it is missing in `free`.
    const broken = clearDangers({ supplyApr: found.apr, borrowApr: null, lending: { ...found.facts, free: found.facts.lent } }).length > 0;
    facts.free += Math.min(inside, found.facts.free);
    if (broken) facts.broken += share;
    if (share * 100 > limits.vaultMarketPercent) facts.backing.push(...found.facts.backing);
  }
  return facts;
}

type RunExits = (queries: ExitQuery[]) => Promise<ExitReading[]>;
const twoFigures = (n: number) => Number(n.toPrecision(2));
const paid = (r: ExitReading | undefined) => Math.max(r?.sale.usd ?? 0, r?.elsewhere?.usd ?? 0);
/** Would a forced sale of the collateral pay the loans back? A redemption counts only when what it pays in can be sold too. */
export function saleTester(runExits: RunExits, now: () => number = Date.now) {
  const saved = new Map<string, { until: number; test: Promise<SaleTest> }>();
  async function test(client: ChainClient, network: NetworkId, core: Address, coin: BackingCoin, loan: Address, coins: number, usd: number): Promise<SaleTest> {
    const { token, symbol, limit } = coin, worth = coins * usd, ask = async (token: string, amount: number) => (await runExits([{ network, token: token.toLowerCase(), amount, inVault: false, holders: [core] }]))[0];
    const reading = await ask(token, coins), share = paid(reading) / worth;
    if (reading?.sale.state === 'dollars' || share >= limit) return { state: 'sells', symbol };
    let best = share, unknown = !reading || reading.sale.state === 'unknown';
    const redemption = reading?.redemption;
    if (redemption?.state === 'open' || redemption?.state === 'part' || redemption?.state === 'wait') try {
      const read = <T,>(functionName: string, args: unknown[] = [], address = token as Address) => client.readContract({ address, abi, functionName, args } as never) as Promise<T>;
      const [asset, places] = await Promise.all([read<Address>('asset'), read<number>('decimals')]), decimals = await read<number>('decimals', [], asset);
      const amount = Number(formatUnits(await read<bigint>('convertToAssets', [parseUnits(coins.toFixed(Math.min(places, 18)), places)]), decimals)) * Math.min(1, (redemption.amount ?? 0) / coins);
      const next = asset.toLowerCase() === loan.toLowerCase() ? null : await ask(asset, amount);
      const back = next === null ? amount / (coins * coin.price!) : next?.sale.state === 'dollars' ? amount / worth : paid(next) / worth;
      if (back >= limit) return redemption.state === 'wait' ? { state: 'issuer', symbol, days: redemption.days } : { state: 'sells', symbol };
      best = Math.max(best, back); if (next && next.sale.state === 'unknown') unknown = true;
    } catch { unknown = true; }
    return unknown ? { state: 'unknown', symbol } : best > 0 ? { state: 'thin', symbol, share: best, limit } : { state: 'none', symbol };
  }
  /** `loanUsd`: the price of one coin of the loan. */
  return (client: ChainClient, network: NetworkId, core: Address, coin: BackingCoin, loan: Address, loanUsd: number): Promise<SaleTest> => {
    const usd = coin.price! * loanUsd, coins = twoFigures(Math.min(Math.max(coin.loans * loanUsd, 1_000), limits.testSaleUsd) / usd), key = [network, coin.token, loan.toLowerCase(), coins, coin.limit].join('|');
    for (const [k, s] of saved) if (s.until < now()) saved.delete(k);
    let entry = saved.get(key);
    if (!entry) {
      saved.set(key, entry = { until: Infinity, test: test(client, network, core, coin, loan, coins, usd).catch(() => ({ state: 'unknown' as const, symbol: coin.symbol })) });
      // A service that did not answer is asked again soon.
      const own = entry; void own.test.then(t => { own.until = now() + (t.state === 'unknown' ? 1 : limits.saleCacheMinutes) * 60_000; });
    }
    return entry.test;
  };
}
export type SaleTester = ReturnType<typeof saleTester>;
/** Quotes come from outside services. What is not answered by then counts as not checked, and the answer is kept for the next search. */
const DEADLINE_MS = parameters.lending.testSeconds * 1000, AT_ONCE = parameters.lending.testsAtOnce;
const inTime = <T,>(run: Promise<T>, late: T, ms: number) => { let timer: ReturnType<typeof setTimeout>; return Promise.race([run, new Promise<T>(done => { timer = setTimeout(done, Math.max(0, ms), late); })]).finally(() => clearTimeout(timer)); };

export function createLendingCheck(options: { sales?: SaleTester; prices?: typeof walletPrices; deadlineMs?: number } = {}) {
  const { sales = saleTester(exitService()), prices: readPrices = walletPrices, deadlineMs = DEADLINE_MS } = options;
  /** `core` is the contract that holds the collateral. Everything that goes in comes out in one of the two lists, except lower rates once `mostSuggestions` have passed. */
  return async (client: ChainClient, network: NetworkId, block: bigint, core: Address, rows: MarketAlternative[]): Promise<{ kept: MarketAlternative[]; leftOut: LeftOutMarket[] }> => {
    const until = Date.now() + deadlineMs, kept: MarketAlternative[] = [], leftOut: LeftOutMarket[] = [], open = new Map<string, MarketAlternative[]>();
    const refuse = (row: MarketAlternative, reasons: string[]) => { const { targetId, protocol, market, route, label, supplyApr } = row; leftOut.push({ targetId, protocol, network, market, ...(route ? { route } : {}), label, supplyApr, reasons }); };
    const deposits: MarketAlternative[] = [];
    for (const row of rows) { const dangers = clearDangers(row); if (dangers.length) refuse(row, dangers); else if (row.borrowApr === null && row.liquidity) deposits.push(row); else kept.push(row); }
    const coins = [...new Map(deposits.map(row => [row.liquidity!.token.toLowerCase(), row.liquidity!])).values()].filter(l => l.decimals !== undefined);
    const askPrices = () => readPrices(client, network, block, coins.map(l => ({ address: l.token as Address, decimals: l.decimals! }))).catch(() => new Map<string, number>());
    let prices = coins.length ? await askPrices() : new Map<string, number>();
    // Without a price nothing on this network can be suggested, so a refused reading is asked once more.
    if (prices.size < coins.length) prices = new Map([...prices, ...await askPrices()]);
    const priceOf = (row: MarketAlternative) => prices.get(row.liquidity!.token.toLowerCase()) ?? null;
    for (const row of deposits) {
      const dangers = sizeDangers(row, priceOf(row));
      if (dangers.length) refuse(row, dangers); else if (row.lending?.backing.length) open.set(row.targetId, [...(open.get(row.targetId) ?? []), row]); else kept.push(row);
    }
    await Promise.all([...open.values()].map(async list => {
      let passed = 0; const pays = (row: MarketAlternative) => row.afterDeposit?.apr ?? row.supplyApr, next = list.sort((a, b) => pays(b) - pays(a)).values();
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (const row of next) {
          if (passed >= limits.mostSuggestions) return;
          const tests = await Promise.all(row.lending!.backing.map(coin => Date.now() >= until ? { state: 'unknown' as const, symbol: coin.symbol } : inTime(sales(client, network, core, coin, row.liquidity!.token as Address, priceOf(row)!), { state: 'unknown' as const, symbol: coin.symbol }, until - Date.now())));
          // A coin that only its issuer buys back is no reason to leave a place out where the lender itself lists the market.
          const dangers = [...new Set(tests.map((t, i) => row.lending!.backing[i]!.listed ? null : saleDanger(t)).filter(d => d !== null))], cautions = [...new Set(tests.map(saleCaution).filter(c => c !== null))];
          if (dangers.length) refuse(row, dangers); else { kept.push(cautions.length ? { ...row, cautions } : row); passed++; }
        }
      }));
    }));
    // The page needs only the names of the coins behind the loans.
    return { kept: kept.map(({ lending, ...row }) => lending?.backing.length ? { ...row, backedBy: [...new Set(lending.backing.map(b => b.symbol))] } : row), leftOut };
  };
}
