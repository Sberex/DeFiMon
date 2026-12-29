import { Router, type Request, type Response } from 'express';
import { gzipSync } from 'node:zlib';
import config from '../../config/config.json' with { type: 'json' };
import { assets, missing, type Asset } from '../../src/prediction-markets/shared.js';
import { createSnapshotService } from './snapshot.js';
import { historyReader, reportReader } from './archive.js';
import { createSignsService } from './signs.js';

const enabled = () => process.env.VITE_PREDICTION_MARKETS_ENABLED !== 'false';
/** The only accepted query is one asset. */
function assetOf(req: Request): Asset | null {
  const asset = req.query.asset as Asset;
  const keys = [...new URL(req.originalUrl, 'https://local.invalid').searchParams.keys()];
  return assets.includes(asset) && keys.length === 1 && keys[0] === 'asset' ? asset : null;
}
function send(req: Request, res: Response, result: unknown) {
  res.vary('Accept-Encoding').type('application/json');
  if (req.acceptsEncodings('gzip', 'identity') === 'gzip') {
    res.set('Content-Encoding', 'gzip').send(gzipSync(JSON.stringify(result), { level: 2 }));
  } else res.json(result);
}
const wrongAsset = { error: 'Choose one asset, BTC or ETH.' };
export function predictionRouter(
  load = createSnapshotService(undefined, Date.now, reportReader()),
  history = historyReader(),
  signs = createSignsService(),
) {
  const api = Router();
  api.get('/', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!enabled()) return void res.sendStatus(404);
    const asset = assetOf(req);
    if (!asset) return void res.status(400).json(wrongAsset);
    const result = await load(asset).catch(() => missing(asset, Date.now()));
    if (result.status === 'unavailable') res.status(503).set('Retry-After', '60');
    send(req, res, result);
  });
  api.get('/history', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!enabled()) return void res.sendStatus(404);
    const asset = assetOf(req);
    if (!asset) return void res.status(400).json(wrongAsset);
    try {
      if (!history) throw Error('Google Drive is not set up');
      const result = await history(asset);
      // It changes twice a day. The browser keeps it, so reopening the page costs no traffic.
      if (result.status === 'ok')
        res.set('Cache-Control', 'public, max-age=' + config.predictionHistory.reuseMinutes * 60);
      send(req, res, result);
    } catch {
      res.status(503).set('Retry-After', '60').json({ error: 'Saved forecasts are unavailable.' });
    }
  });
  api.get('/signs', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!enabled()) return void res.sendStatus(404);
    if (Object.keys(req.query).length) return void res.status(400).json({ error: 'This address takes no settings.' });
    try {
      const result = await signs();
      // Reopening the page soon costs no traffic, and an incomplete answer is asked for again.
      const minutes = Object.values(result.facts).includes(null) ? 1 : config.outlookSigns.retryMinutes;
      res.set('Cache-Control', 'public, max-age=' + minutes * 60);
      send(req, res, result);
    } catch {
      res.status(503).set('Retry-After', '60').json({ error: 'The signs are unavailable.' });
    }
  });
  return api;
}
