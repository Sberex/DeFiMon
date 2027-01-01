import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { OFFER_KEY } from './src/report-offer';
const executablePath = process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
export default defineConfig({
  testDir: './e2e', fullyParallel: true,
  // The popup about the report (src/ReportOffer.tsx) counts as seen, so that no test depends on today's date. Its own test starts without this.
  use: { storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:3001', localStorage: [{ name: OFFER_KEY, value: 'seen' }] }] }, baseURL: 'http://127.0.0.1:3001', launchOptions: { executablePath }, screenshot: 'only-on-failure' },
  webServer: { command: 'npm start', url: 'http://127.0.0.1:3001/api/health', reuseExistingServer: !process.env.CI, timeout: 30000, /** For e2e/wallet-sign-in.spec.ts only. The real key is never here. */ env: { SIGN_IN_SECRET: 'browser-tests-only' } },
});
