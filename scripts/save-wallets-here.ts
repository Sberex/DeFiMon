import { rememberWallets } from './remember-wallets.js';
/**
 * Runs inside the workflow "Save test wallets", next to a DeFiMon server on the same machine
 * (WALLET_HISTORY_API_BASE_URL). FULL_WALLETS are read and saved, SEEN_WALLETS only have their address saved.
 */
const list = (text = '') => text.split(/[\s,]+/).filter(Boolean).map(a => a.toLowerCase());
const full = list(process.env.FULL_WALLETS), seen = list(process.env.SEEN_WALLETS);
if (!process.env.WALLET_HISTORY_API_BASE_URL) throw new Error('Set WALLET_HISTORY_API_BASE_URL to the server on this machine.');
if (!full.length && !seen.length) throw new Error('No wallets were given.');
if ((await rememberWallets([...full, ...seen], { fullCheck: a => full.includes(a) })).failed) process.exitCode = 1;
