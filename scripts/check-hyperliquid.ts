import { getAddress, isAddress } from 'viem';
import { createNodeInfo, HyperliquidBusy } from '../server/hyperliquid/client.js';
import { createHyperliquidReader, readHyperliquid } from '../server/hyperliquid/reader.js';
import { alchemyHyperliquid } from '../server/tx-history/alchemy.js';
import { hyperliquidTotals, vaultsUsdc } from '../src/hyperliquid.js';
import { rememberWallets } from './remember-wallets.js';
/**
 * Reads the given wallets on Hyperliquid and compares each account with Hyperliquid's own total.
 * --refused: as if Hyperliquid's own service refused every question, so only Alchemy and HyperEVM answer.
 */
const refused = process.argv.includes('--refused'), wallets = process.argv.slice(2).filter(a => a !== '--refused'), node = alchemyHyperliquid();
if (refused && !node) { console.error('--refused needs an Alchemy key (BASE_ALCHEMY_URL).'); process.exit(1); }
const read = refused ? createHyperliquidReader({ node: createNodeInfo(node!), info: async () => { throw new HyperliquidBusy(); } }) : readHyperliquid;
console.log(refused ? 'Without Hyperliquid’s own service' : node ? 'Alchemy first' : 'Hyperliquid’s own service only');
if (!wallets.length || wallets.some(w => !isAddress(w, { strict: false }))) { console.error('Usage: npm run check:hyperliquid -- [--refused] 0xWallet [0xWallet …]'); process.exit(1); }
for (const wallet of wallets) {
  const started = Date.now(), result = await read(getAddress(wallet.toLowerCase())), totals = hyperliquidTotals(result);
  console.log(`\n${wallet} · ${result.status} · net $${totals.valueUsd.toFixed(2)} · USDC ${result.usdcUsd} · ${Date.now() - started} ms`);
  for (const a of result.accounts) {
    console.log(`  ${a.name ?? 'main'} ${a.mode} · ours ${a.netUsdc.toFixed(2)} · official ${a.officialUsdc === null ? 'not given' : `${a.officialUsdc.toFixed(2)} · difference ${(a.netUsdc - a.officialUsdc).toFixed(2)}`}`);
    console.log(`    positions ${a.perps.length} · balances ${a.balances.length} · vaults ${a.vaults.length} (${vaultsUsdc(a).toFixed(2)}) · loans ${a.loans.length} · staked ${a.staked?.amount ?? 0} · margin ${a.margin ? `${(a.margin.ratio * 100).toFixed(1)}% of ${a.margin.limit * 100}%` : 'none'}`);
  }
  for (const w of result.warnings) console.log(`  ! ${w}`);
  if (result.status === 'error') process.exitCode = 1;
}
await rememberWallets(wallets);
