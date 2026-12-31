import { SITE } from '../src/site.js';
import type { RequestHandler } from 'express';
import { PROOF_HEADER } from './sign-in.js';
// Browsers on GitHub Pages need permission to read this public dashboard API.
// This does not authenticate clients; provider secrets always stay on the server.
export const apiCors: RequestHandler = (req, res, next) => {
  const origin = req.get('Origin');
  if (!origin) { next(); return; }
  res.vary('Origin');
  // Keep the deployed public domain working when an older Render setting lists only GitHub Pages.
  // FRONTEND_ORIGINS adds other explicitly allowed frontends; no wildcard is used.
  const allowed = [SITE, ...(process.env.FRONTEND_ORIGINS ?? '').split(',').map(v => v.trim()).filter(Boolean)];
  // Requests to the website hosted by this same server need no CORS permission.
  const ownOrigin = `${req.protocol}://${req.get('host')}`;
  if (!allowed.includes(origin) && origin !== ownOrigin) {
    res.status(403).json({ error: 'This website origin is not enabled on the server.' }); return;
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  // A signed-in request carries its session and its proof (server/sign-in.ts). No cookie is ever sent or allowed.
  res.setHeader('Access-Control-Allow-Headers', `Content-Type, Authorization, ${PROOF_HEADER}`);
  res.setHeader('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
  next();
};
