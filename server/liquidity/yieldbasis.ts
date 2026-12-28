import parameters from '../../config/config.json' with { type: 'json' };
import { parseAbi, zeroAddress, type Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { peggedTo } from '../../src/losses.js';
import type { PooledLoan, PoolPosition, PoolResult, PoolReward, PoolToken } from '../../src/pools.js';
import { networks } from '../networks.js';
import { poolContract } from '../protocol-descriptions.js';
import type { ChainClient } from '../rpc.js';
import { sub256 } from '../uniswap/math.js';
import type { walletPrices } from '../wallet-prices.js';
import { past, type Moment } from './past.js';
import { readAll, reader, same, split, whole } from './reads.js';
import { poolPrices, valuePosition, type Prices } from './value.js';
import { fallsOf } from './yieldbasis-curve.js';
/**
 * Yieldbasis (docs/amms/yieldbasis-specification.md, Manifest rules 54 to 57). A market takes one coin, borrows crvUSD for all its
 * owners together and keeps both in a Curve pool. A share is worth the coins it takes out less its part of the loan, and its
 * result is counted in the coin that was put in.
 */
const abi = parseAbi([
  'function market_count() view returns(uint256)', 'function markets(uint256) view returns(address asset,address pool,address amm,address lt,address oracle,address vp,address gauge)',
  'function symbol() view returns(string)', 'function decimals() view returns(uint8)', 'function balanceOf(address) view returns(uint256)', 'function totalSupply() view returns(uint256)', 'function STABLECOIN() view returns(address)',
  'function preview_emergency_withdraw(uint256) view returns(uint256,int256)', 'function preview_withdraw(uint256) view returns(uint256)', 'function pricePerShare() view returns(uint256)', 'function is_killed() view returns(bool)',
  'function previewRedeem(uint256) view returns(uint256)', 'function convertToAssets(uint256) view returns(uint256)', 'function preview_claim(address,address) view returns(uint256)', 'function reward_count() view returns(uint256)', 'function reward_tokens(uint256) view returns(address)',
  'function integral_inv_supply() view returns(uint256 v,uint256 t)', 'function integral_inv_supply_4_token(address) view returns(uint256)', 'function reward_rate_integral(address) view returns(uint256 v,uint256 t)', 'function preview_emissions(address,uint256) view returns(uint256)',
  'function price_scale() view returns(uint256)', 'function get_virtual_price() view returns(uint256)', 'function lp_xcp_profit() view returns(uint256)', 'function A() view returns(uint256)', 'function gamma() view returns(uint256)', 'function D() view returns(uint256)', 'function balances(uint256) view returns(uint256)', 'function latestAnswer() view returns(int256)',
  'function user_to_vault(address) view returns(address)', 'function crvusd_vault() view returns(address)', 'function required_crvusd() view returns(uint256)', 'function locked(address) view returns(int256,uint256)', 'function last_claimed_for(address) view returns(uint256)',
  'function recipient_to_cliff(address) view returns(address)', 'function lockedOf(address) view returns(uint256)', 'function recipient() view returns(address)', 'function unlock_time() view returns(uint256)',
]);
const feeAbi = parseAbi(['function preview_claim(address,uint256,bool) returns(address[],uint256[])']);
const ask = reader(abi), askFees = reader(feeAbi), E18 = 10n ** 18n, HALF = 1n << 255n, PERIODS = [30, 7, 1] as const, KEEP_MS = 3600_000;
export const YIELDBASIS = 'yieldbasis', NAME = 'Yieldbasis';
export const contract = (part: string) => poolContract(YIELDBASIS, 'market', part, 'ethereum') as Address;
export const escrows = ['vestingInvestors', 'vestingTeam', 'vestingDevelopment', 'vestingEcosystem', 'vestingPairRewards', 'vestingEarlyOwners'].map(contract);
const feeds = { BTC: contract('btcPrice'), ETH: contract('ethPrice'), stable: contract('crvusdPrice') };
const COVERAGE = 'Every Yieldbasis market, whatever its size: shares in the wallet, staked shares, the wallet’s Hybrid Vault, locked YB and vesting plans. Balances are read at one block.';
/** A withdrawal of about this size shows what a pool pays to anybody. */
const SMALL_USD = parameters.liquidityPools.smallWithdrawalUsd;
export interface Market { index: number; asset: Address; symbol: string; decimals: number; pool: Address; /** Owes the loan of the whole market. */ amm: Address; share: Address; gauge: Address | null; stable: Address; /** Which price feed the coin follows, for comparing two days. */ peg: 'BTC' | 'ETH' | null; /** A newer market of the same coin exists. */ closed: boolean }
/** Every market the factory knows. New ones appear by themselves. */
export async function readMarkets(client: ChainClient, block: bigint): Promise<Market[]> {
  const factory = contract('factory'), [count] = await readAll(client, [ask(factory, 'market_count')], block); if (typeof count !== 'bigint' || count > 500n) throw new Error('The Yieldbasis factory did not answer');
  const rows = await readAll(client, Array.from({ length: Number(count) }, (_, i) => ask(factory, 'markets', [BigInt(i)])), block) as (readonly Address[] | null)[]; if (rows.includes(null)) throw new Error('A Yieldbasis market did not answer');
  const names = split(await readAll(client, rows.flatMap(m => [ask(m![0], 'symbol'), ask(m![0], 'decimals'), ask(m![3], 'STABLECOIN')]), block), rows.map(() => 3)) as [string | null, number | null, Address | null][];
  return rows.map((m, index) => {
    const [symbol, decimals, stable] = names[index]; if (symbol === null || decimals === null || !stable) throw new Error('A Yieldbasis market did not answer');
    const asset = m![0].toLowerCase() as Address, peg = peggedTo('Ethereum', asset);
    return { index, asset, symbol, decimals, pool: m![1], amm: m![2], share: m![3].toLowerCase() as Address, gauge: m![6] === zeroAddress ? null : m![6].toLowerCase() as Address, stable: stable.toLowerCase() as Address, peg: peg === 'BTC' || peg === 'ETH' ? peg : null, closed: rows.slice(index + 1).some(x => same(x![0], asset)) };
  });
}
let kept: { until: number; markets: Promise<Market[]> } | null = null;
export function knownMarkets(client: ChainClient, block: bigint) {
  if (!kept || kept.until < Date.now()) { const entry = kept = { until: Date.now() + KEEP_MS, markets: readMarkets(client, block) }; entry.markets.catch(() => { if (kept === entry) kept = null; }); }
  return kept.markets;
}
/** Shares of one market in one place. */
export interface Held { market: Market; staked: boolean; units: bigint; /** The wallet's Hybrid Vault, when that holds them. */ through?: Address; /** YB and other coins that the gauge owes already. */ waiting: PoolReward[] }
/** What shares take out at one block. `stable` is what is left of the crvUSD after the loan. */
interface Worth { shares: bigint; coin: number; stable: number; book: number; /** YB that one gauge share has earned since the start, × 10³⁶. */ earned: bigint | null }
interface Reading { worth: (Worth | null)[]; price: { BTC: number | null; ETH: number | null; stable: number | null } }
/**
 * What a gauge has paid for one of its shares up to this second: the stored counters, moved on as its `_checkpoint` does. The
 * gauge itself only answers for owners it knows, and forgets what they have claimed.
 */
export function earnedPerShare(inverse: readonly bigint[], forToken: bigint, rate: readonly bigint[], supply: bigint, emissions: bigint, time: bigint): bigint | null {
  if (!supply) return null;
  const [v, t] = inverse, [paid, since] = rate, now = v + (time > t ? 10n ** 36n * (time - t) / supply : 0n);
  return time > since ? paid + (now - forToken) * emissions / (time - since) : paid;
}
/** The same shares at any block, in two requests. The size is always today's (Manifest rule 45). */
export async function readWorth(client: ChainClient, block: bigint, time: number, held: Held[]): Promise<Reading> {
  const yb = contract('yb'), first = held.map(h => h.staked && h.units ? [ask(h.market.gauge!, 'previewRedeem', [h.units]), ask(h.market.gauge!, 'integral_inv_supply'), ask(h.market.gauge!, 'integral_inv_supply_4_token', [yb]), ask(h.market.gauge!, 'reward_rate_integral', [yb]), ask(h.market.gauge!, 'totalSupply'), ask(contract('gaugeController'), 'preview_emissions', [h.market.gauge!, BigInt(time)])] : []);
  const answers = await readAll(client, [...Object.values(feeds).map(f => ask(f, 'latestAnswer')), ...first.flat()], block), usd = answers.slice(0, 3).map(v => typeof v === 'bigint' && v > 0n ? Number(v) / 1e8 : null), rows = split(answers.slice(3), first.map(r => r.length));
  const shares = held.map((h, i) => h.staked && h.units ? rows[i][0] as bigint | null : h.units), found = split(await readAll(client, held.flatMap((h, i) => shares[i] ? [ask(h.market.share, 'preview_emergency_withdraw', [shares[i]]), ask(h.market.share, 'pricePerShare')] : []), block), shares.map(s => s ? 2 : 0));
  return {
    price: { BTC: usd[0], ETH: usd[1], stable: usd[2] },
    worth: held.map((h, i) => {
      const s = shares[i], [out, perShare] = found[i] as [readonly bigint[] | null, bigint | null]; if (s === null) return null; if (!s) return { shares: 0n, coin: 0, stable: 0, book: 0, earned: null };
      if (!out || perShare == null) return null;
      const [, inverse, forToken, rate, supply, emissions] = rows[i] as [unknown, bigint[] | null, bigint | null, bigint[] | null, bigint | null, bigint | null];
      return { shares: s, coin: whole(out[0], h.market.decimals), stable: whole(out[1], 18), book: whole(s, 18) * whole(perShare, 18), earned: h.staked && inverse && forToken !== null && rate && supply !== null && emissions !== null ? earnedPerShare(inverse, forToken, rate, supply, emissions, BigInt(time)) : null };
    }),
  };
}
/** What the share is worth in the coin that was put in. Both days use the same price feeds, so only the pool makes a difference. */
export const inCoin = (w: Worth, r: Reading, m: Market) => { const p = m.peg && r.price[m.peg]; return w.stable === 0 ? w.coin : p && r.price.stable ? w.coin + w.stable * r.price.stable / p : null; };
/** The last days against keeping the coin: growth of the book value, change of the gap between it and net value, and YB beside them. */
export function loanResult(h: Pick<Held, 'market' | 'staked' | 'units'>, then: { worth: Worth; reading: Reading }, now: { worth: Worth; reading: Reading }, days: number, coinUsd: number, ybUsd: number | null) {
  const a = inCoin(then.worth, then.reading, h.market), b = inCoin(now.worth, now.reading, h.market); if (a === null || b === null || !(a + b > 0) || !(days > 0)) return null;
  const resultUsd = (b - a) * coinUsd, feesUsd = (now.worth.book - then.worth.book) * coinUsd, step = then.worth.earned === null || now.worth.earned === null ? HALF : sub256(now.worth.earned, then.worth.earned), yb = step >= HALF ? null : Number(h.units) * Number(step) / 1e54;
  return { days, averageUsd: (a + b) / 2 * coinUsd, resultUsd, feesUsd, impermanentLossUsd: resultUsd - feesUsd, ...(h.staked ? { rewardsUsd: yb === null || yb > 0 && ybUsd === null ? null : yb * (ybUsd ?? 0) } : {}) };
}
const token = (address: string, symbol: string, decimals: number, balance: number): PoolToken => ({ address, symbol, decimals, balance, fees: 0, priceUsd: null, valueUsd: null, feesUsd: null });
const reward = (address: string, symbol: string, amount: number | null): PoolReward => ({ address, symbol, amount, priceUsd: null, valueUsd: null });
const position = (p: Pick<PoolPosition, 'id' | 'pool' | 'name' | 'liquidity' | 'tokens' | 'notes'> & Partial<PoolPosition>): PoolPosition => ({ liquidityUsd: null, feesUsd: null, netValueUsd: null, feeTier: null, inRange: null, feesInside: true, url: 'https://yieldbasis.com/', ...p });
const amountText = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : 4 }), dayText = (time: bigint) => new Date(Number(time) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const empty = (block: bigint | null): PoolResult => ({ network: 'ethereum', chain: networks.ethereum.name, exchange: YIELDBASIS, name: NAME, status: 'ok', blockNumber: block === null ? null : String(block), positions: [], coverage: COVERAGE, receiptTokens: [] });
export const readsYieldbasis = (network: NetworkId) => !!poolContract(YIELDBASIS, 'market', 'factory', network);
export const unavailableYieldbasis = (network: NetworkId): PoolResult[] => readsYieldbasis(network) ? [{ ...empty(null), status: 'error', message: 'Yieldbasis could not be checked. What the wallet holds there is unknown.' }] : [];

interface Options { markets?: typeof readMarkets; prices?: typeof walletPrices; past?: typeof past }
/** The shares of one owner in every market, staked or not, with what the gauges owe. `missed` hears that a market did not answer. */
async function readShares(client: ChainClient, owner: Address, block: bigint, markets: Market[], missed: () => void, through?: Address): Promise<Held[]> {
  const yb = contract('yb'), rows = split(await readAll(client, markets.flatMap(m => [ask(m.share, 'balanceOf', [owner]), ...(m.gauge ? [ask(m.gauge, 'balanceOf', [owner]), ask(m.gauge, 'preview_claim', [yb, owner]), ask(m.gauge, 'reward_count')] : [])]), block), markets.map(m => m.gauge ? 4 : 1)) as (bigint | null)[][];
  if (rows.some(r => r[0] === null || r.length > 1 && r[1] === null)) missed();
  const held = markets.flatMap((market, i): Held[] => { const [free, staked, waits] = rows[i], place = { market, ...(through ? { through } : {}) }; return [...(free ? [{ ...place, staked: false, units: free, waiting: [] }] : []), ...(staked || waits ? [{ ...place, staked: true, units: staked ?? 0n, waiting: [reward(yb, 'YB', waits === null || waits === undefined ? null : whole(waits, 18))] }] : [])]; });
  // YB is the first reward of every gauge. Anybody can be allowed to add others.
  const more = held.filter(h => h.staked).flatMap(h => Array.from({ length: Math.min(8, Number(rows[markets.indexOf(h.market)][3] ?? 1n)) - 1 }, (_, i) => ({ h, i: BigInt(i + 1) })));
  if (more.length) {
    const tokens = await readAll(client, more.map(x => ask(x.h.market.gauge!, 'reward_tokens', [x.i])), block) as (Address | null)[], info = split(await readAll(client, more.flatMap((x, i) => tokens[i] ? [ask(tokens[i]!, 'symbol'), ask(tokens[i]!, 'decimals'), ask(x.h.market.gauge!, 'preview_claim', [tokens[i], owner])] : []), block), tokens.map(t => t ? 3 : 0)) as [string | null, number | null, bigint | null][];
    more.forEach((x, i) => { const [symbol, decimals, amount] = info[i]; x.h.waiting.push(reward(tokens[i]?.toLowerCase() ?? zeroAddress, symbol?.slice(0, 24) ?? 'Another coin', amount == null || decimals == null ? null : whole(amount, decimals))); });
  }
  return held;
}
/** Fees for locked YB are paid in shares of the markets. Each is opened like any other share. */
async function readFees(client: ChainClient, wallet: Address, block: bigint, time: number, markets: Market[], vest: boolean, price: Prices): Promise<PoolReward[] | null> {
  const [answer] = await readAll(client, [askFees(contract('feeDistributor'), 'preview_claim', [wallet, 50n, vest])], block) as [readonly [readonly Address[], readonly bigint[]] | null]; if (!answer) return null;
  const sums = new Map<string, bigint>(); answer[0].forEach((t, i) => sums.set(t.toLowerCase(), (sums.get(t.toLowerCase()) ?? 0n) + answer[1][i]));
  const list = [...sums].filter(([, n]) => n > 0n), held = list.flatMap(([t, units]): Held[] => { const market = markets.find(m => m.share === t); return market ? [{ market, staked: false, units, waiting: [] }] : []; }), now = held.length ? await readWorth(client, block, time, held) : null;
  return list.map(([t, units]) => {
    const i = held.findIndex(h => h.market.share === t), w = i < 0 ? null : now!.worth[i], m = held[i]?.market, a = m && price(m.asset), b = m && price(m.stable), usd = w && a != null && b != null ? w.coin * a + w.stable * b : null, amount = whole(units, 18);
    return { address: t, symbol: m ? `yb-${m.symbol} (market ${m.index})` : 'Another coin', amount, priceUsd: usd === null ? null : usd / amount, valueUsd: usd };
  });
}
/** Every Yieldbasis holding of a wallet at one block. */
export async function readYieldbasis(client: ChainClient, wallet: Address, block: bigint, network: NetworkId, options: Options = {}): Promise<PoolResult[]> {
  if (!readsYieldbasis(network)) return [];
  const result = empty(block), partial = (message: string) => { result.status = 'partial'; result.message ??= message; }, yb = contract('yb'), ve = contract('votingEscrow');
  const missed = () => partial('Some Yieldbasis markets did not answer. What the wallet holds there is unknown and left out of the wallet total.');
  const markets = await (options.markets ? options.markets(client, block) : knownMarkets(client, block));
  const [own, about, { timestamp }] = await Promise.all([
    readShares(client, wallet, block, markets, missed),
    readAll(client, [ask(contract('hybridVaultFactory'), 'user_to_vault', [wallet]), ask(ve, 'locked', [wallet]), ask(contract('feeDistributor'), 'last_claimed_for', [wallet]), ...escrows.flatMap(e => [ask(e, 'balanceOf', [wallet]), ask(e, 'lockedOf', [wallet]), ask(e, 'recipient_to_cliff', [wallet])])], block),
    client.getBlock({ blockNumber: block }),
  ]);
  const time = Number(timestamp), vault = about[0] && about[0] !== zeroAddress ? about[0] as Address : null, lock = about[1] as readonly [bigint, bigint] | null;
  const plans = escrows.map((escrow, i) => ({ escrow, owner: wallet, free: about[3 + i * 3] as bigint | null, later: about[4 + i * 3] as bigint | null, cliff: about[5 + i * 3] as Address | null }));
  if (!lock || about[0] === null || plans.some(p => p.free === null || p.later === null || p.cliff === null)) partial('Some Yieldbasis contracts did not answer. Unknown amounts are left out of the wallet total.');
  const cliffs = plans.filter(p => p.cliff && p.cliff !== zeroAddress);
  const [inVault, vaultCash, cliffRows] = await Promise.all([
    vault ? readShares(client, vault, block, markets, missed, vault) : [],
    vault ? readAll(client, [ask(vault, 'crvusd_vault'), ask(vault, 'required_crvusd')], block) : [],
    readAll(client, cliffs.flatMap(p => [ask(ve, 'locked', [p.cliff]), ask(yb, 'balanceOf', [p.cliff]), ask(p.cliff!, 'unlock_time'), ask(p.escrow, 'balanceOf', [p.cliff]), ask(p.escrow, 'lockedOf', [p.cliff])]), block),
  ]);
  const held = [...own, ...inVault]; if (!held.length && !vault && !lock?.[0] && !about[2] && !cliffs.length && !plans.some(p => p.free || p.later)) return [result];
  result.receiptTokens = own.filter(h => h.units).map(h => h.staked ? h.market.gauge! : h.market.share);
  const stable = markets[0]?.stable ?? zeroAddress, price = await poolPrices(client, network, block, [{ address: yb, decimals: 18 }, { address: stable, decimals: 18 }, ...markets.map(m => ({ address: m.asset, decimals: m.decimals })), ...held.flatMap(h => h.waiting.slice(1).map(r => ({ address: r.address, decimals: 18 })))], options.prices);
  const add = (p: PoolPosition) => { valuePosition(p, a => p.rewards?.find(r => r.address === a)?.priceUsd ?? price(a)); if (p.netValueUsd === null || p.netValueUsd >= 0.01 || p.liquidity !== '0' && p.locked) result.positions.push(p); return p; };
  const reading = held.length ? await readWorth(client, block, time, held) : null;
  if (reading) {
    // About $1,000 of a share, or all of it when it is worth less.
    const small = held.map((h, i) => { const w = reading.worth[i], usd = price(h.market.asset), part = w && usd ? BigInt(Math.round(SMALL_USD / usd * 1e9)) * 10n ** 9n : 0n; return !w ? 0n : part && part < w.shares ? part : w.shares; });
    const state = split(await readAll(client, held.flatMap(({ market: m }, i) => [
      ask(m.share, 'preview_withdraw', [reading.worth[i]?.shares || 1n]), ask(m.share, 'preview_withdraw', [small[i] || 1n]), ask(m.share, 'is_killed'),
      ...['price_scale', 'get_virtual_price', 'lp_xcp_profit', 'A', 'gamma', 'D'].map(f => ask(m.pool, f)), ask(m.pool, 'balances', [0n]), ask(m.pool, 'balances', [1n]),
    ]), block), held.map(() => 11)) as [bigint | null, bigint | null, boolean | null, ...(bigint | null)[]][];
    const shown = held.map((h, i) => {
      const m = h.market, w = reading.worth[i], [pays, paysSmall, stopped, scale, virtual, floor, ...curve] = state[i], needs = w && w.stable < 0 ? -w.stable : 0, coinUsd = price(m.asset), stableUsd = price(m.stable);
      const loan: PooledLoan = { market: m.index, coin: m.symbol, amount: null, bookUsd: null, strength: null, paysUsd: null, smallCost: null, middle: scale && coinUsd && stableUsd ? whole(scale, 18) * stableUsd / coinUsd - 1 : null, reserve: virtual && floor ? whole(virtual - floor, 18) : null, ...(h.through ? { through: 'Hybrid Vault' } : {}), ...(m.closed ? { closed: true } : {}), ...(stopped ? { stopped: true } : {}) };
      const p = position({ id: `${h.through ? `${h.through.toLowerCase()}:` : ''}${h.staked ? m.gauge : m.share}`, pool: m.pool, name: `${m.symbol} market ${m.index}`, liquidity: String(h.units), url: `https://yieldbasis.com/market/${m.index}`, loan, ...(h.staked ? { stakedIn: 'the Yieldbasis gauge', rewards: h.waiting } : {}), tokens: [token(m.asset, m.symbol, m.decimals, w?.coin ?? 0), token(m.stable, 'crvUSD', 18, w?.stable ?? 0)], notes: [
        ...(h.staked ? ['A staked share earns YB. Most of the trading fees go to the shares that are not staked.'] : ['A share that is not staked earns trading fees and no YB.']),
        ...(needs ? [`To take out all coins yourself, you bring ${amountText(needs)} crvUSD. That works at any size${h.staked ? ', after the share has left the gauge' : ''}.`] : []),
      ] });
      if (!w) { p.tokens = []; p.profitNote = 'This market did not answer.'; result.positions.push(p); return null; }
      valuePosition(p, price);
      if (p.netValueUsd !== null && p.netValueUsd < 0.01) return null;
      const worth = p.liquidityUsd, share = w.shares ? Number(small[i]) / Number(w.shares) : 0;
      if (coinUsd && stableUsd && worth !== null) {
        Object.assign(loan, { amount: worth / coinUsd, bookUsd: w.book * coinUsd, strength: worth > 0 ? p.tokens[0].valueUsd! / worth : null, paysUsd: pays === null || !w.shares ? null : whole(pays, m.decimals) * coinUsd, smallCost: paysSmall === null || !share || !(worth > 0) ? null : 1 - whole(paysSmall, m.decimals) * coinUsd / (worth * share) });
        const [a, gamma, d, inStable, inCoin] = curve, falls = !scale || curve.includes(null) ? null : fallsOf({ stable: whole(inStable!, 18), coin: whole(inCoin!, m.decimals), scale: whole(scale, 18), d: whole(d!, 18), a: Number(a), gamma: Number(gamma) }, w.coin, w.stable, coinUsd / stableUsd);
        if (falls) Object.assign(loan, { falls: falls.left, gone: falls.gone });
      }
      result.positions.push(p); return { h, i, p, w };
    }).filter(x => x !== null);
    await addResults(network, block, time, shown.filter(x => x.w.shares), reading, price, options.past ?? past);
  }
  // crvUSD that a Hybrid Vault keeps for the loan, in a savings vault of its owner's choice.
  if (vault) {
    const [savings, required] = vaultCash as [Address | null, bigint | null], [shares] = savings ? await readAll(client, [ask(savings, 'balanceOf', [vault])], block) as [bigint | null] : [null], [cash] = shares ? await readAll(client, [ask(savings!, 'convertToAssets', [shares])], block) as [bigint | null] : [shares];
    if (cash === null) partial('The crvUSD in the wallet’s Hybrid Vault could not be read. It is left out of the wallet total.');
    else if (cash) add(position({ id: vault.toLowerCase(), pool: savings!, name: 'crvUSD in the Hybrid Vault', liquidity: String(shares), tokens: [token(stable, 'crvUSD', 18, whole(cash, 18))], profitNote: 'It earns the rate of its savings vault.', ...(required && required >= cash ? { locked: true } : {}), notes: [`It stands behind the shares in your Hybrid Vault. ${required === null ? 'How much of it they need could not be read.' : required ? `${amountText(Math.min(whole(cash, 18), whole(required, 18)))} crvUSD of it is locked while they are open.` : 'None of it is needed now, so all of it can be taken out.'}`] }));
  }
  // Locked YB, the wallet's own and what a vesting plan holds for it.
  const lockedYb = async (owner: Address, amount: bigint, end: bigint, feesOf: Address, vest: boolean, note?: string) => {
    let fees = await readFees(client, feesOf, block, time, markets, vest, price);
    // A vesting contract gives its fees only to the person it belongs to.
    if (!fees && !vest) { const [person] = await readAll(client, [ask(feesOf, 'recipient')], block) as [Address | null]; if (person && person !== zeroAddress) { fees = await readFees(client, person, block, time, markets, true, price); note ??= 'This address is a vesting contract. Its fees are paid to the person it belongs to.'; } }
    if (!amount && !fees?.length) return;
    add(position({ id: same(owner, wallet) ? ve.toLowerCase() : `${ve.toLowerCase()}:${owner.toLowerCase()}`, pool: ve, name: 'Locked YB', liquidity: String(amount), locked: amount > 0n, tokens: [token(yb, 'YB', 18, whole(amount, 18))], rewards: fees ?? [reward(contract('feeDistributor'), 'Fees', null)], profitNote: 'Locked YB earns the fees beside it. They are not compared with earlier days.', url: 'https://yieldbasis.com/lock', notes: [
      ...(!amount ? [] : end > 10n ** 12n ? ['Locked without an end. Once you turn that off, it takes four more years.'] : Number(end) > time ? [`Locked until ${dayText(end)}.`] : ['The lock has ended. The YB can be taken out.']), 'It counts at the price of YB, although it can’t be sold now. Its fees are paid in shares of the markets.', ...(note ? [note] : [])] }));
  };
  if (lock && (lock[0] > 0n || about[2])) await lockedYb(wallet, lock[0], lock[1], wallet, false);
  const cliffOf = split(cliffRows, cliffs.map(() => 5)) as [readonly [bigint, bigint] | null, bigint | null, bigint | null, bigint | null, bigint | null][];
  for (const [i, p] of cliffs.entries()) {
    const [locked, balance, opens, free, later] = cliffOf[i], shut = opens !== null && Number(opens) > time, wait = shut ? `Your vesting plan pays nothing out before ${dayText(opens)}.` : undefined;
    if (locked === null || balance === null || free === null || later === null) { partial('A Yieldbasis vesting plan could not be read. It is left out of the wallet total.'); continue; }
    if (locked[0] > 0n) await lockedYb(p.cliff!, locked[0], locked[1], wallet, true, wait ?? 'Your vesting plan holds it.');
    p.free = free + balance; p.later = later; if (shut) (p as { shut?: string }).shut = wait;
  }
  for (const p of plans) if (p.free || p.later) add(position({ id: p.escrow.toLowerCase(), pool: p.escrow, name: 'YB from a vesting plan', liquidity: String(p.free ?? 0n), tokens: [token(yb, 'YB', 18, whole(p.free ?? 0n, 18))], profitNote: 'YB that a plan pays is income, not a result of a pool.', ...((p as { shut?: string }).shut ? { locked: true } : {}), url: 'https://yieldbasis.com/', notes: [(p as { shut?: string }).shut ?? 'This YB can be claimed now.', ...(p.later ? [`${amountText(whole(p.later, 18))} more YB is not yet earned. It is not counted.`] : [])] }));
  for (const p of result.positions) if (p.rewards) p.rewards = p.rewards.filter(r => r.amount !== 0);
  if (result.positions.some(p => p.netValueUsd === null)) partial('Some Yieldbasis positions could not be valued. They are left out of the wallet total.');
  else if (result.positions.some(p => p.rewards?.some(r => r.valueUsd === null))) partial('Some rewards could not be read or have no price. They are left out of the wallet total.');
  result.positions.sort((a, b) => (b.netValueUsd ?? -1) - (a.netValueUsd ?? -1) || a.id.localeCompare(b.id));
  return [result];
}
/** Both readings of every share: now and 30 days ago; 7 and then 1 day in a younger market (Manifest rule 47). */
async function addResults(network: NetworkId, block: bigint, time: number, list: { h: Held; i: number; p: PoolPosition; w: Worth }[], now: Reading, price: Prices, at: typeof past): Promise<void> {
  let left = list, oldBlocks = true;
  for (const days of PERIODS) {
    if (!left.length) break;
    let moment: Moment | null = null, then: Reading | null = null;
    for (const fallback of [false, true]) try { moment = await at(network, block, days, fallback); if (!moment) continue; then = await readWorth(moment.client, moment.number, moment.timestamp, left.map(x => x.h)); break; } catch { then = null; }
    if (!moment || !then) { oldBlocks = false; continue; }
    const start = moment, before = then, span = (time - start.timestamp) / 86_400;
    left = left.filter(({ h, p, w }, j) => {
      const old = before.worth[j], coinUsd = price(h.market.asset), result = old && old.shares && coinUsd !== null ? loanResult(h, { worth: old, reading: before }, { worth: w, reading: now }, span, coinUsd, price(contract('yb'))) : null; if (!result) return true;
      p.profit = { ...result, startBlock: String(start.number), endBlock: String(block) }; return false;
    });
  }
  for (const { h, p } of left) p.profitNote = price(h.market.asset) === null ? `${h.market.symbol} has no price now, so the result is not known.` : !h.market.peg ? `${h.market.symbol} has no price source for the earlier day, so the result is not known.` : oldBlocks ? 'This market is too new for a reading.' : 'This network gave no block from 30 days ago, so the result is not known.';
}
