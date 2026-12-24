import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { parseAbi, zeroAddress } from 'viem';
import { minimumPoolUsd } from '../src/app-config.js';
import type { NetworkId } from '../src/types.js';
import { parsePoolCatalog, POOL_CATALOG_PATH, type CatalogNetwork, type CatalogShare, type PoolCatalog, type StakeKind } from '../server/liquidity/catalog.js';
import { reader, readAll } from '../server/liquidity/reads.js';
import { makeClient } from '../server/rpc.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Builds analysis/pool-catalog.json: the pools of every exchange with at least `liquidityPools.minimumPoolUsd`
 * (config/config.json), their coins and the places where their shares can be staked. Runs daily in GitHub Actions
 * (pool-catalog.yml). An exchange or network that can't be read keeps its previous entries.
 * Usage: npm run refresh:pool-catalog [-- exchange ...]
 */
const json = async <T>(url: string): Promise<T> => { const r = await fetch(url, { signal: AbortSignal.timeout(90_000), headers: { accept: 'application/json' } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json() as T; };
const lc = (a: string) => a.toLowerCase(), isAddress = (a: unknown): a is string => typeof a === 'string' && /^0x[\da-f]{40}$/i.test(a) && !/^0x0{40}$/.test(a);
type Found = { network: NetworkId; share: CatalogShare; coins: CatalogNetwork['coins'] };

/** Curve publishes no pool as large as this. A few entries carry a broken price and claim more. */
const ABSURD = 2e10;
const curveNetworks: Partial<Record<string, NetworkId>> = { ethereum: 'ethereum', arbitrum: 'arbitrum', base: 'base', optimism: 'optimism', polygon: 'polygon', avalanche: 'avalanche', bsc: 'bsc', hyperliquid: 'hyperevm', plasma: 'plasma', monad: 'monad', robinhood: 'robinhood' };
interface CurvePool { address: string; lpTokenAddress?: string; blockchainId: string; usdTotal?: number; gaugeAddress?: string | null; isMetaPool?: boolean; basePoolAddress?: string; coins: { address: string; symbol: string; decimals: string | number }[] }
const booster = parseAbi(['function poolLength() view returns(uint256)', 'function poolInfo(uint256) view returns(address,address,address,address,address,bool)']);
const CONVEX = '0xF403C135812408BFbE8713b5A23a04b3D48AAE31';
/** Lending coins whose interest reaches the pool together with its trading fees. */
const LENT = /^(c|y|yc)(DAI|USDC|USDT|BUSD|TUSD)$/;
async function curve(): Promise<Found[]> {
  const main = await json<{ data: { poolData: CurvePool[] } }>('https://api.curve.finance/v1/getPools/all'), pools = main.data.poolData;
  // The common list leaves out the newest networks.
  for (const id of ['plasma', 'monad', 'robinhood']) { const own = await json<{ data: { poolData?: CurvePool[] } }>(`https://api-core.curve.finance/v1/getPools/all/${id}`); pools.push(...(own.data.poolData ?? []).map(p => ({ ...p, blockchainId: id }))); }
  const stakes = new Map<string, [StakeKind, string][]>(), stake = (network: string, gauge: string, kind: StakeKind, at: string) => { const key = `${network}:${lc(gauge)}`; stakes.set(key, [...(stakes.get(key) ?? []), [kind, lc(at)]]); };
  const ethereum = makeClient('ethereum'), block = await ethereum.getBlockNumber(), ask = reader(booster);
  const [length] = await readAll(ethereum, [ask(CONVEX, 'poolLength')], block) as [bigint | null];
  if (length === null) throw new Error('Convex did not answer');
  for (const row of await readAll(ethereum, Array.from({ length: Number(length) }, (_, i) => ask(CONVEX, 'poolInfo', [BigInt(i)])), block) as (readonly [string, string, string, string, string, boolean] | null)[]) if (row) stake('ethereum', row[2], 'convex', row[3]);
  const chains: Record<number, string> = { 1: 'ethereum', 42161: 'arbitrum', 8453: 'base', 10: 'optimism' };
  const newer = await json<{ chainId: number; vault: string; gaugeAddress: string }[]>('https://api.stakedao.org/api/strategies/v2/curve/index.json');
  for (const v of newer) if (chains[v.chainId] && isAddress(v.vault) && isAddress(v.gaugeAddress)) stake(chains[v.chainId], v.gaugeAddress, 'stakedao-v2', v.vault);
  const older = await json<{ deployed: { chainId: number; gaugeAddress: string; sdGauge?: { address?: string } }[] }>('https://api.stakedao.org/api/strategies/curve/index.json');
  for (const v of older.deployed) if (chains[v.chainId] && isAddress(v.sdGauge?.address) && isAddress(v.gaugeAddress)) stake(chains[v.chainId], v.gaugeAddress, 'stakedao-v1', v.sdGauge!.address!);
  const all = new Map(pools.map(p => [`${p.blockchainId}:${lc(p.address)}`, p])), native = (a: string) => /^0xe{40}$/i.test(a) ? zeroAddress : lc(a), found: Found[] = [];
  for (const p of pools) {
    const network = curveNetworks[p.blockchainId]; if (!network || !isAddress(p.address) || !(typeof p.usdTotal === 'number' && p.usdTotal >= minimumPoolUsd && p.usdTotal < ABSURD)) continue;
    const list = p.coins.filter(c => isAddress(c.address)), coins: CatalogNetwork['coins'] = {}, add = (from: CurvePool['coins']) => from.map(c => { const a = native(c.address); coins[a] = [String(c.symbol).slice(0, 40), Number(c.decimals)]; return a; });
    const share: CatalogShare = { exchange: 'curve', name: 'Curve', kind: 'curve', pool: lc(p.address), ...(isAddress(p.lpTokenAddress) && lc(p.lpTokenAddress) !== lc(p.address) ? { lp: lc(p.lpTokenAddress) } : {}), coins: add(list), ...(list.some(c => LENT.test(c.symbol)) ? { mixed: true as const } : {}) };
    const under = p.isMetaPool && p.basePoolAddress ? all.get(`${p.blockchainId}:${lc(p.basePoolAddress)}`) : undefined;
    if (under && isAddress(under.lpTokenAddress) && share.coins.includes(lc(under.lpTokenAddress))) share.base = { pool: lc(under.address), lp: lc(under.lpTokenAddress), coins: add(under.coins.filter(c => isAddress(c.address))) };
    if (isAddress(p.gaugeAddress)) share.stakes = [['curve-gauge', lc(p.gaugeAddress)], ...(stakes.get(`${p.blockchainId}:${lc(p.gaugeAddress)}`) ?? [])];
    found.push({ network, share, coins });
  }
  // The first pools take the number of a coin as int128.
  const unsigned = parseAbi(['function balances(uint256) view returns(uint256)']), signed = parseAbi(['function balances(int128) view returns(uint256)']), byNew = reader(unsigned), byOld = reader(signed);
  for (const network of new Set(found.map(f => f.network))) {
    const client = network === 'ethereum' ? ethereum : makeClient(network), rows = found.filter(f => f.network === network), at = await client.getBlockNumber(), parts = rows.flatMap(f => [f.share, ...(f.share.base ? [f.share.base] : [])]);
    const answers = await readAll(client, parts.flatMap(s => [byNew(s.pool, 'balances', [0n]), byOld(s.pool, 'balances', [0n])]), at);
    parts.forEach((s, i) => { if (answers[i * 2] === null && answers[i * 2 + 1] !== null) s.signed = true; });
    const dead = new Set(parts.filter((_, i) => answers[i * 2] === null && answers[i * 2 + 1] === null).map(s => s.pool));
    for (let i = found.length - 1; i >= 0; i--) if (found[i].network === network && (dead.has(found[i].share.pool) || found[i].share.base && dead.has(found[i].share.base!.pool))) found.splice(i, 1);
  }
  return found;
}

const sources: Record<string, () => Promise<Found[]>> = { curve };
const only = process.argv.slice(2);
let previous: PoolCatalog | null = null;
try { previous = parsePoolCatalog(JSON.parse(await readFile(POOL_CATALOG_PATH, 'utf8'))); } catch { previous = null; }
const next: PoolCatalog = { version: 1, updatedAt: new Date().toISOString(), minimumPoolUsd, networks: {} };
/** Curve lists some pools in two of its registries. */
const put = ({ network, share, coins }: Found) => { const n = next.networks[network] ??= { coins: {}, shares: [] }, token = share.lp ?? share.pool; if (n.shares.some(s => (s.lp ?? s.pool) === token)) return; n.shares.push(share); Object.assign(n.coins, coins); };
let failed = 0;
for (const [exchange, read] of Object.entries(sources)) {
  const keep = () => { for (const [network, n] of Object.entries(previous?.networks ?? {}) as [NetworkId, CatalogNetwork][]) for (const share of n.shares) if (share.exchange === exchange) put({ network, share, coins: Object.fromEntries([...share.coins, ...(share.base?.coins ?? [])].map(c => [c, n.coins[c]])) }); };
  if (only.length && !only.includes(exchange)) { keep(); continue; }
  try { const found = await read(); if (!found.length) throw new Error('No pools'); found.forEach(put); console.log(`${exchange}: ${found.length} pools of at least $${minimumPoolUsd.toLocaleString('en-US')}`); }
  catch (error) { failed++; keep(); console.error(`${exchange}: not read (${error instanceof Error ? error.message.slice(0, 120) : 'error'}); previous list kept`); }
}
for (const n of Object.values(next.networks)) n!.shares.sort((a, b) => a.exchange.localeCompare(b.exchange) || a.pool.localeCompare(b.pool));
await writeFile(POOL_CATALOG_PATH, `{"version":1,"updatedAt":${JSON.stringify(next.updatedAt)},"minimumPoolUsd":${minimumPoolUsd},"networks":{\n${Object.entries(parsePoolCatalog(next).networks).map(([id, n]) => `${JSON.stringify(id)}:{"coins":{\n${Object.entries(n!.coins).sort(([a], [b]) => a.localeCompare(b)).map(([a, c]) => `${JSON.stringify(a)}:${JSON.stringify(c)}`).join(',\n')}},\n"shares":[\n${n!.shares.map(s => JSON.stringify(s)).join(',\n')}]}`).join(',\n')}}}\n`);
if (failed) process.exitCode = 1;
