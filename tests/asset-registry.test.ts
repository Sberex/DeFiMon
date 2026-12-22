import { expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { networks } from '../server/networks.js';
import { networkOrder } from '../src/networks.js';
import { LIDO_WSTETH } from '../server/lido-rates.js';
import { ETHENA_ENA, ETHENA_USDE } from '../server/deployments/ethena.js';
import { SKY_USDS } from '../server/deployments/sky.js';
import { configuredTokenRegistry, configuredWalletTokens } from '../server/token-registry.js';

// The owner's rule (2026-12-23): every coin DeFiMon treats as an asset is in config/token-matches.json
// or in the Pendle registry. No other coin list may exist in the code. Tokens that only stand for a
// position in a supported protocol are exempt.
const configured = new Set(Object.values(configuredTokenRegistry).flatMap(token => Object.values(token.addresses)));
const pendle = new Set(readFileSync(new URL('../analysis/pendle-assets.json', import.meta.url), 'utf8').toLowerCase().match(/0x[\da-f]{40}/g));
const isAsset = (address: string) => configured.has(address.toLowerCase()) || pendle.has(address.toLowerCase());

const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(f => f.isDirectory() ? files(join(folder, f.name)) : /\.tsx?$/.test(f.name) ? [join(folder, f.name)] : []);
/** Every `{ address, symbol }` pair written in source code, in whatever order and layout. */
const coinsInCode = (source: string) => [...source.matchAll(/\{[^{}]*\}/g)].map(m => m[0]).filter(o => /symbol['"]?\s*:\s*['"`]/i.test(o))
  .flatMap(o => [...o.matchAll(/(\w+)['"]?\s*:\s*['"`](0x[\da-fA-F]{40})['"`]/g)].map(m => ({ field: m[1], address: m[2] })));

it('keeps every coin named in the code in token-matches.json or the Pendle registry', () => {
  // Contracts that pay or hold a coin, not coins themselves.
  const contracts = new Set(readFileSync(new URL('../server/deployments/sky.ts', import.meta.url), 'utf8').match(/address: '0x[\da-fA-F]{40}', label: 'Sky USDS/g)?.map(m => m.slice(10, 52)));
  expect(contracts.size).toBe(4);
  const missing = ['server', 'src'].flatMap(files).flatMap(file => coinsInCode(readFileSync(file, 'utf8')).filter(c => !/^0x0{40}$/.test(c.address) && !contracts.has(c.address) && !isAsset(c.address)).map(c => `${file}: ${c.address}`));
  expect(missing, 'Add these coins to config/token-matches.json').toEqual([]);
});
it('finds a coin list that is hidden in code', () => {
  expect(coinsInCode(`const list = [\n  { symbol: 'NEW',\n    address: '0x1111111111111111111111111111111111111111' },\n]`)).toEqual([{ field: 'address', address: '0x1111111111111111111111111111111111111111' }]);
  expect(coinsInCode(`{ "address": "0x1111111111111111111111111111111111111111", "symbol": "NEW" }`)).toHaveLength(1);
});
it('lists the coins that protocol readers count on, on every network', () => {
  for (const network of networkOrder) {
    const listed = new Set(configuredWalletTokens(network).map(t => t.address.toLowerCase()));
    // Arc's own currency is USDC, listed under its native address.
    if (!networks[network].nativeTokenAddress) expect(listed.has(networks[network].wrappedNative.toLowerCase()), `wrapped native coin of ${network}`).toBe(true);
    if (LIDO_WSTETH[network]) expect(configuredTokenRegistry.wstETH.addresses[network]).toBe(LIDO_WSTETH[network]);
  }
  for (const address of [ETHENA_ENA, ETHENA_USDE, SKY_USDS]) expect(isAsset(address)).toBe(true);
});
