import 'dotenv/config';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { setTimeout as wait } from 'node:timers/promises';
import { privateStore, runCutoff } from '../server/prediction-markets/archive.js';
import { day, hour } from '../src/prediction-markets/shared.js';

if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
const store = privateStore();
const once = process.argv.includes('--once');
do {
  const now = Date.now(),
    at = Math.floor(now / day) * day + 3 * hour;
  if (!once && now < at) await wait(at - now);
  try {
    const id = await runCutoff(store);
    console.log('Updated the private prediction archive. PREDICTION_MARKETS_RESULTS_ID=' + id);
  } catch (error) {
    if (once) throw error;
    console.error('Prediction archive check failed. Retrying in one minute.');
    await wait(60000);
    continue;
  }
  if (!once) {
    // Both EST and EDT noon candles have closed by 17:05 UTC.
    const settlementCheck = at + 14 * hour + 5 * 60000;
    const next = now < settlementCheck ? settlementCheck : at + day;
    await wait(Math.max(0, next - Date.now()));
  }
} while (!once);
