import 'dotenv/config';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { setTimeout as wait } from 'node:timers/promises';
import { privateStore, runCutoff } from '../server/prediction-markets/archive.js';
import { tooEarly, waitForDecision } from '../server/prediction-markets/schedule.js';
import { day, hour } from '../src/prediction-markets/shared.js';

if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
const store = privateStore();
// One run of .github/workflows/prediction-history.yml. Its log is public: print no file IDs.
if (process.argv.includes('--scheduled')) {
  try {
    if (tooEarly(Date.now())) console.log('Nothing is due before 02:15 UTC.');
    else {
      const ms = waitForDecision(Date.now());
      if (ms) console.log(`Waiting ${Math.ceil(ms / 60000)} min for the 03:00 UTC forecast.`);
      // A second later, so that no clock difference puts the forecast before its minute.
      if (ms) await wait(ms + 1000);
      const saved = await runCutoff(store);
      console.log(
        saved ? 'Forecasts and settled prices are saved.' : 'The first forecast is saved at 03:00 UTC tomorrow.',
      );
    }
    process.exit(0);
  } catch (error) {
    const text = error instanceof Error ? error.message : 'unknown error';
    console.error('Forecast history failed: ' + text.replace(/[\w-]{20,}/g, '[hidden]'));
    process.exit(1);
  }
}
const once = process.argv.includes('--once');
do {
  const now = Date.now(),
    at = Math.floor(now / day) * day + 3 * hour;
  if (!once && now < at) await wait(at - now);
  try {
    const id = await runCutoff(store);
    console.log(
      id
        ? 'Updated the private prediction archive. PREDICTION_MARKETS_RESULTS_ID=' + id
        : 'The first forecast is saved at the next 03:00 UTC.',
    );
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
