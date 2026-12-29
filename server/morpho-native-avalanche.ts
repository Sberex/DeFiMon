/** Avalanche is deployed on chain but is not indexed by Morpho's GraphQL API.
 * Enumerate official deployment events; resolve every balance and role at the lookup block.
 * Only event identities are cached. No wallet balances, prices or roles are cached.
 */
import { decodeEventLog, encodeAbiParameters, getAddress, keccak256, parseAbi, parseAbiItem, toEventSelector, zeroAddress, type Address, type Hex } from 'viem';
import type { ChainClient } from './rpc.js';
import { networks } from './networks.js';
import { morphoV2Factories } from './morpho-factories.js';
import { morphoCoreAbi, morphoFactoryAbi, morphoVaultAbi } from './abis/morpho.js';
import type { MorphoDiscovery, MorphoMarketRef, MorphoToken, MorphoVaultRef } from './morpho-discovery.js';
import { walletPrices } from './wallet-prices.js';
const core = networks.avalanche.morphoBlue!, factory = morphoV2Factories[43114];
// Native receipt blocks: 0xe1f4324c…cf9e8a1 (Blue), 0x846d1429…380b0 (VaultV2Factory).
export const avalancheMorphoEvents = {
    market: { address: core, start: 75313888n, event: parseAbiItem('event CreateMarket(bytes32 indexed id,(address loanToken,address collateralToken,address oracle,address irm,uint256 lltv) marketParams)') },
    vault: { address: factory, start: 75315994n, event: parseAbiItem('event CreateVaultV2(address indexed owner,address indexed asset,bytes32 salt,address indexed newVaultV2)') },
} as const;
const metaAbi = parseAbi(['function name() view returns(string)', 'function symbol() view returns(string)', 'function decimals() view returns(uint8)']);
const paramsType = [{ type: 'tuple', components: [{ name: 'loanToken', type: 'address' }, { name: 'collateralToken', type: 'address' }, { name: 'oracle', type: 'address' }, { name: 'irm', type: 'address' }, { name: 'lltv', type: 'uint256' }] }] as const;
type EventRow = {
    block: bigint;
    args: Record<string, any>;
};
type History = {
    through: bigint;
    rows: EventRow[];
};
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const uint = (x: unknown) => typeof x === 'string' && /^(?:0x[\da-f]+|\d+)$/i.test(x) ? BigInt(x) : null;
/** Index is a candidate source only; contract params and factory membership are verified below. */
async function indexedLogs(kind: 'market' | 'vault', from: bigint, to: bigint, fetcher: typeof fetch): Promise<EventRow[]> {
    const d = avalancheMorphoEvents[kind], topic = toEventSelector(d.event), rows: EventRow[] = [], seen = new Set<string>();
    for (let page = 1; page <= 20; page++) {
        const url = new URL('https://api.routescan.io/v2/network/mainnet/evm/43114/etherscan/api');
        url.search = new URLSearchParams({ module: 'logs', action: 'getLogs', address: d.address, topic0: topic, fromBlock: String(from), toBlock: String(to), page: String(page), offset: '1000' }).toString();
        const response = await fetcher(url.toString(), { signal: AbortSignal.timeout(15000), cache: 'no-store' });
        if (!response.ok)
            throw Error('Avalanche event index unavailable');
        const data = await response.json() as {
            status?: string;
            message?: string;
            result?: unknown;
        };
        if (!Array.isArray(data.result) || data.result.length > 1000 || data.status !== '1' && !(data.status === '0' && data.message === 'No records found' && data.result.length === 0))
            throw Error('Incomplete Avalanche event index');
        for (const raw of data.result) {
            const log = raw as {
                address?: string;
                blockNumber?: string;
                topics?: Hex[];
                data?: Hex;
                transactionHash?: string;
                logIndex?: string;
                removed?: boolean;
            }, block = uint(log.blockNumber), index = uint(log.logIndex);
            if (!log.address || !same(log.address, d.address) || block === null || block < from || block > to || index === null || !/^0x[\da-f]{64}$/i.test(log.transactionHash ?? '') || !Array.isArray(log.topics) || !same(log.topics[0] ?? '', topic) || log.removed || !/^0x[\da-f]*$/i.test(log.data ?? ''))
                throw Error('Unverified Avalanche event identity');
            const key = `${log.transactionHash}:${index}`.toLowerCase();
            if (seen.has(key))
                throw Error('Duplicate Avalanche event page');
            seen.add(key);
            const decoded = decodeEventLog({ abi: [d.event], topics: log.topics as [
                    Hex,
                    ...Hex[]
                ], data: log.data!, strict: true });
            rows.push({ block, args: decoded.args as Record<string, any> });
        }
        if (data.result.length < 1000)
            return rows;
    }
    throw Error('Avalanche event index pagination limit reached');
}
export async function avalancheMarketIds(client: ChainClient, block: bigint) {
    return (await createAvalancheMorphoDiscovery().marketEvents(client, block)).map(row => String(row.args.id));
}
export function createAvalancheMorphoDiscovery() {
    const history = new Map<'market' | 'vault', History>(), pending = new Map<string, Promise<EventRow[]>>();
    async function events(client: ChainClient, kind: 'market' | 'vault', block: bigint, fetcher: typeof fetch) {
        const d = avalancheMorphoEvents[kind];
        if (block < d.start)
            return [];
        const key = `${kind}:${block}`;
        if (pending.has(key))
            return pending.get(key)!;
        const request = (async () => {
            const previous = history.get(kind), from = previous && previous.through <= block ? (previous.through - 64n > d.start ? previous.through - 64n : d.start) : d.start;
            let rows: EventRow[];
            try {
                const logs = await client.getLogs({ address: d.address, event: d.event as any, fromBlock: from, toBlock: block, strict: true });
                rows = logs.map(l => { if (l.blockNumber === null || l.blockNumber < from || l.blockNumber > block || !same(l.address, d.address))
                    throw Error('Invalid native event'); const decoded = decodeEventLog({ abi: [d.event], topics: l.topics as [
                        Hex,
                        ...Hex[]
                    ], data: l.data, strict: true }); return { block: l.blockNumber, args: decoded.args as Record<string, any> }; });
            }
            catch {
                rows = await indexedLogs(kind, from, block, fetcher);
            }
            const merged = [...(previous && previous.through <= block ? previous.rows.filter(r => r.block < from) : []), ...rows];
            if (!previous || previous.through <= block)
                history.set(kind, { through: block, rows: merged });
            return merged;
        })();
        pending.set(key, request);
        try {
            return await request;
        }
        finally {
            pending.delete(key);
        }
    }
    const discover = async (client: ChainClient, wallet: Address, block: bigint, fetcher: typeof fetch = fetch): Promise<MorphoDiscovery> => {
        if (await client.getChainId() !== 43114)
            throw Error('Wrong chain for native Avalanche Morpho discovery');
        const code = await Promise.all([core, factory].map(address => client.getCode({ address, blockNumber: block })));
        if (code.some(c => !c || c === '0x'))
            throw Error('Official Avalanche Morpho deployments unavailable at this block');
        const warnings = new Set<string>(), markets: MorphoMarketRef[] = [], vaults: MorphoVaultRef[] = [];
        const tokens = new Map<string, Promise<MorphoToken>>();
        const token = (address: Address) => { const key = address.toLowerCase(); if (!tokens.has(key))
            tokens.set(key, Promise.all([client.readContract({ address, abi: metaAbi, functionName: 'symbol', blockNumber: block }), client.readContract({ address, abi: metaAbi, functionName: 'decimals', blockNumber: block })]).then(([symbol, decimals]) => { if (!symbol || symbol.length > 128 || !Number.isInteger(decimals) || decimals > 36)
                throw Error('Invalid token metadata'); return { address: getAddress(address), symbol, decimals, priceUsd: null }; })); return tokens.get(key)!; };
        const catalogs = await Promise.allSettled([events(client, 'market', block, fetcher), events(client, 'vault', block, fetcher)]);
        for (let i = 0; i < catalogs.length; i++)
            if (catalogs[i].status === 'rejected')
                warnings.add(`Avalanche Morpho ${i === 0 ? 'market' : 'Vault V2'} event discovery is unavailable. Check AVALANCHE_RPC_URL historical log access and the public Avalanche event index. These holdings and roles are unknown.`);
        if (catalogs[0].status === 'fulfilled') {
            const ids = new Set<string>();
            for (const log of catalogs[0].value)
                try {
                    const id = log.args.id as Hex;
                    if (!/^0x[\da-f]{64}$/i.test(id) || ids.has(id.toLowerCase()))
                        throw Error('Duplicate or invalid market');
                    ids.add(id.toLowerCase());
                    const params = await client.readContract({ address: core, abi: morphoCoreAbi, functionName: 'idToMarketParams', args: [id], blockNumber: block });
                    if (!same(keccak256(encodeAbiParameters(paramsType, [params])), id) || !same(keccak256(encodeAbiParameters(paramsType, [log.args.marketParams])), id))
                        throw Error('Wrong native market identity');
                    // The official core's initialization market can have zero tokens; it cannot represent ERC20 holdings.
                    if (same(params.loanToken, zeroAddress))
                        continue;
                    const position = await client.readContract({ address: core, abi: morphoCoreAbi, functionName: 'position', args: [id, wallet], blockNumber: block });
                    if (position.supplyShares === 0n && position.borrowShares === 0n && position.collateral === 0n)
                        continue;
                    markets.push({ id, loan: await token(params.loanToken), collateral: same(params.collateralToken, zeroAddress) ? null : await token(params.collateralToken) });
                }
                catch {
                    warnings.add('Some Avalanche Morpho markets could not be verified at the displayed block. Additional balances are unknown.');
                }
        }
        if (catalogs[1].status === 'fulfilled') {
            const addresses = new Set<string>();
            for (const log of catalogs[1].value)
                try {
                    const address = getAddress(log.args.newVaultV2 as string);
                    if (addresses.has(address.toLowerCase()))
                        throw Error('Duplicate vault');
                    addresses.add(address.toLowerCase());
                    if (!await client.readContract({ address: factory, abi: morphoFactoryAbi, functionName: 'isVaultV2', args: [address], blockNumber: block }))
                        throw Error('Unverified factory');
                    const [balance, owner, curator] = await Promise.all([client.readContract({ address, abi: morphoVaultAbi, functionName: 'balanceOf', args: [wallet], blockNumber: block }), client.readContract({ address, abi: morphoVaultAbi, functionName: 'owner', blockNumber: block }), client.readContract({ address, abi: morphoVaultAbi, functionName: 'curator', blockNumber: block })]);
                    const roles: ('owner' | 'curator')[] = [];
                    if (same(owner, wallet))
                        roles.push('owner');
                    if (same(curator, wallet))
                        roles.push('curator');
                    if (balance === 0n && !roles.length)
                        continue;
                    const [asset, name] = await Promise.all([client.readContract({ address, abi: morphoVaultAbi, functionName: 'asset', blockNumber: block }), client.readContract({ address, abi: metaAbi, functionName: 'name', blockNumber: block })]);
                    if (!same(asset, log.args.asset) || typeof name !== 'string' || name.length > 256)
                        throw Error('Wrong vault metadata');
                    vaults.push({ address, version: 2, factory, name, asset: await token(asset), roles });
                }
                catch {
                    warnings.add('Some Avalanche Morpho vault balances or owner/curator roles could not be verified at the displayed block. Additional holdings are unknown.');
                }
        }
        const refs = [...markets.flatMap(m => m.collateral ? [m.loan, m.collateral] : [m.loan]), ...vaults.map(v => v.asset)];
        if (refs.length)
            try {
                const prices = await walletPrices(client, 'avalanche', block, [...new Map(refs.map(t => [t.address.toLowerCase(), t])).values()], fetcher);
                for (const t of refs)
                    t.priceUsd = prices.get(t.address.toLowerCase()) ?? null;
            }
            catch { /* Unknown prices remain unknown; normal valuation can retry independently. */ }
        return { markets, vaults, warnings: [...warnings], successfulFamilies: catalogs.filter(r => r.status === 'fulfilled').length, failures: catalogs.flatMap((r, i) => r.status === 'rejected' ? [{ family: `native Avalanche ${i === 0 ? 'markets' : 'vaults'}`, code: 'response' as const }] : []), holdingsComplete: warnings.size === 0, coverage: 'Avalanche Morpho Blue markets and official Vault V2 factory, discovered from deployment events. Direct balances and current owner/curator roles are read at one block. No official V1 factory is configured on Avalanche; excludes legacy Optimizers, third-party factories and linked accounts.' };
    };
    return Object.assign(discover, {marketEvents: (client: ChainClient, block: bigint) => events(client, "market", block, fetch)});
}

export const fetchAvalancheMorphoDiscovery = createAvalancheMorphoDiscovery();
