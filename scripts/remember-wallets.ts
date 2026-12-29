import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { getAddress, isAddress } from 'viem';
import type { Portfolio } from '../src/types.js';
import type { WalletHistoryResponse } from '../src/wallet-history.js';
import { DEFAULT_API_ORIGINS, pickApiOrigin } from './api-origin.js';
import { testScriptHeaders } from './test-script-headers.js';

/** Addresses this copy of the project has already sent, so a second run on the same wallet costs nothing. Ignored by Git. */
const SENT = '.tx-cache/remembered-wallets.json';
type Sent = Record<string, 'address' | 'checked'>;
interface Options { fetcher?: typeof fetch; origin?: URL; sentFile?: string; wait?: (ms: number) => Promise<unknown>; say?: (text: string) => void;
  /** For scans that read the wallets already: the live server then reads again only those that belong in test cases or Cookbook. */
  fullCheck?: (address: string) => boolean }

/**
 * Owner's rule (29 Dec 2026): every wallet a script or a test works with is saved in the private wallet history, and in
 * test cases when it has enough positions of one kind, and its positions in the public Cookbook when they qualify. A script on your own computer has no access to those files, so the
 * live server reads each wallet once and saves it. It leaves out the wallets in its PRIVATE_WALLETS setting.
 * Never fails the script that calls it, and prints counts only, on the error stream, so JSON output stays clean.
 */
export async function rememberWallets(wallets: readonly unknown[], options: Options = {}): Promise<{ saved: number; failed: number }> {
  const { fetcher = fetch, sentFile = SENT, wait = (ms: number) => new Promise(done => setTimeout(done, ms)), say = (text: string) => console.error(text) } = options;
  const sent: Sent = await readFile(sentFile, 'utf8').then(text => JSON.parse(text) as Sent).catch(() => ({}));
  const full = (address: string) => options.fullCheck?.(address) ?? true;
  const todo = [...new Set(wallets.filter((w): w is string => typeof w === 'string' && isAddress(w, { strict: false }) && !/^0x0{40}$/i.test(w)).map(w => w.toLowerCase()))]
    .filter(a => sent[a] !== 'checked' && !(sent[a] === 'address' && !full(a)));
  if (!todo.length) return { saved: 0, failed: 0 };
  let saved = 0;
  try {
    const origin = options.origin ?? await pickApiOrigin(process.env.WALLET_HISTORY_API_BASE_URL, DEFAULT_API_ORIGINS, fetcher);
    say(`Saving ${todo.length} wallet${todo.length === 1 ? '' : 's'} in wallet history on the live server. One full check takes up to a minute.`);
    // One at a time: the live server is small.
    for (const address of todo) {
      const path = full(address) ? `/api/portfolio/${getAddress(address)}?chain=all` : `/api/wallet-history/${getAddress(address)}`;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await wait(15_000);
        const response = await fetcher(new URL(path, origin), { headers: testScriptHeaders(), signal: AbortSignal.timeout(180_000), cache: 'no-store' }).catch(() => null);
        // Refused, not busy: asking again would not help.
        if (response?.status === 400) break;
        if (!response?.ok) continue;
        const body = await response.json().catch(() => null) as (Portfolio & { walletHistory?: WalletHistoryResponse }) | WalletHistoryResponse | null;
        const persistence = body && ('persistence' in body ? body.persistence : body.walletHistory?.persistence);
        if (!persistence?.synced || response.headers.get('x-test-cases-save') || response.headers.get('x-cookbook-save')) continue;
        sent[address] = full(address) ? 'checked' : 'address'; saved++;
        await mkdir(dirname(sentFile), { recursive: true });
        await writeFile(sentFile, `${JSON.stringify(sent)}\n`);
        break;
      }
    }
  } catch { /* No server answered. Said below. */ }
  const failed = todo.length - saved;
  say(failed ? `${failed} of ${todo.length} wallets could NOT be saved. Run it again, or: npm run save:wallets -- 0xWallet …` : `Saved ${saved} of ${todo.length}.`);
  return { saved, failed };
}
