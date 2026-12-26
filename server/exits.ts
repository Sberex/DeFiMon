import { encodeFunctionData, formatUnits, isAddress, parseAbi, parseUnits, type Address } from 'viem';
import { EXITS, type ExitReading, type Redemption, type Sale } from '../src/exits.js';
import { isNetworkId } from '../src/networks.js';
import type { NetworkId } from '../src/types.js';
import { makeClient, type ChainClient } from './rpc.js';
import { configuredTokenRegistry, evmChains } from './token-registry.js';
/**
 * Tests the ways out of a coin at the wallet's real amount (DeFiMon Manifest rule 33). Reading only: a redemption is tried
 * as a call that changes nothing, and a sale is a price quote. The quote services are told the coin and a rounded amount,
 * never the wallet.
 */
export interface ExitQuery { network: NetworkId; token: string; amount: number; inVault: boolean; holders: string[]; /** A coin that is as good as dollars for this sale, such as the one a loan is owed in. It is tried first. */ into?: string }
const abi = parseAbi(['function asset() view returns (address)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function balanceOf(address) view returns (uint256)', 'function convertToShares(uint256) view returns (uint256)',
  'function maxRedeem(address) view returns (uint256)', 'function cooldownDuration() view returns (uint256)', 'function redeem(uint256 shares, address receiver, address owner) returns (uint256)']);
/** Contracts that hold the coins of all their users together, by network. */
const SHARED_HOLDERS: Partial<Record<NetworkId, Address[]>> = {
  ethereum: ['0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb', '0x52Aa899454998Be5b000Ad077a46Bbe360F4e497'], base: ['0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb', '0x52Aa899454998Be5b000Ad077a46Bbe360F4e497'],
  arbitrum: ['0x6c247b1F6182318877311737BaC0844bAa518F5e', '0x52Aa899454998Be5b000Ad077a46Bbe360F4e497'], plasma: ['0x52Aa899454998Be5b000Ad077a46Bbe360F4e497'],
};
const KYBER: Partial<Record<NetworkId, string>> = { ethereum: 'ethereum', base: 'base', arbitrum: 'arbitrum', plasma: 'plasma', monad: 'monad', bsc: 'bsc', avalanche: 'avalanche', hyperevm: 'hyperevm', robinhood: 'robinhood', polygon: 'polygon', optimism: 'optimism' };
/** Where most coins have their buyers, tried in this order. */
const SELL_ON: NetworkId[] = ['ethereum', 'arbitrum', 'base'];
const NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', NOBODY = '0x1000000000000000000000000000000000000001', DAY = 86_400, SMALL_SALE = EXITS.smallSaleUsd, /** The quote service refuses a burst of questions for about a second. */ RETRY_MS = 1_200;
/** Services that answer with a price for a coin: rounded to three figures, so the amount says little about anyone. */
const rounded = (n: number) => Number(n.toPrecision(3));
const units = (n: number, decimals: number) => parseUnits(n.toFixed(Math.min(decimals, 18)), decimals);
/** The dollar coins a sale is quoted in: both, because on some networks only one of them is traded. */
const dollarCoins = (network: NetworkId) => { const on = (ids: string[]) => ids.flatMap(id => configuredTokenRegistry[id]?.addresses[network]?.toLowerCase() ?? []), usual = on(['USDC', 'USDT']); return usual.length ? usual : /* Robinhood Chain trades in USDG. */ on(['USDG']); };

type Reads = Pick<ChainClient, 'readContract' | 'call'>;
const tried = async <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
/** A read that every coin must answer is asked again when the network's server refused it. */
const twice = async <T,>(read: () => Promise<T | null>): Promise<T | null> => await read() ?? (await new Promise(r => setTimeout(r, RETRY_MS)), await read());
/** Which holder has the coins, how many may leave, and whether a redemption really goes through. */
export async function readRedemption(client: Reads, q: ExitQuery): Promise<{ redemption: Redemption; decimals: number | null; shares: number }> {
  const token = q.token as Address, read = <T,>(functionName: string, args: unknown[] = [], address = token) => tried(client.readContract({ address, abi, functionName, args } as never) as Promise<T>);
  if (q.token === 'native') return { redemption: { state: 'unknown', amount: null }, decimals: 18, shares: q.amount };
  const [asset, decimals] = await Promise.all([read<Address>('asset'), twice(() => read<number>('decimals'))]), none = { redemption: { state: 'unknown', amount: null } as Redemption, decimals, shares: q.amount };
  if (!asset || decimals === null) return none;
  const [assetDecimals, paidIn, cooldown] = await Promise.all([read<number>('decimals', [], asset), read<string>('symbol', [], asset), read<bigint>('cooldownDuration')]);
  const wanted = q.inVault ? assetDecimals === null ? null : await read<bigint>('convertToShares', [units(q.amount, assetDecimals)]) : units(q.amount, decimals);
  if (!wanted) return none;
  const shares = Number(formatUnits(wanted, decimals)), named = paidIn ? { paidIn: paidIn.slice(0, 32) } : {}, answer = (r: Redemption) => ({ decimals, shares, redemption: { ...r, ...named } });
  const holders = [...new Set([...q.holders, ...(SHARED_HOLDERS[q.network] ?? [])].map(h => h.toLowerCase()))] as Address[];
  const held = (await Promise.all(holders.map(async holder => ({ holder, balance: await read<bigint>('balanceOf', [holder]) ?? 0n })))).filter(h => h.balance > 0n).sort((a, b) => a.balance > b.balance ? -1 : 1);
  if (!held.length) return answer({ state: 'unknown', amount: null });
  // The holder with the most coins: a small balance would hide how little the vault can pay.
  const { holder, balance } = held[0]!, most = await read<bigint>('maxRedeem', [holder]), wait = cooldown ? { state: 'wait' as const, amount: q.amount, days: Number(cooldown) / DAY } : null;
  if (most === null) return answer(wait ?? { state: 'unknown', amount: null });
  if (most === 0n) return answer(wait ?? { state: 'closed', amount: 0 });
  const attempt = [wanted, balance, most].reduce((a, b) => a < b ? a : b);
  const paid = await tried(client.call({ account: holder, to: token, data: encodeFunctionData({ abi, functionName: 'redeem', args: [attempt, holder, holder] }) }));
  if (!paid?.data) return answer(wait ?? { state: 'unknown', amount: null });
  // Less than asked is only the vault's limit when the vault said so, not when this holder has no more.
  if (most >= wanted || most >= balance) return answer({ state: 'open', amount: q.amount });
  return answer({ state: 'part', amount: q.amount * Number(most) / Number(wanted) });
}

type Answer = { usd: number; /** What the service itself says the coins are worth, when it does. */ worth: number | null; source: string } | 'none' | null;
const json = async (fetcher: typeof fetch, url: string) => { const r = await fetcher(url, { signal: AbortSignal.timeout(15_000) }), body = await r.json().catch(() => null) as unknown; return { ok: r.ok, status: r.status, body }; };
/** "Route not found" and "token not found" are answers. A service that fails to answer proves nothing. */
async function askKyber(fetcher: typeof fetch, chain: string, token: string, amountIn: string, out: string): Promise<Answer> {
  const reply = await tried(json(fetcher, `https://aggregator-api.kyberswap.com/${chain}/api/v1/routes?tokenIn=${token === 'native' ? NATIVE : token}&tokenOut=${out}&amountIn=${amountIn}`));
  const body = reply?.body as { message?: string; data?: { routeSummary?: { amountInUsd?: string; amountOutUsd?: string } } } | null, route = body?.data?.routeSummary, usd = Number(route?.amountOutUsd), worth = Number(route?.amountInUsd);
  if (route && Number.isFinite(usd) && usd > 0) return { usd, worth: Number.isFinite(worth) && worth > 0 ? worth : null, source: 'KyberSwap' };
  return /not found/i.test(body?.message ?? '') ? 'none' : null;
}
/** Pendle sells its own PT, YT and pool shares, which the exchanges do not know. */
async function askPendle(fetcher: typeof fetch, chainId: number, token: string, amountIn: string, out: string, places: number | null): Promise<Answer> {
  const reply = places === null ? null : await tried(json(fetcher, `https://api-v2.pendle.finance/core/v2/sdk/${chainId}/convert?receiver=${NOBODY}&slippage=0.05&tokensIn=${token}&amountsIn=${amountIn}&tokensOut=${out}&enableAggregator=true`));
  const paid = (reply?.body as { routes?: { outputs?: { token?: string; amount?: string }[] }[] } | null)?.routes?.[0]?.outputs?.find(o => o.token?.toLowerCase() === out.toLowerCase())?.amount;
  if (paid && /^\d+$/.test(paid)) return { usd: Number(formatUnits(BigInt(paid), places!)), worth: null, source: 'Pendle' };
  return reply && reply.status >= 400 && reply.status < 500 && reply.status !== 429 ? 'none' : null;
}
/** What the best route found pays for the whole amount. A second dollar coin and Pendle are asked while the price is poor. */
export async function quoteSale(fetcher: typeof fetch, q: ExitQuery, amount: number, decimals: number, readDecimals: (token: string) => Promise<number | null>): Promise<Sale> {
  const dollars = [...new Set([...(q.into ? [q.into] : []), ...dollarCoins(q.network)])], chain = KYBER[q.network], chainId = evmChains[q.network]?.chainId;
  if (!dollars.length || !chain || !chainId) return { state: 'unknown', usd: null };
  const asked = rounded(amount), amountIn = units(asked, decimals).toString(), answers: Answer[] = [];
  const best = () => answers.reduce<Exclude<Answer, 'none' | null> | null>((b, a) => a && a !== 'none' && (!b || a.usd > b.usd) ? a : b, null);
  const worth = () => answers.reduce((w, a) => a && a !== 'none' && a.worth !== null ? Math.max(w, a.worth) : w, 0), poor = () => { const b = best(); return !b || !worth() || b.usd < worth() * (1 - EXITS.costlyPercent / 100); };
  for (const out of dollars) { if (poor()) answers.push(await twice(() => askKyber(fetcher, chain, q.token, amountIn, out))); }
  // The whole amount sells badly: is the coin itself worth less, or is there only too much of it? A small sale tells.
  const each = Math.max(worth(), (() => { const b = best(); return b ? b.usd : 0; })()) / asked, small = each > 0 ? rounded(SMALL_SALE / each) : 0;
  let little = 0;
  if (poor() && small > 0 && small < asked) for (const out of dollars) { const a = little ? null : await twice(() => askKyber(fetcher, chain, q.token, units(small, decimals).toString(), out)); if (a && a !== 'none') little = a.usd; }
  if (q.token !== 'native') for (const out of dollars) { if (out !== q.into && poor() && best()?.source !== 'Pendle') answers.push(await askPendle(fetcher, chainId, q.token, amountIn, out, await readDecimals(out))); }
  const found = best(); if (found) return { state: 'quoted', usd: found.usd * amount / asked, source: found.source, fair: !poor(), ...(little ? { price: little / small * amount / q.amount } : {}) };
  return { state: answers.length && answers.every(a => a === 'none') ? 'none' : 'unknown', usd: null };
}

/** Checks the coins a few at a time and keeps each answer for some minutes. */
export function exitService(options: { client?: (network: NetworkId) => Reads; fetcher?: typeof fetch; now?: () => number } = {}) {
  const { client = makeClient as (network: NetworkId) => Reads, fetcher = fetch, now = Date.now } = options, saved = new Map<string, { until: number; reading: Promise<ExitReading> }>();
  const check = async (q: ExitQuery): Promise<ExitReading> => {
    if (dollarCoins(q.network).includes(q.token)) return { network: q.network, token: q.token, checkedAt: new Date(now()).toISOString(), redemption: { state: 'unknown', amount: null }, sale: { state: 'dollars', usd: null } };
    const c = client(q.network), { redemption, decimals, shares } = await readRedemption(c, q);
    const readDecimals = (token: string) => twice(() => tried(c.readContract({ address: token as Address, abi, functionName: 'decimals' }) as Promise<number>));
    const sale: Sale = decimals === null ? { state: 'unknown', usd: null } : await quoteSale(fetcher, q, shares, decimals, readDecimals).catch(() => ({ state: 'unknown' as const, usd: null }));
    const reading: ExitReading = { network: q.network, token: q.token, checkedAt: new Date(now()).toISOString(), redemption, sale };
    if (sale.state === 'dollars' || sale.state === 'unknown' || sale.fair || q.inVault) return reading;
    // A coin that issues on several networks may have its buyers on another one.
    const homes = Object.values(configuredTokenRegistry).find(t => t.addresses[q.network]?.toLowerCase() === q.token)?.addresses ?? {};
    for (const network of SELL_ON) {
      const token = homes[network]?.toLowerCase(); if (!token || network === q.network) continue;
      const other = client(network), places = await tried(other.readContract({ address: token as Address, abi, functionName: 'decimals' }) as Promise<number>); if (places === null) continue;
      const there = await quoteSale(fetcher, { ...q, network, token, into: undefined }, shares, places, t => tried(other.readContract({ address: t as Address, abi, functionName: 'decimals' }) as Promise<number>)).catch(() => null);
      if (there?.state === 'quoted' && there.usd !== null && there.usd > (sale.usd ?? 0) && there.usd > (reading.elsewhere?.usd ?? 0)) reading.elsewhere = { network, usd: there.usd };
      if (there?.fair) break;
    }
    return reading;
  };
  return async (queries: ExitQuery[]): Promise<ExitReading[]> => {
    const out: ExitReading[] = Array(queries.length), next = queries.entries();
    for (const [key, s] of saved) if (s.until < now()) saved.delete(key);
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (const [i, q] of next) {
        const key = [q.network, q.token, q.inVault, rounded(q.amount), q.into ?? '', ...q.holders].join('|'); let s = saved.get(key);
        if (!s) saved.set(key, s = { until: now() + EXITS.cacheMinutes * 60_000, reading: check(q) });
        out[i] = await s.reading.catch((): ExitReading => { saved.delete(key); return { network: q.network, token: q.token, checkedAt: new Date(now()).toISOString(), redemption: { state: 'unknown', amount: null }, sale: { state: 'unknown', usd: null } }; });
      }
    }));
    return out;
  };
}
/** The request body of POST /api/exits, or an error. */
export function parseExitQueries(body: unknown): ExitQuery[] {
  const coins = (body as { coins?: unknown } | null)?.coins, address = (v: unknown): v is string => typeof v === 'string' && isAddress(v, { strict: false });
  if (!body || Object.keys(body).some(k => k !== 'coins') || !Array.isArray(coins) || !coins.length || coins.length > EXITS.mostCoins) throw Error('Invalid exit check');
  return coins.map(c => {
    if (!c || typeof c !== 'object' || !isNetworkId(c.network) || c.token !== 'native' && !address(c.token) || typeof c.amount !== 'number' || !Number.isFinite(c.amount) || c.amount <= 0 || c.amount > 1e15 || typeof c.inVault !== 'boolean'
      || !Array.isArray(c.holders) || c.holders.length > 20 || !c.holders.every(address)) throw Error('Invalid exit check');
    return { network: c.network, token: c.token.toLowerCase(), amount: c.amount, inVault: c.inVault, holders: c.holders.map((h: string) => h.toLowerCase()) };
  });
}
