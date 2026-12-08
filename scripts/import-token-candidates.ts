import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isAddress, parseAbi, type Address } from 'viem';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { parseTokenRegistry } from '../server/token-registry.js';
import { makeClient } from '../server/rpc.js';
import { createSavingsRateService } from '../server/savings-rates.js';
type Group = Record<string, any>;
export interface Candidate { name: string; symbol: string; _category: string; chainId: number; address: string; decimals: number; markets: any[] }
/** Exact chain/address identity takes precedence over a ticker or a stale configMatch note. */
export function mergeCandidates(original: Record<string, Group>, assets: Candidate[]) {
  parseTokenRegistry(original);
  const config = structuredClone(original), seen = new Map<string, string>(), records: any[] = [];
  for (const [group, entry] of Object.entries(config)) for (const [network, value] of Object.entries(entry)) if (!network.startsWith('_') && typeof value === 'string' && isAddress(value, { strict: false })) seen.set(`${network}:${value.toLowerCase()}`, group);
  for (const asset of assets) {
    if (asset.chainId !== 1 || !isAddress(asset.address, { strict: false }) || !asset.symbol?.trim() || !['Stablecoin', 'Savings stablecoin', 'Other'].includes(asset._category)) throw Error('Invalid Ethereum token candidate');
    const address = asset.address.toLowerCase(), key = `ethereum:${address}`, existing = seen.get(key);
    if (existing) { records.push({ name: asset.name, symbol: asset.symbol, address, group: existing, status: 'alreadyConfigured', category: config[existing]._category, requestedCategory: asset._category }); continue; }
    let group = asset.symbol;
    if (Object.hasOwn(config, group)) group = `${asset.symbol}#ethereum-${address.slice(2, 10)}`;
    if (Object.hasOwn(config, group)) throw Error('Unresolved token group collision');
    config[group] = { _category: asset._category, ethereum: address }; seen.set(key, group);
    records.push({ name: asset.name, symbol: asset.symbol, address, group, status: 'added', category: asset._category });
  }
  parseTokenRegistry(config);
  return { config, records };
}
async function run() {
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
  const originalText = await readFile('config/token-matches.json', 'utf8');
  const original = JSON.parse(originalText);
  const { assets } = JSON.parse(await readFile('analysis/token-candidates.json', 'utf8'));
  const manifest = JSON.parse(await readFile('analysis/token-candidate-rate-sources.json', 'utf8'));
  const { config, records } = mergeCandidates(original, assets);
  const client = makeClient('ethereum', process.env.ETHEREUM_ARCHIVE_RPC_URL || 'https://eth.drpc.org');
  if (await client.getChainId() !== 1) throw Error('Wrong candidate verification chain');
  const block = await client.getBlockNumber();
  const abi = parseAbi(['function name() view returns(string)', 'function symbol() view returns(string)', 'function decimals() view returns(uint8)']);
  const checks = await client.multicall({ contracts: assets.flatMap((a: Candidate) => ['name', 'symbol', 'decimals'].map(functionName => ({ address: a.address as Address, abi, functionName }))), blockNumber: block, allowFailure: true });
  assets.forEach((a: Candidate, i: number) => { const [name, symbol, decimals] = checks.slice(i * 3, i * 3 + 3); if (name.status !== 'success' || symbol.status !== 'success' || symbol.result !== a.symbol || decimals.status !== 'success' || decimals.result !== a.decimals) throw Error(`Candidate token metadata could not be verified: ${a.address}`); });
  const marketAbi = parseAbi(['function idToMarketParams(bytes32) view returns(address loanToken,address collateralToken,address oracle,address irm,uint256 lltv)']);
  const marketRows = assets.flatMap((asset: Candidate) => asset.markets.map(market => ({ asset, market })));
  const bindings = await client.multicall({ contracts: marketRows.map(({ market }: any) => ({ address: '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb' as Address, abi: marketAbi, functionName: 'idToMarketParams', args: [market.morphoMarketId] })), blockNumber: block, allowFailure: true });
  bindings.forEach((binding, i) => {
    const { asset, market } = marketRows[i], params = binding.status === 'success' ? binding.result as readonly string[] : null;
    if (!params || params[1].toLowerCase() !== asset.address.toLowerCase() || params[0].toLowerCase() !== market.loanAsset.address.toLowerCase() || params[2].toLowerCase() !== market.priceOracle.address.toLowerCase()) throw Error('Candidate market identity changed');
  });
  const feedAbi = parseAbi(['function BASE_FEED_1() view returns(address)', 'function BASE_FEED_2() view returns(address)']);
  for (const entry of manifest.assets) for (const source of entry.sources) {
    const feed = source.kind === 'chainlink' ? source.address : source.underlyingOracle?.address;
    if (!feed) continue;
    const asset = assets.find((a: Candidate) => a.address.toLowerCase() === entry.address.toLowerCase());
    let attributable = false;
    for (const market of asset.markets) {
      try {
        const [first, second] = await Promise.all(['BASE_FEED_1', 'BASE_FEED_2'].map(functionName => client.readContract({ address: market.priceOracle.address, abi: feedAbi, functionName: functionName as 'BASE_FEED_1', blockNumber: block })));
        if (first.toLowerCase() === feed.toLowerCase() && /^0x0{40}$/i.test(second)) attributable = true;
      } catch { /* Custom or composite market adapters are not flattened into a NAV source. */ }
    }
    if (!attributable) throw Error('NAV feed could not be bound to candidate collateral');
  }
  for (const record of records) {
    const entry = manifest.assets.find((a: any) => a.address.toLowerCase() === record.address);
    if (record.category === 'Savings stablecoin' && entry?.sources?.length) {
      const existing = config[record.group]._intrinsicOracles;
      if (existing && JSON.stringify(existing) !== JSON.stringify(entry.sources)) throw Error('Existing rate source differs; manual review required');
      config[record.group]._intrinsicOracles = entry.sources;
    }
  }
  const registry = parseTokenRegistry(config), service = createSavingsRateService({ clientFor: () => client, registry });
  const rates = [];
  for (const record of records.filter(r => r.category === 'Savings stablecoin')) {
    const entry = manifest.assets.find((a: any) => a.address.toLowerCase() === record.address);
    const quote = config[record.group]._intrinsicOracles?.length ? await service.quote(record.group, { network: 'ethereum' }) : null;
    if (quote && quote.apr === null) throw Error(`Configured source did not verify 30-day history: ${record.group}`);
    rates.push({ group: record.group, address: record.address, quote, reason: entry?.reason ?? null, oracleReferences: entry?.oracleReferences ?? [] });
  }
  const report = { importedAt: new Date().toISOString(), sourceFile: 'analysis/token-candidates.json', verifiedMetadataBlock: String(block), identityRule: 'Ethereum contract address, case-insensitive. Same-symbol different contracts remain distinct. Existing categories and other-chain deployments are preserved.', summary: { candidates: assets.length, added: records.filter(r => r.status === 'added').length, alreadyConfigured: records.filter(r => r.status === 'alreadyConfigured').length, savingsStablecoins: rates.length, verified30DaySources: rates.filter(r => r.quote?.apr !== null && r.quote).length, unresolved30DaySources: rates.filter(r => !r.quote).length }, assets: records, savingsRates: rates };
  const originalOrder = [...originalText.matchAll(/^  ("(?:[^"\\]|\\.)*"): \{/gm)].map(match => JSON.parse(match[1]) as string);
  const order = [...originalOrder, ...Object.keys(config).filter(key => !originalOrder.includes(key))];
  const serialized = '{\n' + order.map(key => (JSON.stringify(key) + ': ' + JSON.stringify(config[key], null, 2)).split('\n').map(line => '  ' + line).join('\n')).join(',\n') + '\n}\n';
  await writeFile('config/token-matches.json', serialized);
  await writeFile('analysis/token-candidates-import.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report.summary));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run().catch(() => { console.error('Candidate import failed identity or rate-history verification. No unverified configuration was written.'); process.exitCode = 1; });
