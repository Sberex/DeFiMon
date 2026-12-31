import type { CookbookFile } from '../src/cookbook.js';
import { portfolioNetwork } from '../src/networks.js';
import { relabelled } from './risk-outlook.js';
/** Saved positions with today's risk limits (`riskLevels` in config/config.json). The same file when no label changes. */
export function withTodaysLabels(file: CookbookFile): CookbookFile {
  let changed = false;
  const wallets = file.wallets.map(w => ({ ...w, scopes: w.scopes.map(s => ({ ...s, positions: s.positions.map(p => { const position = relabelled(p.position, portfolioNetwork(s.chain)); if (position === p.position) return p; changed = true; return { ...p, position }; }) })) }));
  return changed ? { ...file, wallets } : file;
}
