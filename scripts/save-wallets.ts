import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { isAddress } from 'viem';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { rememberWallets } from './remember-wallets.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Saves wallets found or used outside the project's own scripts (a message, a leaderboard, a one-off script) in the private
 * wallet history, and in test cases when they have enough positions.
 * Usage: npm run save:wallets -- 0xWallet [0xWallet …]
 * Without addresses: the wallets that a DeFiMon server on this computer has saved in analysis/wallet-history.json.
 */
const given = process.argv.slice(2);
if (given.some(a => !isAddress(a, { strict: false }))) { console.error('Usage: npm run save:wallets -- [0xWallet …]'); process.exit(1); }
const local = async () => { try { return (JSON.parse(await readFile('analysis/wallet-history.json', 'utf8')) as { wallets: { address: string }[] }).wallets.map(w => w.address); } catch { return []; } };
const wallets = given.length ? given : await local();
if (!wallets.length) console.error('No wallets to save.');
else if ((await rememberWallets(wallets)).failed) process.exitCode = 1;
