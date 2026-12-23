import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { getAddress, type Address, type Hex } from 'viem';
import { makeClient } from '../server/rpc.js';
import { networks } from '../server/networks.js';
import { uniswapDeployments } from '../server/uniswap/deployments.js';
import { leanMulticall, type LeanCall } from '../server/lean-multicall.js';
import { parseV2PoolList, V2_POOLS_PATH, v2MinimumPoolLiquidityUsd, type V2PoolList } from '../server/uniswap/v2-liquid-pools.js';
import type { NetworkId } from '../src/types.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Builds analysis/uniswap-v2-liquid-pools.json: for each network's canonical Uniswap v2 factory, the pairs with
 * at least `uniswap.v2MinimumPoolLiquidityUsd` (config/config.json, default $1,000) of liquidity.
 * Runs daily in GitHub Actions (uniswap-v2-pools.yml), where RPC traffic does not count against the Render API.
 *
 * Liquidity = 2 × the USD value of the pair's reserve in a priced token. Priced tokens are the network's wrapped
 * native token and the token-matches.json groups listed below, priced through DeFiLlama. A pair with neither
 * token priced is not listed. A network whose scan fails keeps its previous entry.
 * Usage: npm run refresh:uniswap-v2-pools [-- network ...]
 */
const MAX_PAIRS = 60000;
const PRICED_GROUPS = ['USDC', 'USDT', 'DAI', 'USDC.e', 'USDT0', 'WETH', 'WBTC', 'cbBTC', 'BTCB', 'ETH'];
const llamaChain: Partial<Record<NetworkId, string>> = { ethereum: 'ethereum', arbitrum: 'arbitrum', base: 'base', bsc: 'bsc', avalanche: 'avax', monad: 'monad', arc: 'arc', robinhood: 'robinhood', polygon: 'polygon', optimism: 'optimism' };
const word = (v: bigint | string) => BigInt(v).toString(16).padStart(64, '0');

async function pricedTokens(network: NetworkId): Promise<Map<string, { price: number; decimals: number }>> {
  const matches = JSON.parse(await readFile('config/token-matches.json', 'utf8')) as Record<string, Record<string, unknown>>;
  const addresses = new Set<string>([networks[network as keyof typeof networks]?.wrappedNative?.toLowerCase()].filter(Boolean) as string[]);
  for (const [group, entry] of Object.entries(matches)) {
    const address = entry[network];
    if (typeof address === 'string' && /^0x[\da-f]{40}$/i.test(address) && (PRICED_GROUPS.includes(group) || entry._category === 'Stablecoin')) addresses.add(address.toLowerCase());
  }
  const chain = llamaChain[network], prices = new Map<string, { price: number; decimals: number }>();
  if (!chain) return prices;
  const list = [...addresses];
  for (let i = 0; i < list.length; i += 60) {
    const keys = list.slice(i, i + 60).map(a => `${chain}:${a}`).join(',');
    const response = await fetch(`https://coins.llama.fi/prices/current/${keys}`, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(`DeFiLlama prices HTTP ${response.status}`);
    const body = await response.json() as { coins: Record<string, { price?: number; decimals?: number; confidence?: number }> };
    for (const [key, coin] of Object.entries(body.coins ?? {})) {
      if (typeof coin.price === 'number' && coin.price > 0 && Number.isInteger(coin.decimals) && (coin.confidence ?? 1) >= 0.9) prices.set(key.split(':')[1].toLowerCase(), { price: coin.price, decimals: coin.decimals! });
    }
  }
  return prices;
}

async function scan(network: NetworkId, factory: Address) {
  const client = makeClient(network as Parameters<typeof makeClient>[0]);
  const block = await client.getBlockNumber();
  const calls = async (items: LeanCall[]) => {
    const out: Hex[] = [];
    for (let i = 0; i < items.length; i += 4000) {
      const slice = items.slice(i, i + 4000);
      let rows; try { rows = await leanMulticall(client, slice, block, 500); } catch { rows = await leanMulticall(client, slice, block, 125); }
      rows.forEach(r => out.push(r.success ? r.data : '0x'));
    }
    return out;
  };
  const [length] = await calls([{ target: factory, data: '0x574f2ba3' }]);
  const total = Number(BigInt(length));
  if (!Number.isSafeInteger(total) || total > MAX_PAIRS) return { block, total, pairs: [] as Address[], priced: 0, skipped: true };
  const pairWords = await calls(Array.from({ length: total }, (_, i) => ({ target: factory, data: `0x1e3dd18b${word(BigInt(i))}` as Hex })));
  const pairs = pairWords.map(w => { if (w.length < 66) throw Error('Unreadable factory pair'); return getAddress(`0x${w.slice(26, 66)}`); });
  const [token0, token1, reserves] = await Promise.all([
    calls(pairs.map(target => ({ target, data: '0x0dfe1681' as Hex }))),
    calls(pairs.map(target => ({ target, data: '0xd21220a7' as Hex }))),
    calls(pairs.map(target => ({ target, data: '0x0902f1ac' as Hex }))),
  ]);
  const prices = await pricedTokens(network), minimum = v2MinimumPoolLiquidityUsd;
  let priced = 0;
  const liquid = pairs.filter((_, i) => {
    if (token0[i].length < 66 || token1[i].length < 66 || reserves[i].length < 130) return false;
    const t0 = `0x${token0[i].slice(26, 66)}`.toLowerCase(), t1 = `0x${token1[i].slice(26, 66)}`.toLowerCase();
    const r0 = BigInt(`0x${reserves[i].slice(2, 66)}`), r1 = BigInt(`0x${reserves[i].slice(66, 130)}`);
    const values = [[t0, r0], [t1, r1]].flatMap(([t, r]) => { const p = prices.get(t as string); return p ? [Number(r) / 10 ** p.decimals * p.price] : []; });
    if (!values.length) return false;
    priced++;
    return 2 * Math.max(...values) >= minimum;
  });
  return { block, total, pairs: liquid, priced, skipped: false };
}

const only = process.argv.slice(2);
let previous: V2PoolList | null = null;
try { previous = parseV2PoolList(JSON.parse(await readFile(V2_POOLS_PATH, 'utf8'))); } catch { previous = null; }
const next: V2PoolList = { version: 1, updatedAt: new Date().toISOString(), minimumLiquidityUsd: v2MinimumPoolLiquidityUsd, networks: {} };
let failed = 0;
for (const [network, deployment] of Object.entries(uniswapDeployments) as [NetworkId, NonNullable<typeof uniswapDeployments[NetworkId]>][]) {
  if (only.length && !only.includes(network)) { if (previous?.networks[network]) next.networks[network] = previous.networks[network]; continue; }
  try {
    const result = await scan(network, deployment.factory);
    if (result.skipped) { console.log(`${network}: ${result.total} factory pairs, above the ${MAX_PAIRS} scan limit; not listed`); continue; }
    next.networks[network] = { factory: deployment.factory, block: result.block.toString(), totalPairs: result.total, pricedPairs: result.priced, pairs: result.pairs };
    console.log(`${network}: ${result.pairs.length} of ${result.total} pairs have at least $${v2MinimumPoolLiquidityUsd} liquidity (${result.priced} priced)`);
  } catch (error) {
    failed++;
    if (previous?.networks[network]) next.networks[network] = previous.networks[network];
    console.error(`${network}: scan failed (${error instanceof Error ? error.message.slice(0, 120) : 'error'}); previous list kept`);
  }
}
await writeFile(V2_POOLS_PATH, `${JSON.stringify(parseV2PoolList(next), null, 1)}\n`);
if (failed) process.exitCode = 1;
