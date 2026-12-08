import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isAddress } from 'viem';
import { bob } from 'viem/chains';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
type Config = Record<string, Record<string, any>>;
type Deployment = { group: string; network: string; address: string; provider: string; assetId: string; sourceUrl: string };
const validAddress = (v: unknown): v is string => typeof v === 'string' && isAddress(v, { strict: false }) && !/^0x(?:0{40}|e{40})$/i.test(v);
const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
const testnet = (v: string) => /testnet|devnet|sepolia|localhost/i.test(v);
/** Never overwrite an existing mapping or assign the same chain/contract to two groups. */
export function mergeCandidateDeployments(original: Config, observations: Deployment[]) {
  const config = structuredClone(original), occupied = new Map<string, string>();
  for (const [group, token] of Object.entries(config)) for (const [network, address] of Object.entries(token)) if (!network.startsWith('_') && network !== 'Safety Score') {
    if (!validAddress(address)) throw Error('Invalid existing contract');
    const key = `${network}:${address.toLowerCase()}`;
    if (occupied.has(key)) throw Error('Duplicate existing chain/contract');
    occupied.set(key, group);
  }
  const grouped = new Map<string, Deployment[]>();
  for (const item of observations) {
    if (!Object.hasOwn(config, item.group) || !validAddress(item.address) || !item.network) throw Error('Invalid provider deployment');
    const key = `${item.group}:${item.network}`, rows = grouped.get(key) ?? [];
    rows.push({ ...item, address: item.address.toLowerCase() }); grouped.set(key, rows);
  }
  const additions: any[] = [], conflicts: any[] = [], existing: any[] = [];
  for (const rows of grouped.values()) {
    const { group, network } = rows[0], addresses = [...new Set(rows.map(r => r.address))];
    if (network === 'ethereum') continue;
    const old = config[group][network];
    if (old) {
      if (addresses.some(a => a !== old.toLowerCase())) conflicts.push({ group, network, kept: old, providerAddresses: addresses, reason: 'Existing mapping preserved', sources: rows });
      else existing.push({ group, network, address: old, sources: rows });
      continue;
    }
    if (addresses.length !== 1) { conflicts.push({ group, network, providerAddresses: addresses, reason: 'Providers or listings disagree on the same-chain contract', sources: rows }); continue; }
    const address = addresses[0], owner = occupied.get(`${network}:${address}`);
    if (owner && owner !== group) { conflicts.push({ group, network, address, existingGroup: owner, reason: 'Contract already belongs to another configured group', sources: rows }); continue; }
    config[group][network] = address; occupied.set(`${network}:${address}`, group);
    additions.push({ group, network, address, sources: rows });
  }
  return { config, additions, conflicts, existing };
}
export function matchedProviderListings(address: string, coins: any[], details: any[]) {
  return {
    cg: coins.filter(c => c.platforms?.ethereum?.toLowerCase() === address.toLowerCase()),
    cmc: details.filter(c => c.platforms?.some((p: any) => p.contractChainId === 1 && p.contractAddress?.toLowerCase() === address.toLowerCase())),
  };
}
async function run() {
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
  const checkedAt = new Date().toISOString();
  async function get(url: string): Promise<any> {
    const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(40000) });
    if (!response.ok) throw Error('Public metadata request failed'); return response.json();
  }
  const configText = await readFile('config/token-matches.json', 'utf8'), original: Config = JSON.parse(configText);
  const originalChains = JSON.parse(await readFile('config/evm-chains.json', 'utf8')), chains = structuredClone(originalChains);
  const targets = JSON.parse(await readFile('analysis/token-candidates-import.json', 'utf8')).assets.filter((a: any) => a.status === 'added');
  if (targets.length !== 52 || new Set(targets.map((a: any) => a.address.toLowerCase())).size !== 52) throw Error('Expected the original 52 distinct added Ethereum contracts');
  const [coins, platforms, cmcMap, chainRows] = await Promise.all([
    get('https://api.coingecko.com/api/v3/coins/list?include_platform=true'), get('https://api.coingecko.com/api/v3/asset_platforms'),
    get('https://api.coinmarketcap.com/data-api/v3/map/all?listing_status=active'), get('https://chainid.network/chains.json'),
  ]);
  if (!Array.isArray(coins) || coins.length < 1000 || !Array.isArray(platforms) || !Array.isArray(chainRows) || !Array.isArray(cmcMap.data?.cryptoCurrencyMap) || cmcMap.data.cryptoCurrencyMap.length < 100 || String(cmcMap.status?.error_code) !== '0') throw Error('Incomplete provider catalogs');
  const symbols = new Set(targets.map((t: any) => norm(t.symbol))), names = new Set(targets.map((t: any) => norm(t.name))), ethAddresses = new Set(targets.map((t: any) => t.address.toLowerCase()));
  const cmcCandidates = cmcMap.data.cryptoCurrencyMap.filter((r: any) => symbols.has(norm(r.symbol)) || names.has(norm(r.name)) || ethAddresses.has(r.platform?.token_address?.toLowerCase()));
  const details: any[] = [];
  for (let start = 0; start < cmcCandidates.length; start += 4) {
    const rows = await Promise.all(cmcCandidates.slice(start, start + 4).map(async (row: any) => {
      const response = await get(`https://api.coinmarketcap.com/data-api/v3/cryptocurrency/detail?id=${row.id}`);
      if (response.data?.id !== row.id || String(response.status?.error_code) !== '0') throw Error('CMC detail identity mismatch');
      return response.data;
    })); details.push(...rows);
  }
  const excluded: any[] = [], badIds = new Set(chainRows.filter((r: any) => testnet(r.name)).map((r: any) => r.chainId));
  const byId = new Map<number, string>(Object.entries(chains).map(([key, value]: any) => [value.chainId, key]));
  function networkFor(platform: string, chainId: unknown, provider: string): string | null {
    if (testnet(platform) || (typeof chainId === 'number' && badIds.has(chainId))) return null;
    let id = typeof chainId === 'number' && chainId > 0 ? chainId : undefined;
    if (!id) {
      const matches = platforms.filter((p: any) => (norm(p.id) === norm(platform) || norm(p.name) === norm(platform)) && typeof p.chain_identifier === 'number' && p.chain_identifier > 0);
      const ids = [...new Set<number>(matches.map((p: any) => p.chain_identifier))];
      if (ids.length === 1) id = ids[0];
    }
    // CoinGecko omits BOB's chain ID. Verify its explicit alias against both independent mainnet registries.
    if (!id && platform === 'bob-network' && provider === 'CoinGecko') {
      const independent = chainRows.find((r: any) => r.chainId === bob.id && r.name === bob.name && !testnet(r.name));
      if (independent && bob.id === 60808 && !bob.testnet) {
        id = bob.id; const key = byId.get(id) ?? 'bob-network';
        if (!chains[key]) chains[key] = { chainId: id, name: bob.name };
        byId.set(id, key);
      }
    }
    return id && !badIds.has(id) ? byId.get(id) ?? null : null;
  }
  const observations: Deployment[] = [], coverage: any[] = [];
  for (const target of targets) {
    if (original[target.group]?.ethereum?.toLowerCase() !== target.address.toLowerCase()) throw Error('Target config identity changed');
    const { cg, cmc } = matchedProviderListings(target.address, coins, details);
    coverage.push({ group: target.group, ethereumAddress: target.address, coinGecko: cg.map((c: any) => ({ id: c.id, name: c.name, url: `https://www.coingecko.com/en/coins/${c.id}` })), coinMarketCap: cmc.map((c: any) => ({ id: c.id, name: c.name, url: `https://coinmarketcap.com/currencies/${c.slug}/` })), result: cg.length || cmc.length ? 'Exact Ethereum contract matched' : 'No exact Ethereum-contract listing found in the public catalog checks' });
    for (const coin of cg) for (const [platform, address] of Object.entries(coin.platforms)) {
      const metadata = platforms.find((p: any) => p.id === platform), network = validAddress(address) ? networkFor(platform, metadata?.chain_identifier, 'CoinGecko') : null;
      if (!network) { if (address) excluded.push({ group: target.group, provider: 'CoinGecko', assetId: coin.id, platform, address, reason: 'Not a verified nonzero EVM mainnet contract and chain ID' }); continue; }
      observations.push({ group: target.group, network, address: address as string, provider: 'CoinGecko', assetId: coin.id, sourceUrl: `https://www.coingecko.com/en/coins/${coin.id}` });
    }
    for (const coin of cmc) for (const row of coin.platforms) {
      const network = validAddress(row.contractAddress) ? networkFor(row.contractPlatform, row.contractChainId, 'CoinMarketCap') : null;
      if (!network) { excluded.push({ group: target.group, provider: 'CoinMarketCap', assetId: String(coin.id), platform: row.contractPlatform, chainId: row.contractChainId, address: row.contractAddress, reason: 'Not a verified nonzero EVM mainnet contract and chain ID; testnets excluded' }); continue; }
      observations.push({ group: target.group, network, address: row.contractAddress, provider: 'CoinMarketCap', assetId: String(coin.id), sourceUrl: `https://coinmarketcap.com/currencies/${coin.slug}/` });
    }
  }
  const merged = mergeCandidateDeployments(original, observations);
  const report = { checkedAt, scope: 'Only the 52 assets added by analysis/token-candidates-import.json. Listing identities require the exact original Ethereum contract; names and symbols only select CMC records for subsequent contract verification.', sources: { coinGeckoList: 'https://api.coingecko.com/api/v3/coins/list?include_platform=true', coinGeckoPlatforms: 'https://api.coingecko.com/api/v3/asset_platforms', coinMarketCapMap: 'https://api.coinmarketcap.com/data-api/v3/map/all?listing_status=active', coinMarketCapDetail: 'https://api.coinmarketcap.com/data-api/v3/cryptocurrency/detail?id={id}', independentChainRegistry: 'https://chainid.network/chains.json', bobChainEvidence: 'https://github.com/wevm/viem/blob/main/src/chains/definitions/bob.ts' }, summary: { assetsChecked: targets.length, coinGeckoListingsScanned: coins.length, coinMarketCapCatalogEntriesScanned: cmcMap.data.cryptoCurrencyMap.length, coinMarketCapDetailsChecked: details.length, assetsWithMatchedListing: coverage.filter(r => r.coinGecko.length || r.coinMarketCap.length).length, assetsExpanded: new Set(merged.additions.map(a => a.group)).size, addressesAdded: merged.additions.length, networksAddedToAssets: new Set(merged.additions.map(a => a.network)).size, conflictsSkipped: merged.conflicts.length, excludedPlatformRecords: excluded.length }, coverage, additions: merged.additions, conflicts: merged.conflicts, alreadyConfigured: merged.existing, excluded, newNetworkDefinitions: Object.fromEntries(Object.entries(chains).filter(([key]) => !Object.hasOwn(originalChains, key))), notes: ['Addresses are public provider metadata, not a claim of on-chain balance or redemption verification on every chain.', 'Existing categories, Ethereum addresses and intrinsic-rate source configuration are preserved.', 'Contracts already assigned to another configured group are not duplicated. Same-chain provider conflicts are skipped.', 'Networks recorded in token-matches need not be enabled for Wallet Overview protocol discovery.', 'Provider-supplied RPC URLs are ignored. Non-EVM addresses, testnets and unverifiable chain IDs are excluded.'] };
  const order = [...configText.matchAll(/^  ("(?:[^"\\]|\\.)*"): \{/gm)].map(match => JSON.parse(match[1]) as string);
  const serialized = '{\n' + order.map(key => (JSON.stringify(key) + ': ' + JSON.stringify(merged.config[key], null, 2)).split('\n').map(line => '  ' + line).join('\n')).join(',\n') + '\n}\n';
  await writeFile('config/evm-chains.json', JSON.stringify(chains, null, 2) + '\n');
  await writeFile('config/token-matches.json', serialized);
  await writeFile('analysis/token-candidates-crosschain.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report.summary));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run().catch(() => { console.error('Cross-chain metadata verification failed. Retry the public provider check; no provider credentials or raw errors are printed.'); process.exitCode = 1; });
