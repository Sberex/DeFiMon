import { readdir, readFile, writeFile } from 'node:fs/promises';
import { compactPortfolio, compactRewards } from '../src/wallet-snapshot-compact.js';
/** Rewrites existing analysis/wallet-history/*.json snapshots in the compact format (version 2). Usage: npm run compact:wallet-history */
const dir = 'analysis/wallet-history';
let before = 0, after = 0, count = 0;
for (const name of (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.json')).sort()) {
  const path = `${dir}/${name}`, text = await readFile(path, 'utf8'), data = JSON.parse(text);
  const body = `${JSON.stringify({ ...data, version: data.version >= 3 || data.rewards?.opportunities ? 3 : 2, portfolio: compactPortfolio(data.portfolio), rewards: compactRewards(data.rewards ?? null) }, null, 2)}\n`;
  before += Buffer.byteLength(text); after += Buffer.byteLength(body); count++;
  if (body !== text) await writeFile(path, body);
}
console.log(`${count} wallet history files: ${before} → ${after} bytes`);
