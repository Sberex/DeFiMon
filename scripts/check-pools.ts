import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { getAddress } from 'viem';
import { againstHolding, yearlyRate } from '../src/pools.js';
import { networkOrder } from '../src/networks.js';
import type { NetworkId } from '../src/types.js';
import { parsePoolCatalog, POOL_CATALOG_PATH } from '../server/liquidity/catalog.js';
import { readLiquidity } from '../server/liquidity/reader.js';
import { makeClient } from '../server/rpc.js';
import { rememberWallets } from './remember-wallets.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/** Read-only: every pool position of a wallet outside Uniswap, with its value and its result against holding. Usage: npm run check:pools -- 0xWallet [network ...] */
const [address, ...wanted] = process.argv.slice(2), wallet = getAddress(address), list = parsePoolCatalog(JSON.parse(await readFile(POOL_CATALOG_PATH, 'utf8')));
const usd = (v: number | null | undefined) => v == null ? 'not known' : `$${v.toFixed(2)}`;
for (const network of networkOrder.filter(n => !wanted.length || wanted.includes(n)) as NetworkId[]) {
  const client = makeClient(network), started = Date.now(), block = await client.getBlockNumber(), results = await readLiquidity(client, wallet, block, network, { catalog: async () => list });
  console.log(`${network} at block ${block}, ${Date.now() - started} ms: ${results.map(r => `${r.name} ${r.status} (${r.positions.length})`).join(', ') || 'no exchange to read'}`);
  for (const r of results) for (const p of r.positions) {
    const x = p.profit;
    console.log(`  ${r.name} ${p.name ?? p.tokens.map(t => t.symbol).join('/')}${p.tokenId ? ` #${p.tokenId}` : ''}${p.stakedIn ? ` in ${p.stakedIn}` : ''}${p.locked ? ' LOCKED' : ''}: ${usd(p.netValueUsd)} = ${p.tokens.map(t => `${t.balance.toPrecision(6)} ${t.symbol}`).join(' + ')}`);
    for (const w of p.rewards ?? []) console.log(`    waits: ${w.amount} ${w.symbol} ${usd(w.valueUsd)}`);
    console.log(x ? `    ${x.days.toFixed(1)} days against holding ${usd(againstHolding(x, p.merklPaid))} (${(yearlyRate(againstHolding(x, p.merklPaid), x) * 100).toFixed(2)}% a year): fees ${usd(x.feesUsd)}, impermanent loss ${usd(x.impermanentLossUsd)}, rewards ${usd(x.rewardsUsd)}, own growth ${usd(x.coinYieldUsd)}` : `    ${p.profitNote}`);
  }
}
await rememberWallets([wallet]);
