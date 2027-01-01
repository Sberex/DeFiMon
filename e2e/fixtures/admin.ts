import { readFileSync } from 'node:fs';
import type { AdminService, AdminSettings, AdminUsage, AdminWallets } from '../../src/admin';
import { emptyDay, type Counts } from '../../src/usage';
// Invented figures for the admin page: no real wallet, and no real count.
const DAY = 86_400_000, NOW = Date.parse('2027-03-20T14:30:00Z'), iso = (daysAgo: number, hour = 9) => new Date(Date.parse('2027-03-20T00:00:00Z') - daysAgo * DAY + hour * 3_600_000).toISOString();
/** Always the same "chance", so that every run sees the same page. */
const wave = (i: number, k: number) => Math.abs(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1, some = (i: number, all: Record<string, number>): Counts => Object.fromEntries(Object.entries(all).map(([name, n], k) => [name, Math.round(n * (0.4 + 1.2 * wave(i, k)))]));
export const adminUsage: AdminUsage = { at: new Date(NOW).toISOString(), saved: true, days: Array.from({ length: 180 }, (_, n) => {
  const i = 179 - n, d = emptyDay(); if (i > 75) return { day: iso(i).slice(0, 10), counts: null };
  Object.assign(d, { visits: Math.round(14 + 20 * wave(i, 9)), checks: some(i, { web: 12, claude: 4, 'claude-test-script': 2 }), wallets: some(i, { web: 9, claude: 3 }), back: some(i, { web: 3, claude: 1 }), from: some(i, { 'Typed in, or not said': 11, 'google.com': 4, 't.co': 3, 'claude.ai': 2, 'github.com': 1 }), pages: some(i, { simple: 16, overview: 9, recommendations: 5, history: 4, alerts: 2, 'prediction-markets': 2, savings: 1, marketoutlook: 1, risk: 1 }),
    used: some(i, { 'Wallet check': 14, 'Merkl rewards': 13, Recommendations: 4, History: 4, 'Plugin: wallet': 3, 'Plugin: better rates': 1, 'Can you get out today?': 3, 'Sign-in with a wallet': 1 }), busy: some(i, { Recommendations: 0.9 }), failed: some(i, { 'Merkl rewards': 0.4 }), left: some(i, { 'Wallet check': 0.9, Recommendations: 0.8 }), found: some(i, { 'Aave v3 · Ethereum': 5, 'Morpho · Base': 3, 'Aave v3 · Arbitrum': 2, 'Uniswap v3 · Base': 2, 'Euler · Ethereum': 1 }), gaps: some(i, { 'Morpho · Base': 1, 'Uniswap v4 · Ethereum': 0.6 }) });
  for (const [name, n] of Object.entries(d.used)) if (n) { const average = { 'Wallet check': 17, Recommendations: 36, 'Plugin: better rates': 22 }[name] ?? 1.2; d.time[name] = [n, Math.round(n * average * 10) / 10, Math.round(average * 2.4 * 10) / 10]; }
  return { day: iso(i).slice(0, 10), counts: d };
}) };
const address = (i: number) => `0x${Array.from({ length: 20 }, (_, k) => Math.floor(wave(i, k + 20) * 256).toString(16).padStart(2, '0')).join('')}`, people = ['web', 'web', 'web', 'claude', 'marketoutlook', 'web', 'chatgpt'] as const;
export const adminWallets: AdminWallets = { at: new Date(NOW).toISOString(), storage: { mode: 'drive', synced: true }, wallets: Array.from({ length: 260 }, (_, i) => {
  const first = Math.floor(wave(i, 3) ** 1.6 * 78), from = i % 4 === 3 ? 'claude-test-script' as const : people[i % people.length]!, last = Math.floor(first * wave(i, 5));
  if (i >= 200) return { address: address(i), lastCheckedAt: iso(100 + i - 200) };
  return { address: address(i), lastCheckedAt: iso(last, 15), firstSeen: { at: iso(first), from }, checkedFrom: { [from]: iso(last, 15), ...(i % 9 === 0 ? { claude: iso(last, 11) } : {}) }, ...(i % 23 === 0 ? { history: true as const } : {}), ...(i % 31 === 0 ? { alerts: true as const } : {}) };
}) };
export const adminService: AdminService = { at: new Date(NOW).toISOString(), startedAt: iso(0, 6), version: 'abc1234', memoryMb: 312, nodes: 'backup', storage: true, canSaveSettings: true, alerts: { lastRunAt: iso(0, 14), sent: 41, failed: 1, lastSentAt: iso(1, 8) },
  jobs: ([['Publish the website', 'After every change, with all tests', 'ok'], ['Telegram alerts', 'Every 5 minutes', 'running'], ['Rebuild History', 'Every day, with three checks', 'failed'], ['Market archive', 'Every day', 'late'], ['Price forecasts', 'Every day', 'ok'], ['List of Morpho vaults', 'Every day', 'unknown']] as const).map(([name, about, state], i) => ({ name, about, state, url: 'https://github.com/Sberex/DeFiMon/actions', at: state === 'unknown' ? null : iso(i % 3, 7 + i) })) };
export const adminSettings = (): AdminSettings => ({ settings: JSON.parse(readFileSync(new URL('../../config/config.json', import.meta.url), 'utf8')), version: 'one', waiting: [], canSave: true, log: [{ at: iso(2, 10), text: 'Settings: server.portfolioReadsAtOnce', url: 'https://github.com/Sberex/DeFiMon/commit/1' }, { at: iso(9, 16), text: 'Loan risk limits for each kind of loan (#261)', url: 'https://github.com/Sberex/DeFiMon/commit/2' }] });
