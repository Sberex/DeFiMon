import config from '../../config/config.json' with { type: 'json' };
import { parseAbi, zeroAddress, type Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { PoolPosition, PoolResult } from '../../src/pools.js';
import { usdOf, type ShareMoney, type SoldOption, type TradingShare } from '../../src/shares.js';
import { networks } from '../networks.js';
import { protocolDescriptions } from '../protocol-descriptions.js';
import type { ChainClient } from '../rpc.js';
import type { walletPrices } from '../wallet-prices.js';
import { readAll, reader, split, whole } from '../liquidity/reads.js';
import { poolPrices, valuePosition, type Prices } from '../liquidity/value.js';
import { past, type Moment } from '../liquidity/past.js';
import { pastPrices } from './past-prices.js';
/**
 * Shares of Rysk's option vaults: Accumulator, and Rysk Premium (docs/derivatives/derivatives-specification.md, "Rysk Accumulator"). A vault
 * locks its coins behind options that it has sold. A share is worth its part of the coins as they would be if the options ended
 * now: the owner's rule for every sold option (Manifest rule 27). Everything is read from the contracts, so Rysk does not learn
 * which wallet is looked at.
 */
export const vaultAbi = parseAbi([
  'function balanceOf(address) view returns (uint256)', 'function epoch() view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function totalSupply() view returns (uint256)', 'function protocol() view returns (address)',
  'function withdrawalReceipts(address) view returns (uint128 epoch, uint256 shares)', 'function collateralAllocated() view returns (uint256)', 'function pendingDeposits() view returns (uint256)', 'function epochPriceSetTimestamp(uint256) view returns (uint256)',
  'function primaryAsset() view returns (address)', 'function secondaryAsset() view returns (address)', 'function getAvailableBalance() view returns (uint256)', 'function getAvailableSecondary() view returns (uint256)', 'function secondaryCollateralAllocated() view returns (uint256)',
  'function epochWithdrawalPricePrimary(uint256) view returns (uint256)', 'function epochWithdrawalPriceSecondary(uint256) view returns (uint256)',
  'function collateralAsset() view returns (address)', 'function getBalance(address) view returns (uint256)', 'function epochWithdrawalPrice(uint256) view returns (uint256)',
  'function accounting() view returns (address)', 'function optionRegistry() view returns (address)', 'function gammaController() view returns (address)', 'function addressbook() view returns (address)', 'function getOracle() view returns (address)', 'function getRedeemableShares(address) view returns (uint256)',
  'function getAccountVaultCounter(address) view returns (uint256)', 'function getVaultWithDetails(address,uint256) view returns ((address[] shorts,address[] longs,address[] collateral,uint256[] quantities,uint256[] longAmounts,uint256[] balances),uint256,uint256)',
  'function getOtokenDetails() view returns (address collateral,address underlying,address strike,uint256 price,uint256 expiry,bool put)', 'function getExpiryPrice(address,uint256) view returns (uint256,bool)',
]);
/** The two kinds of vault use the same names for different answers: one coin, or two coins of which the second is mostly dollars. */
export const twoAbi = parseAbi(['function depositReceipts(address) view returns (uint128 epoch, uint256 primary, uint256 secondary)', 'function canCompleteWithdraw(address) view returns (uint256 primary, uint256 secondary)']);
export const oneAbi = parseAbi(['function depositReceipts(address) view returns (uint128 epoch, uint256 amount)', 'function canCompleteWithdraw(address) view returns (uint256)']);
const ask = reader(vaultAbi), askTwo = reader(twoAbi), askOne = reader(oneAbi), KEEP_MS = 3600_000, PERIODS = [30, 14, 7, 1] as const, limits = config.rysk;
export const RYSK = 'rysk', NAME = 'Rysk vaults';
const COVERAGE = 'Rysk Accumulator and Rysk Premium: shares in the wallet, shares that were not collected yet, shares on their way out, deposits that wait for the next round, and money ready to collect. Read from the contracts at one block.';
interface Vault { name: string; address: Address; two: boolean }
export const vaultsOn = (network: NetworkId): Vault[] => !limits.vaults ? [] : (protocolDescriptions.find(d => d.protocol === RYSK)?.pools ?? []).flatMap(p => Object.entries(p.contracts ?? {}).flatMap(([name, by]) => by[network] ? [{ name, address: by[network] as Address, two: p.id === 'two-coins' }] : []));
interface Coin { address: Address; symbol: string; decimals: number }
/** What never changes from one check to the next. */
interface Wiring { accounting: Address; registry: Address; controller: Address; oracle: Address; decimals: number; /** In the order of the vault: the first coin, then the second. */ coins: Coin[] }
interface Locked { collateral: Address; underlying: Coin; strikeAsset: Coin; quantity: number; locked: number; strike: number; expiry: number; put: boolean; /** The price of the last day, once it is known. */ fixed: number | null }
/** A vault at one block, in whole coins. */
export interface VaultState { supply: number; free: { coin: Coin; amount: number; allocated: number }[]; options: Locked[] }

const wired = new Map<string, { until: number; wiring: Promise<Wiring> }>();
async function readWiring(client: ChainClient, block: bigint, v: Vault): Promise<Wiring> {
  const need = <T,>(x: unknown): T => { if (x === null || x === undefined || x === zeroAddress) throw new Error(`${v.name} did not answer`); return x as T; };
  const [protocol, decimals, ...assets] = await readAll(client, [ask(v.address, 'protocol'), ask(v.address, 'decimals'), ...(v.two ? [ask(v.address, 'primaryAsset'), ask(v.address, 'secondaryAsset')] : [ask(v.address, 'collateralAsset')])], block);
  const coins = assets.map(a => need<Address>(a)), [accounting, registry, ...info] = await readAll(client, [ask(need<Address>(protocol), 'accounting'), ask(need<Address>(protocol), 'optionRegistry'), ...coins.flatMap(a => [ask(a, 'symbol'), ask(a, 'decimals')])], block);
  const [controller] = await readAll(client, [ask(need<Address>(registry), 'gammaController')], block), [book] = await readAll(client, [ask(need<Address>(controller), 'addressbook')], block), [oracle] = await readAll(client, [ask(need<Address>(book), 'getOracle')], block);
  return { accounting: need(accounting), registry: need(registry), controller: need(controller), oracle: need(oracle), decimals: need(decimals), coins: coins.map((address, i) => ({ address: address.toLowerCase() as Address, symbol: need<string>(info[i * 2]).slice(0, 24), decimals: need<number>(info[i * 2 + 1]) })) };
}
export function wiringOf(client: ChainClient, network: NetworkId, block: bigint, v: Vault): Promise<Wiring> {
  const key = `${network}:${v.address}`, found = wired.get(key); if (found && found.until > Date.now()) return found.wiring;
  const entry = { until: Date.now() + KEEP_MS, wiring: readWiring(client, block, v) }; wired.set(key, entry); entry.wiring.catch(() => { if (wired.get(key) === entry) wired.delete(key); });
  return entry.wiring;
}
/** The coins of every vault and the options they are locked behind. Null for a vault that did not answer fully. */
export async function readStates(client: ChainClient, block: bigint, time: number, list: { v: Vault; w: Wiring }[]): Promise<(VaultState | null)[]> {
  const sizes = list.map(({ v }) => v.two ? 6 : 5), first = split(await readAll(client, list.flatMap(({ v, w }) => [ask(v.address, 'totalSupply'), ask(w.controller, 'getAccountVaultCounter', [w.registry]), ...(v.two
    ? [ask(v.address, 'getAvailableBalance'), ask(v.address, 'collateralAllocated'), ask(v.address, 'getAvailableSecondary'), ask(v.address, 'secondaryCollateralAllocated')]
    : [ask(v.address, 'getBalance', [w.coins[0].address]), ask(v.address, 'collateralAllocated'), ask(v.address, 'pendingDeposits')])]), block), sizes) as (bigint | null)[][];
  // The registry opens one vault for every option it sells. Older ones are settled and empty.
  const rounds = first.map(([, count]) => Array.from({ length: Math.min(Number(count ?? 0n), limits.vaultRounds) }, (_, i) => count! - BigInt(i)));
  const vaults = split(await readAll(client, list.flatMap(({ w }, i) => rounds[i].map(id => ask(w.controller, 'getVaultWithDetails', [w.registry, id]))), block), rounds.map(r => r.length)) as (readonly [{ shorts: readonly Address[]; collateral: readonly Address[]; quantities: readonly bigint[]; balances: readonly bigint[] }, bigint, bigint] | null)[][];
  const open = vaults.map(rows => rows.map(r => r === null ? null : r[0]).filter(r => r === null || r.shorts.length > 0 && r.quantities[0] > 0n)), known = open.map(rows => rows.filter(r => r !== null));
  const details = split(await readAll(client, known.flat().map(r => ask(r.shorts[0], 'getOtokenDetails')), block), known.map(r => r.length)) as (readonly [Address, Address, Address, bigint, bigint, boolean] | null)[][];
  const strangers = [...new Set(details.flat().flatMap(d => d ? [d[1].toLowerCase(), d[2].toLowerCase()] : []))], names = split(await readAll(client, strangers.flatMap(a => [ask(a, 'symbol'), ask(a, 'decimals')]), block), strangers.map(() => 2)) as [string | null, number | null][];
  const coin = (address: string): Coin | null => { const i = strangers.indexOf(address.toLowerCase()), [symbol, decimals] = names[i] ?? []; return symbol && decimals != null ? { address: address.toLowerCase() as Address, symbol: symbol.slice(0, 24), decimals } : null; };
  const ended = details.flatMap((rows, i) => rows.flatMap((d, j) => d && Number(d[4]) <= time ? [{ i, j, read: ask(list[i].w.oracle, 'getExpiryPrice', [d[1], d[4]]) }] : [])), prices = await readAll(client, ended.map(e => e.read), block) as (readonly [bigint, boolean] | null)[];
  return list.map(({ v, w }, i) => {
    const [supply, count, ...money] = first[i]; if (supply === null || count === null || money.includes(null) || open[i].includes(null)) return null;
    const m = money as bigint[], free = v.two ? w.coins.map((c, k) => ({ coin: c, amount: whole(m[k * 2], c.decimals), allocated: whole(m[k * 2 + 1], c.decimals) })) : [{ coin: w.coins[0], amount: whole(m[0] > m[2] ? m[0] - m[2] : 0n, w.coins[0].decimals), allocated: whole(m[1], w.coins[0].decimals) }];
    const options: Locked[] = [];
    for (const [j, r] of known[i].entries()) {
      const d = details[i][j], underlying = d && coin(d[1]), strikeAsset = d && coin(d[2]), behind = d && free.find(f => f.coin.address === d[0].toLowerCase()); if (!d || !underlying || !strikeAsset || !behind) return null;
      const at = ended.findIndex(e => e.i === i && e.j === j), fixed = at < 0 ? null : prices[at];
      options.push({ collateral: behind.coin.address, underlying, strikeAsset, quantity: whole(r.quantities[0], 8), locked: whole(r.balances[0], behind.coin.decimals), strike: whole(d[3], 8), expiry: Number(d[4]), put: d[5], fixed: fixed?.[1] && fixed[0] > 0n ? whole(fixed[0], 8) : null });
    }
    // The options found must explain what the vault says is locked. If not, one of them is missing and nothing is certain.
    if (free.some(f => Math.abs(f.allocated - options.filter(o => o.collateral === f.coin.address).reduce((s, o) => s + o.locked, 0)) > f.allocated * limits.vaultDifferencePercent / 100 + 1e-6)) return null;
    return { supply: whole(supply, w.decimals), free, options };
  });
}
/**
 * The coins of the whole vault if its options ended now. A put is used when the coin costs less than the agreed price: the locked
 * dollars become the coin. A call is used when it costs more: the locked coins become dollars. Null when a price is missing.
 */
export function outcome(state: VaultState, price: Prices): { coins: Map<string, { coin: Coin; amount: number }>; options: (Locked & { used: boolean })[] } | null {
  const coins = new Map(state.free.map(f => [f.coin.address as string, { coin: f.coin, amount: f.amount }])), add = (coin: Coin, amount: number) => { const row = coins.get(coin.address) ?? { coin, amount: 0 }; row.amount += amount; coins.set(coin.address, row); }, options: (Locked & { used: boolean })[] = [];
  for (const o of state.options) {
    const now = price(o.underlying.address), dollar = price(o.strikeAsset.address); if (now === null || dollar === null) return null;
    const strikeUsd = o.strike * dollar, last = o.fixed ?? now, used = o.put ? last < strikeUsd : last > strikeUsd, collateral = state.free.find(f => f.coin.address === o.collateral)!.coin, handsOver = o.put ? o.strikeAsset : o.underlying;
    if (!used) add(collateral, o.locked);
    else if (collateral.address === handsOver.address) { add(collateral, o.locked - (o.put ? o.quantity * o.strike : o.quantity)); add(o.put ? o.underlying : o.strikeAsset, o.put ? o.quantity : o.quantity * o.strike); }
    // Other coins behind the option, such as staked HYPE: they pay the difference.
    else { const c = price(collateral.address); if (!c) return null; add(collateral, Math.max(0, o.locked - o.quantity * Math.abs(now - strikeUsd) / c)); }
    options.push({ ...o, used });
  }
  return { coins, options };
}
const empty = (network: NetworkId, block: bigint | null): PoolResult => ({ network, chain: networks[network].name, exchange: RYSK, name: NAME, status: 'ok', blockNumber: block === null ? null : String(block), positions: [], coverage: COVERAGE, receiptTokens: [] });
export const unavailableRyskVaults = (network: NetworkId): PoolResult[] => vaultsOn(network).length ? [{ ...empty(network, null), status: 'error', message: 'Rysk’s vaults could not be checked. What the wallet holds there is unknown.' }] : [];
/** What one wallet has at a vault, in whole shares and coins. */
interface Mine { v: Vault; w: Wiring; wallet: number; collect: number; leaving: number; queued: number[]; ready: number[]; paid: { amounts: number[]; round: bigint } | null; round: bigint }
interface Options { prices?: typeof walletPrices; past?: typeof past; pastPrices?: typeof pastPrices }
export async function readRyskVaults(client: ChainClient, wallet: Address, block: bigint, network: NetworkId, options: Options = {}): Promise<PoolResult[]> {
  const vaults = vaultsOn(network); if (!vaults.length) return [];
  const result = empty(network, block), partial = (message: string) => { result.status = 'partial'; result.message ??= message; };
  const rows = split(await readAll(client, vaults.flatMap(v => [ask(v.address, 'balanceOf', [wallet]), (v.two ? askTwo : askOne)(v.address, 'depositReceipts', [wallet]), ask(v.address, 'withdrawalReceipts', [wallet]), ask(v.address, 'epoch')]), block), vaults.map(() => 4)) as [bigint | null, readonly bigint[] | null, readonly bigint[] | null, bigint | null][];
  if (rows.some(r => r.includes(null))) partial('Some of Rysk’s vaults did not answer. What the wallet holds there is unknown and left out of the wallet total.');
  const used = vaults.flatMap((v, i) => { const [balance, deposit, withdrawal, round] = rows[i]; return balance !== null && deposit && withdrawal && round !== null && (balance > 0n || deposit.slice(1).some(x => x > 0n) || withdrawal[1] > 0n) ? [{ v, balance, deposit, withdrawal, round }] : []; });
  if (!used.length) return [result];
  const mine: Mine[] = [], wirings = await Promise.all(used.map(u => wiringOf(client, network, block, u.v)));
  const answers = split(await readAll(client, used.flatMap((u, i) => [ask(wirings[i].accounting, 'getRedeemableShares', [wallet]), (u.v.two ? askTwo : askOne)(wirings[i].accounting, 'canCompleteWithdraw', [wallet])]), block), used.map(() => 2)) as [bigint | null, bigint | readonly bigint[] | null][];
  used.forEach((u, i) => {
    const w = wirings[i], [collect, done] = answers[i], coins = (list: readonly bigint[]) => w.coins.map((c, k) => whole(list[k] ?? 0n, c.decimals)), paidIn = u.deposit.slice(1), waits = u.deposit[0] >= u.round, zero = w.coins.map(() => 0);
    if (collect === null || done === null) { partial('Some of Rysk’s vaults did not answer. What the wallet holds there is unknown and left out of the wallet total.'); return; }
    const ready = typeof done === 'bigint' ? [done] : done, handled = ready.some(x => x > 0n);
    mine.push({ v: u.v, w, round: u.round, wallet: whole(u.balance, w.decimals), collect: whole(collect, w.decimals), leaving: handled ? 0 : whole(u.withdrawal[1], w.decimals), queued: waits ? coins(paidIn) : zero, ready: coins(ready), paid: !waits && collect > 0n ? { amounts: coins(paidIn), round: u.deposit[0] } : null });
    if (u.balance > 0n) result.receiptTokens.push(u.v.address);
  });
  const { timestamp } = await client.getBlock({ blockNumber: block }), time = Number(timestamp), states = await readStates(client, block, time, mine);
  const price = await poolPrices(client, network, block, [...mine.flatMap(m => m.w.coins), ...states.flatMap(s => s?.options.flatMap(o => [o.underlying, o.strikeAsset]) ?? [])], options.prices);
  // The price Rysk set for the last round, and the day of the round in which today's uncollected shares were made.
  const official = split(await readAll(client, mine.flatMap(m => [ask(m.v.address, 'epochPriceSetTimestamp', [m.round - 1n]), ask(m.v.address, 'epochPriceSetTimestamp', [m.paid?.round ?? 0n]), ...(m.v.two ? [ask(m.v.address, 'epochWithdrawalPricePrimary', [m.round - 1n]), ask(m.v.address, 'epochWithdrawalPriceSecondary', [m.round - 1n])] : [ask(m.v.address, 'epochWithdrawalPrice', [m.round - 1n])])]), block), mine.map(m => m.v.two ? 4 : 3)) as (bigint | null)[][];
  const shown: { m: Mine; p: PoolPosition; share: TradingShare }[] = [];
  mine.forEach((m, i) => {
    const state = states[i], end = state && outcome(state, price), shares = m.wallet + m.collect + m.leaving, part = state?.supply ? shares / state.supply : 0, coins = m.w.coins, [setAt, madeAt, ...set] = official[i];
    const money = (coin: Coin, amount: number): ShareMoney => { const p = price(coin.address); return { address: coin.address, symbol: coin.symbol, amount, usd: amount === 0 ? 0 : p === null ? null : amount * p }; }, listed = (amounts: number[]) => coins.map((c, k) => money(c, amounts[k])).filter(x => x.amount > 0);
    const held = end ? [...end.coins.values()].map(x => money(x.coin, x.amount * part)).filter(x => x.amount > 0) : [], queued = listed(m.queued), ready = listed(m.ready), usd = usdOf(held), whichDollar = coins.at(-1)!;
    const sold: SoldOption[] = shares ? (end?.options ?? []).map(o => ({ address: o.underlying.address, symbol: o.underlying.address === networks[network].wrappedNative.toLowerCase() ? networks[network].nativeSymbol : o.underlying.symbol, priceUsd: price(o.underlying.address), put: o.put, quantity: o.quantity * part, strike: o.strike, strikeSymbol: o.strikeAsset.symbol, strikeUsd: o.strike * price(o.strikeAsset.address)!, expiry: o.expiry, used: o.used })) : [];
    const accumulator = /^Accumulator/.test(m.v.name), share: TradingShare = {
      kind: 'options', shares, places: ([['wallet', m.wallet], ['collect', m.collect], ['leaving', m.leaving]] as const).filter(([, n]) => n > 0).map(([where, n]) => ({ where, shares: n })),
      perShareUsd: shares && end && usd !== null ? usd / shares : null, held, queued, ready, options: sold, against: `keeping ${m.v.two ? whichDollar.symbol : coins[0].symbol}`,
      official: setAt && !set.includes(null) ? { usd: usdOf(coins.map((c, k) => money(c, whole(set[k]!, c.decimals)))), at: Number(setAt) } : null,
      ...(m.paid && madeAt ? { paid: { coins: listed(m.paid.amounts), usd: usdOf(listed(m.paid.amounts)), at: Number(madeAt) } } : {}),
      exit: accumulator ? 'Rysk handles withdrawals on Fridays, between two rounds of options, always for all shares you ask for. You get the coin instead of dollars when the options were used. A deposit that waits can’t be taken back by you.' : 'The vault’s manager handles withdrawals between two rounds of options.',
    };
    const tokens = new Map<string, { coin: { address: string; symbol: string }; amount: number }>(); for (const x of [...held, ...queued, ...ready]) { const t = tokens.get(x.address) ?? { coin: x, amount: 0 }; t.amount += x.amount; tokens.set(x.address, t); }
    const decimals = (address: string) => [...coins, ...(state?.options.flatMap(o => [o.underlying, o.strikeAsset]) ?? [])].find(c => c.address === address)?.decimals ?? 18;
    const p: PoolPosition = { id: m.v.address, pool: m.v.address, name: m.v.name, liquidity: String(shares), tokens: [...tokens.values()].map(t => ({ address: t.coin.address, symbol: t.coin.symbol, decimals: decimals(t.coin.address), balance: t.amount, fees: 0, priceUsd: null, valueUsd: null, feesUsd: null })), share, liquidityUsd: null, feesUsd: null, netValueUsd: null, feeTier: null, inRange: null, feesInside: true, url: accumulator ? 'https://app.rysk.finance/accumulator/' : 'https://premium.rysk.finance/', notes: [] };
    valuePosition(p, price);
    if (shares && !end) {
      p.netValueUsd = null; p.profitNote = state ? 'A coin of the vault has no price now.' : 'The vault’s options could not be read.';
      partial(`${state ? 'A coin of a vault has no price now' : 'The options of a vault could not be read'}, so the value of its shares is unknown. It is left out of the wallet total.`);
    }
    if (p.netValueUsd !== null && p.netValueUsd < 0.01) return;
    result.positions.push(p); shown.push({ m, p, share });
  });
  await addResults(network, block, time, shown, price, options);
  if (result.status === 'ok' && result.positions.some(p => p.netValueUsd === null)) partial('Some coins have no price. Unknown values are left out of the wallet total.');
  result.positions.sort((a, b) => (b.netValueUsd ?? -1) - (a.netValueUsd ?? -1) || a.id.localeCompare(b.id));
  return [result];
}
/**
 * What the shares made. Shares that were never collected still have their receipt, so the result counts from the day they were
 * made. For other shares it is one share now against one share 30 days ago (14, 7, then 1 day in a younger vault), at today's prices.
 */
async function addResults(network: NetworkId, block: bigint, time: number, shown: { m: Mine; p: PoolPosition; share: TradingShare }[], price: Prices, options: Options): Promise<void> {
  let left = shown.filter(({ m, p, share }) => {
    if (!share.shares) { p.profitNote = 'The deposit still waits for the next round.'; return false; }
    if (share.perShareUsd === null) return false;
    const { paid } = share; if (!paid || paid.usd === null || m.wallet + m.leaving > 0) return true;
    const now = share.perShareUsd * share.shares; p.profit = { days: Math.max(1 / 24, (time - paid.at) / 86_400), startBlock: '', endBlock: String(block), averageUsd: (now + paid.usd) / 2, resultUsd: now - paid.usd, feesUsd: null, impermanentLossUsd: null }; return false;
  });
  for (const days of PERIODS) {
    if (!left.length) return;
    let moment: Moment | null = null, states: (VaultState | null)[] = [], then: Prices = () => null;
    try { moment = await (options.past ?? past)(network, block, days); if (!moment) continue; states = await readStates(moment.client, moment.number, moment.timestamp, left.map(x => x.m)); then = await (options.pastPrices ?? pastPrices)(network, states.flatMap(s => s?.options.flatMap(o => [o.underlying.address, o.strikeAsset.address]) ?? []), moment.timestamp); } catch { continue; }
    const start = moment; left = left.filter(({ p, share }, i) => {
      const state = states[i], end = state?.supply ? outcome(state, then) : null; if (!end) return true;
      const worth = [...end.coins.values()].reduce((s, x) => s + (x.amount ? x.amount * (price(x.coin.address) ?? NaN) : 0), 0) / state!.supply * share.shares, now = share.perShareUsd! * share.shares; if (!(worth > 0)) return true;
      p.profit = { days: (time - start.timestamp) / 86_400, startBlock: String(start.number), endBlock: String(block), averageUsd: (now + worth) / 2, resultUsd: now - worth, feesUsd: null, impermanentLossUsd: null }; return false;
    });
  }
  for (const { p } of left) p.profitNote = 'This vault is too new for a reading, or the network gave no earlier block.';
}
