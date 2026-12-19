import type { RequestHandler } from 'express';
// Browser hardening headers for every API response and for the copy of the website this server hosts.
// They change nothing for the dashboard: no script or style rules are set here, so pages render as before.
// - nosniff: browsers must not guess a file type (stops a JSON answer being run as a script or page).
// - frame-ancestors 'none' / X-Frame-Options: other sites cannot show DeFiMon inside a hidden frame (clickjacking),
//   which matters for the Morpho vault Deposit / Withdraw page that asks a wallet to sign.
// - no-referrer: wallet addresses in page URLs are not passed on to explorers and other linked sites.
// - HSTS: once seen over HTTPS, browsers use HTTPS only (Render serves HTTPS).
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
};
