import { getAddress, isAddress } from 'viem';
import { readHyperliquid } from '../server/hyperliquid/reader.js';
import { hyperliquidTotals, vaultsUsdc } from '../src/hyperliquid.js';
/** Reads the given wallets on Hyperliquid and compares each account with Hyperliquid's own total. */
const wallets = process.argv.slice(2);
if (!wallets.length || wallets.some(w => !isAddress(w, { strict: false }))) { console.error('Usage: npm run check:hyperliquid -- 0xWallet [0xWallet …]'); process.exit(1); }
for (const wallet of wallets) {
  const started = Date.now(), result = await readHyperliquid(getAddress(wallet.toLowerCase())), totals = hyperliquidTotals(result);
  console.log(`\n${wallet} · ${result.status} · net $${totals.valueUsd.toFixed(2)} · USDC ${result.usdcUsd} · ${Date.now() - started} ms`);
  for (const a of result.accounts) {
    console.log(`  ${a.name ?? 'main'} ${a.mode} · ours ${a.netUsdc.toFixed(2)} · official ${a.officialUsdc.toFixed(2)} · difference ${(a.netUsdc - a.officialUsdc).toFixed(2)}`);
    console.log(`    positions ${a.perps.length} · balances ${a.balances.length} · vaults ${a.vaults.length} (${vaultsUsdc(a).toFixed(2)}) · loans ${a.loans.length} · staked ${a.staked?.amount ?? 0} · margin ${a.margin ? `${(a.margin.ratio * 100).toFixed(1)}% of ${a.margin.limit * 100}%` : 'none'}`);
  }
  for (const w of result.warnings) console.log(`  ! ${w}`);
  if (result.status === 'error') process.exitCode = 1;
}
