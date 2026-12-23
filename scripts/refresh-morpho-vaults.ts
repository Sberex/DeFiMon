import 'dotenv/config';
import { rename, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { getAddress, parseAbi, parseAbiItem, type Address } from 'viem';
import { networkOrder } from '../src/networks.js';
import type { NetworkId } from '../src/types.js';
import { morphoVaultAbi } from '../server/abis/morpho.js';
import { morphoV2Factories } from '../server/morpho-factories.js';
import { MORPHO_VAULTS_PATH, readVaultFile, roleDigest, type MorphoVaultFile, type MorphoVaultRow } from '../server/morpho-vault-list.js';
import { networks } from '../server/networks.js';
import { makeClient, type ChainClient } from '../server/rpc.js';
import { txHistoryChain } from '../server/tx-history/chains.js';
/**
 * Keeps analysis/morpho-vaults.json complete: adds the vaults created since the last run (from the factories' own
 * events) and reads every vault's current owner and curator. Morpho's API no longer lists most vaults.
 * A network that cannot be read keeps its earlier list and block, so the next run continues where this one stopped.
 */
// morpho-org/metamorpho src/libraries/EventsLib.sol and morpho-org/vault-v2 src/VaultV2Factory.sol.
const createdV1 = parseAbiItem('event CreateMetaMorpho(address indexed metaMorpho, address indexed caller, address initialOwner, uint256 initialTimelock, address indexed asset, string name, string symbol, bytes32 salt)');
const createdV2 = parseAbiItem('event CreateVaultV2(address indexed owner, address indexed asset, bytes32 salt, address indexed newVaultV2)');
const nameAbi = parseAbi(['function name() view returns (string)']);
type Entry = NonNullable<MorphoVaultFile['networks'][NetworkId]>;
export const serializeVaults = (file: MorphoVaultFile) => `{\n"schemaVersion":1,\n"updatedAt":${JSON.stringify(file.updatedAt)},\n"networks":{\n${Object.entries(file.networks).map(([network, entry]) => `${JSON.stringify(network)}:{"block":${JSON.stringify(entry!.block)},"vaults":[\n${entry!.vaults.map(v => JSON.stringify(v)).join(',\n')}\n]}`).join(',\n')}\n}}\n`;
export async function findNewVaults(logs: ChainClient, entry: Entry, v2Factory: Address | undefined, head: bigint, range: bigint, deadline: number, wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))): Promise<{ block: bigint; vaults: MorphoVaultRow[] }> {
  const v1 = [...new Set(entry.vaults.filter(v => v.version === 1).map(v => v.factory))], factories = [...v1, ...(v2Factory ? [v2Factory] : [])];
  const known = new Set(entry.vaults.map(v => v.address.toLowerCase())), vaults: MorphoVaultRow[] = [];
  let block = BigInt(entry.block), size = range, failures = 0;
  while (block < head && Date.now() < deadline) {
    const toBlock = block + size < head ? block + size : head;
    const batch = await logs.getLogs({ address: factories, events: [createdV1, createdV2], fromBlock: block + 1n, toBlock, strict: true }).catch(() => null);
    if (!batch) {
      // Public providers limit both the range and the pace: ask for less after a pause, and stop after five refusals in a row.
      if (++failures === 5) break;
      size = size > 200n ? size / 2n : 99n;
      await wait(failures * 3000);
      continue;
    }
    failures = 0;
    for (const log of batch) {
      // The factory decides the version: another contract's event cannot add a vault.
      const factory = getAddress(log.address), first = log.eventName === 'CreateMetaMorpho';
      if (first ? !v1.includes(factory) : factory !== v2Factory) continue;
      const address = getAddress(first ? log.args.metaMorpho : log.args.newVaultV2);
      if (known.has(address.toLowerCase())) continue;
      known.add(address.toLowerCase());
      vaults.push({ address, version: first ? 1 : 2, name: first && log.args.name ? log.args.name.slice(0, 256) : address, asset: getAddress(log.args.asset), factory, owner: roleDigest(first ? log.args.initialOwner : log.args.owner), curator: null, creator: first ? roleDigest(log.args.caller) : null });
    }
    block = toBlock;
  }
  return { block, vaults };
}
/** Current name, owner and curator. A failed read keeps the value already saved. */
export async function readRoles(client: ChainClient, vaults: MorphoVaultRow[]): Promise<MorphoVaultRow[]> {
  const out: MorphoVaultRow[] = [];
  for (let start = 0; start < vaults.length; start += 150) {
    const part = vaults.slice(start, start + 150);
    const rows = await client.multicall({ allowFailure: true, batchSize: 8192, contracts: part.flatMap(v => [
      { address: v.address, abi: morphoVaultAbi, functionName: 'owner' }, { address: v.address, abi: morphoVaultAbi, functionName: 'curator' }, { address: v.address, abi: nameAbi, functionName: 'name' },
    ] as const) });
    part.forEach((v, i) => {
      const [owner, curator, name] = rows.slice(i * 3, i * 3 + 3).map(r => r.status === 'success' ? r.result : undefined) as (string | undefined)[];
      out.push({ ...v, owner: owner === undefined ? v.owner : roleDigest(owner), curator: curator === undefined ? v.curator : roleDigest(curator), name: name ? name.slice(0, 256) : v.name });
    });
  }
  return out;
}
// Base makes 432,000 blocks a day and its own node refuses that many small requests; PublicNode read 50,000 at once (checked 2026-12-23).
const publicLogs: Partial<Record<NetworkId, { url: string; range: string }>> = { base: { url: 'https://base-rpc.publicnode.com', range: '50000' } };
async function refresh(network: NetworkId, entry: Entry): Promise<{ entry: Entry; failed: boolean }> {
  try {
    // Public log providers take wide block ranges; a free Alchemy key reads only 10 blocks at a time.
    const name = network.toUpperCase(), override = process.env[`${name}_LOGS_RPC_URL`] || publicLogs[network]?.url;
    const settings = txHistoryChain(network, { [`${name}_LOGS_RPC_URL`]: override, [`${name}_LOGS_MAX_RANGE`]: process.env[`${name}_LOGS_MAX_RANGE`] || publicLogs[network]?.range });
    const logs = makeClient(network, settings.logsRpc), client = makeClient(network, process.env[networks[network].rpcVariable] || networks[network].defaultRpc || 'https://ethereum-rpc.publicnode.com'), chainId = await client.getChainId();
    if (await logs.getChainId() !== chainId) throw new Error('Wrong log provider');
    // Stay a little behind the newest block so that a reorganised block is not skipped.
    const head = await logs.getBlockNumber() - 20n, found = await findNewVaults(logs, entry, morphoV2Factories[chainId], head, BigInt(settings.maxLogRange - 1), Date.now() + 8 * 60_000);
    const all = [...entry.vaults, ...found.vaults];
    const vaults = await readRoles(client, all).catch(() => { console.error(`${network}: owners and curators not refreshed`); return all; });
    console.log(`${network}: ${found.vaults.length} new, ${vaults.length} in total, read to block ${found.block}${found.block < head ? ` of ${head} (continues next time)` : ''}`);
    return { entry: { block: String(found.block), vaults }, failed: false };
  } catch (error) {
    console.error(`${network}: not refreshed, the earlier list is kept (${error instanceof Error ? error.name : 'error'})`);
    return { entry, failed: true };
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
  const file = await readVaultFile();
  const results = await Promise.all(networkOrder.filter(n => file.networks[n]).map(async n => [n, await refresh(n, file.networks[n]!)] as const));
  const next: MorphoVaultFile = { schemaVersion: 1, updatedAt: new Date().toISOString(), networks: Object.fromEntries(results.map(([n, r]) => [n, r.entry])) };
  const path = fileURLToPath(MORPHO_VAULTS_PATH);
  await writeFile(`${path}.tmp`, serializeVaults(next));
  await rename(`${path}.tmp`, path);
  if (results.every(([, r]) => r.failed)) process.exitCode = 1;
}
