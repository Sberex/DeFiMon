import type express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import config from '../config/config.json' with { type: 'json' };
import { MARKET_REPORT, type ReportLink } from '../src/market-report.js';
import { createDriveClient, driveCredentials } from './google-drive.js';
import type { SignIn } from './sign-in.js';
/**
 * The report of /marketoutlook (docs/website/market-outlook.md): a signed-in wallet gets a link that works for a limited time. The link
 * holds no wallet address. The file is read from Google Drive once and kept in memory.
 */
export const REPORTS_FOLDER = 'DeFiMon reports';
export type ReportReader = () => Promise<Buffer>;
export const isPdf = (data: Uint8Array) => Buffer.from(data.subarray(0, 5)).toString('latin1') === '%PDF-';

export function reportFromDrive(now: () => number = Date.now): ReportReader {
  let kept: { until: number; file: Promise<Buffer> } | null = null;
  async function read() {
    const credentials = driveCredentials(); if (!credentials) throw new Error('Google Drive is not set up.');
    const drive = createDriveClient(credentials, fetch, REPORTS_FOLDER), found = await drive.peek(MARKET_REPORT.file); if (!found) throw new Error('The report is not in Google Drive.');
    const file = Buffer.from(await drive.downloadBytes(found.id)); if (!isPdf(file)) throw new Error('The report is not a PDF.');
    return file;
  }
  return () => {
    if (kept && kept.until > now()) return kept.file;
    const entry = { until: now() + config.marketReport.keepHours * 3_600_000, file: read() }; kept = entry;
    entry.file.catch(() => { if (kept === entry) kept = null; });
    return entry.file;
  };
}

/** `arrived`: a wallet came from the page. Who may ask for the link is checked before this, like for every route with a wallet in its path. */
export function marketReportRoutes(app: express.Express, signIn: SignIn, read: ReportReader, arrived: (req: express.Request, address: string) => void) {
  const unavailable = (res: express.Response) => { console.warn('The market report could not be read.'); res.status(503).json({ error: 'The report can’t be downloaded right now. Try again in a few minutes.' }); };
  app.get('/api/market-report/:address', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); arrived(req, req.params.address);
    // Read first, so that the download starts at once and a failure is shown on the page.
    try { await read(); const link: ReportLink = { path: `/api/market-report-file/${signIn.reportTicket()}` }; res.json(link); } catch { unavailable(res); }
  });
  const limit = rateLimit({ windowMs: 3_600_000, limit: config.marketReport.downloadsPerHour, standardHeaders: true, legacyHeaders: false, keyGenerator: req => ipKeyGenerator(req.get('CF-Connecting-IP') ?? req.ip ?? 'unknown'), message: { error: 'Too many downloads. Try again in an hour.' } });
  app.get('/api/market-report-file/:ticket', limit, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!signIn.opensReport(req.params.ticket)) { res.status(401).json({ error: 'This download link is no longer valid. Get a new one on app.sberex.com/marketoutlook.' }); return; }
    try { const file = await read(); res.attachment(MARKET_REPORT.file).type('application/pdf').send(file); } catch { unavailable(res); }
  });
}
