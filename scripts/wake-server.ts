import { jobHeaders } from '../server/sign-in.js';
import { apiOrigins, DEFAULT_API_ORIGINS } from './api-origin.js';
/**
 * Keeps the website's server awake: a free Render server sleeps after 15 minutes without a request, and the next visitor waits about
 * a minute. It also asks whether that server knows the key of our own jobs (docs/operations/wallet-sign-in.md). Without it the daily
 * History rebuild can't read a private wallet. Costs about 1 KB. SERVERS: the servers, the preferred one first.
 */
const headers = jobHeaders();
for (const origin of apiOrigins(process.env.SERVERS, DEFAULT_API_ORIGINS)) {
  const health = await fetch(new URL('/api/health', origin), { headers, signal: AbortSignal.timeout(90_000), cache: 'no-store' }).then(async r => r.ok ? await r.json() as { jobKey?: boolean } : null).catch(() => null);
  if (!health) { console.log(`${new URL(origin).hostname} did not answer.`); continue; }
  console.log(`${new URL(origin).hostname} is awake.`);
  if (health.jobKey === true) console.log('It accepts the key of our own jobs.');
  else if (health.jobKey === false) console.log('::warning::The website’s server refuses the key of our own jobs. GDRIVE_REFRESH_TOKEN on Render and in the GitHub secrets differ, so the daily History rebuild can’t read private wallets.');
  break;
}
