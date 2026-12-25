import 'dotenv/config';
import { appendFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import checks from '../config/merkl-check-wallets.json' with { type: 'json' };
import { checkedWallet, coverageText, merklCoverage, paidOn, reportCoverage, walletsOfDay, type CheckedWallet } from '../server/merkl-coverage.js';
import { dayBefore } from '../server/merkl-own.js';
import { merklList } from '../server/merkl-list.js';
import { chainNumbers } from '../src/merkl-wallet.js';
import { networkNames } from '../src/networks.js';
import type { MerklRewards, NetworkId, Portfolio } from '../src/types.js';
import { DEFAULT_API_ORIGINS, pickApiOrigin } from './api-origin.js';
import { testScriptHeaders } from './test-script-headers.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Once a day: does DeFiMon know where Merkl pays? Usage: npm run check:merkl-coverage -- [--publish] [--no-wallets]
 * With --publish it opens, updates or closes one GitHub issue. Without it, the report is only printed.
 */
const publish = process.argv.includes('--publish'), today = Math.floor(Date.now() / 86_400_000);
const coverage = merklCoverage(await merklList.all()), wallets: CheckedWallet[] = [];
if (!coverage.totalUsd) throw new Error('Merkl’s list could not be read on any network.');

if (!process.argv.includes('--no-wallets')) {
  const base = await pickApiOrigin(process.env.MERKL_CHECK_API_BASE_URL, DEFAULT_API_ORIGINS);
  const read = async <T>(path: string) => {
    const response = await fetch(new URL(path, base), { headers: testScriptHeaders(), signal: AbortSignal.timeout(180_000), cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json() as Promise<T>;
  };
  for (const { address, network } of walletsOfDay(checks.wallets, today) as { address: string; network: NetworkId }[]) {
    // Read like the alert monitor: nothing is saved as a wallet check.
    try {
      const chain = networkNames[network], paid = await paidOn(dayBefore(Date.now()), address, chainNumbers[chain]);
      const [portfolio, rewards] = await Promise.all([read<Portfolio>(`/api/portfolio/${address}?chain=${network}&initiator=monitor`), read<MerklRewards>(`/api/rewards/${address}`)]);
      wallets.push(checkedWallet(portfolio, rewards, chain, paid));
    } catch { wallets.push({ address, chain: networkNames[network], foundUsd: null, found: 0, missed: [] }); }
  }
}

const text = coverageText(coverage, wallets);
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `### Merkl rewards that DeFiMon does not place\n\n${text}\n`);
if (publish) console.log('Issue:', await reportCoverage(coverage, text, { token: process.env.GITHUB_TOKEN ?? '', repository: process.env.GITHUB_REPOSITORY ?? 'Sberex/DeFiMon' }));
