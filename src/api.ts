import { createApiFailover } from './api-failover';
// Only the public server origin belongs in VITE_* variables. Never provider keys.
export function publicApiBase(value = '') {
  const input = value.trim();
  if (!input) return '';
  const url = new URL(input);
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '') || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error('Use the public HTTPS server origin for VITE_API_BASE_URL.');
  return url.origin;
}
/** VITE_API_BASE_URL may list several servers, comma-separated: the first is preferred, the rest are fallbacks. */
export function publicApiBases(value = '') {
  return [...new Set(value.split(',').map(part => publicApiBase(part)).filter(Boolean))];
}
const failover = createApiFailover(publicApiBases(import.meta.env.VITE_API_BASE_URL), globalThis.fetch?.bind(globalThis), typeof localStorage === 'undefined' ? null : localStorage);
// Every fetch to a configured API server (including URLs built before a switch) fails over automatically.
if (failover.origins.length > 1 && typeof window !== 'undefined') window.fetch = failover.fetch;
const apiBase = () => failover.current();
export const liveApiMissing = import.meta.env.VITE_STATIC_HOSTING === 'true' && !apiBase();
export const liveApiMessage = 'Live wallet checks are not configured on this public page yet. You can explore the example dashboard below.';
export function apiUrl(path: string) {
  if (liveApiMissing) throw new Error(liveApiMessage);
  return `${apiBase()}${path}`;
}
/** Public JSON data files (wallet history, Cookbook, alerts, Telegram receipts) served by the API from Google Drive. */
export function monitorStatusUrl(kind: 'liquidity' | 'utilization', address: string) { return liveApiMissing ? '#' : `${apiBase()}/api/monitor-status/${kind}/${address}`; }
/**
 * Cookbook source. The public site (GitHub Pages) downloads analysis/cookbook.json straight from GitHub, so
 * Cookbook page views do not use the Render API's monthly bandwidth. Local and test servers use /api/cookbook.
 */
export const COOKBOOK_GITHUB_URL = 'https://raw.githubusercontent.com/Sberex/DeFiMon/main/analysis/cookbook.json';
export const cookbookFromGitHub = import.meta.env.VITE_STATIC_HOSTING === 'true';
