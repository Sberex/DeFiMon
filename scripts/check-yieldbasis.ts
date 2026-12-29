import 'dotenv/config';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { getAddress, parseAbi } from 'viem';
import { againstHolding, type PoolPosition } from '../src/pools.js';
import { poolContract } from '../server/protocol-descriptions.js';
import { readMarkets, readYieldbasis, YIELDBASIS } from '../server/liquidity/yieldbasis.js';
import { makeClient } from '../server/rpc.js';
import { rememberWallets } from './remember-wallets.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Read-only: every Yieldbasis holding of wallets, with value and result.
 * Usage: npm run check:yieldbasis -- 0xWallet [0xWallet ...] [--spec] [--notes]
 * With --spec it reads the two blocks and the prices of docs/amms/yieldbasis-specification.md, to compare with its tables.
 */
const SPEC_BLOCK = 26_699_747n, SPEC_BEFORE = 26_484_527n, SPEC_YB_USD = 0.05436;
const args = process.argv.slice(2), spec = args.includes('--spec'), client = makeClient('ethereum'), block = spec ? SPEC_BLOCK : await client.getBlockNumber();
const usd = (v: number | null | undefined) => v == null ? 'not known' : `$${v.toFixed(2)}`;
const percent = (v: number | null, digits: number) => v === null ? 'not known' : `${(v * 100).toFixed(digits)}%`;
async function specOptions() {
  const feed = parseAbi(['function latestAnswer() view returns(int256)']);
  const price = async (part: string) => Number(await client.readContract({ address: getAddress(poolContract(YIELDBASIS, 'market', part, 'ethereum')!), abi: feed, functionName: 'latestAnswer', blockNumber: block })) / 1e8;
  const [btc, eth, stable, markets, { timestamp }] = await Promise.all([price('btcPrice'), price('ethPrice'), price('crvusdPrice'), readMarkets(client, block), client.getBlock({ blockNumber: SPEC_BEFORE })]);
  const prices = new Map<string, number>(markets.map(m => [m.asset, m.peg === 'ETH' ? eth : btc]));
  prices.set(markets[0].stable, stable);
  prices.set(poolContract(YIELDBASIS, 'market', 'yb', 'ethereum')!, SPEC_YB_USD);
  return { prices: async () => prices, past: async () => ({ client, number: SPEC_BEFORE, timestamp: Number(timestamp) }) };
}
function show(p: PoolPosition) {
  const x = p.profit, l = p.loan;
  const place = [p.name, p.stakedIn && 'staked', l?.through, p.locked && 'LOCKED'].filter(Boolean).join(', ');
  const rewards = (p.rewards ?? []).map(w => ` + ${w.amount} ${w.symbol} (${usd(w.valueUsd)})`).join('');
  console.log(`  ${place}: ${usd(p.netValueUsd)} = ${p.tokens.map(t => `${t.balance.toFixed(6)} ${t.symbol}`).join(' + ')}${rewards}`);
  if (l) console.log(`    ${l.amount?.toFixed(6)} ${l.coin}, shown there as ${usd(l.bookUsd)}, strength ${l.strength?.toFixed(3)}, a withdrawal pays ${usd(l.paysUsd)}, a small one costs ${percent(l.smallCost, 2)}, middle ${percent(l.middle, 1)}, reserve ${percent(l.reserve, 3)}, after a fall of 10, 20, 30%: ${l.falls ? [2, 4, 6].map(i => percent(l.falls![i] - 1, 1)).join(' ') : 'not known'}, worth nothing after ${l.gone === undefined ? 'not known' : percent(l.gone, 1)}${l.closed ? ', closed' : ''}${l.stopped ? ', STOPPED' : ''}`);
  console.log(x ? `    ${x.days.toFixed(1)} days: ${usd(x.resultUsd)} = growth ${usd(x.feesUsd)} + gap ${usd(x.impermanentLossUsd)}; YB ${x.rewardsUsd === undefined ? 'none' : usd(x.rewardsUsd)}; against keeping the coin ${usd(againstHolding(x, p.merklPaid))}` : `    ${p.profitNote}`);
  if (args.includes('--notes')) for (const n of p.notes) console.log(`      ${n}`);
}
const options = spec ? await specOptions() : {};
for (const wallet of args.filter(a => a.startsWith('0x'))) {
  const started = Date.now(), results = await readYieldbasis(client, getAddress(wallet), block, 'ethereum', options);
  for (const r of results) {
    console.log(`${wallet} at block ${block}, ${Date.now() - started} ms: ${r.status} ${r.message ?? ''} total ${usd(r.positions.reduce((s, p) => s + (p.netValueUsd ?? 0), 0))}`);
    r.positions.forEach(show);
  }
}
await rememberWallets(args);
