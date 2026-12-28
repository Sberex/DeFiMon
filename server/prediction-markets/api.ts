import { Router } from 'express';
import { gzipSync } from 'node:zlib';
import { assets, missing, type Asset } from '../../src/prediction-markets/shared.js';
import { createSnapshotService } from './snapshot.js';
import { reportReader } from './archive.js';

export function predictionRouter(load = createSnapshotService(undefined, Date.now, reportReader())) {
  const api = Router();
  api.get('/', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (process.env.VITE_PREDICTION_MARKETS_ENABLED === 'false') return void res.sendStatus(404);
    const asset = req.query.asset as Asset;
    const keys = [...new URL(req.originalUrl, 'https://local.invalid').searchParams.keys()];
    if (!assets.includes(asset) || keys.length !== 1 || keys[0] !== 'asset') {
      return void res.status(400).json({ error: 'Choose one asset, BTC or ETH.' });
    }
    const result = await load(asset).catch(() => missing(asset, Date.now()));
    if (result.status === 'unavailable') res.status(503).set('Retry-After', '60');
    res.vary('Accept-Encoding').type('application/json');
    if (req.acceptsEncodings('gzip', 'identity') === 'gzip') {
      res.set('Content-Encoding', 'gzip').send(gzipSync(JSON.stringify(result), { level: 2 }));
    } else res.json(result);
  });
  return api;
}
