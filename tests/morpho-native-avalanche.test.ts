import { describe, it, expect, vi } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, keccak256, zeroAddress, type Address } from 'viem';
import { createAvalancheMorphoDiscovery, avalancheMorphoEvents } from '../server/morpho-native-avalanche';
import { MorphoDiscoveryUnavailable } from '../server/morpho-errors';
import { readMorpho } from '../server/adapters/morpho';
import type { ChainClient } from '../server/rpc';
vi.mock('../server/wallet-prices', () => ({ walletPrices: vi.fn(async () => new Map()) }));
const wallet = '0x1111111111111111111111111111111111111111' as Address, other = '0x2222222222222222222222222222222222222222' as Address, loan = '0x3333333333333333333333333333333333333333' as Address, vault = '0x4444444444444444444444444444444444444444' as Address;
const block = 80000000n;
const params = { loanToken: loan, collateralToken: zeroAddress, oracle: zeroAddress, irm: zeroAddress, lltv: 0n };
const components = [{ name: 'loanToken', type: 'address' }, { name: 'collateralToken', type: 'address' }, { name: 'oracle', type: 'address' }, { name: 'irm', type: 'address' }, { name: 'lltv', type: 'uint256' }] as const;
const marketData = encodeAbiParameters([{ type: 'tuple', components }], [params]), id = keccak256(marketData);
const marketLog = { address: avalancheMorphoEvents.market.address, blockNumber: 75314000n, transactionHash: `0x${'1'.repeat(64)}`, logIndex: 0, topics: encodeEventTopics({ abi: [avalancheMorphoEvents.market.event], eventName: 'CreateMarket', args: { id } }), data: marketData };
const vaultLog = { address: avalancheMorphoEvents.vault.address, blockNumber: 75316000n, transactionHash: `0x${'2'.repeat(64)}`, logIndex: 1, topics: encodeEventTopics({ abi: [avalancheMorphoEvents.vault.event], eventName: 'CreateVaultV2', args: { owner: wallet, asset: loan, newVaultV2: vault } }), data: encodeAbiParameters([{ type: 'bytes32' }], [`0x${'0'.repeat(64)}`]) };
function client({ held = false, owner = other, curator = other, logsFail = false, rolesFail = false, wrongParams = false } = {}) {
    return { getChainId: vi.fn(async () => 43114), getCode: vi.fn(async () => '0x1234'), getLogs: vi.fn(async ({ address, fromBlock, toBlock }: any) => { if (logsFail)
            throw Error('History not supported'); return (address.toLowerCase() === marketLog.address.toLowerCase() ? [marketLog] : [vaultLog]).filter(l => l.blockNumber >= fromBlock && l.blockNumber <= toBlock); }), readContract: vi.fn(async ({ functionName, blockNumber }: any) => {
            expect(blockNumber).toBeGreaterThanOrEqual(75316000n);
            if (functionName === 'idToMarketParams')
                return wrongParams ? { ...params, lltv: 1n } : params;
            if (functionName === 'position')
                return { supplyShares: held ? 10n : 0n, borrowShares: 0n, collateral: 0n };
            if (functionName === 'isVaultV2')
                return true;
            if (functionName === 'balanceOf')
                return held ? 1n : 0n;
            if (functionName === 'owner') {
                if (rolesFail)
                    throw Error('Unavailable');
                return owner;
            }
            if (functionName === 'curator')
                return curator;
            if (functionName === 'asset')
                return loan;
            if (functionName === 'name')
                return 'Native vault';
            if (functionName === 'symbol')
                return 'USDC';
            if (functionName === 'decimals')
                return 6;
            throw Error('Unexpected native call');
        }) } as unknown as ChainClient;
}
const index = (rows: any[]) => rows.map(l => ({ ...l, blockNumber: `0x${l.blockNumber.toString(16)}`, logIndex: `0x${l.logIndex.toString(16)}` }));
describe('native Avalanche Morpho discovery', () => {
    it('discovers held markets/vaults without GraphQL and rechecks current roles at the pinned block', async () => {
        const c = client({ held: true, owner: wallet }), fetcher = vi.fn();
        const r = await createAvalancheMorphoDiscovery()(c, wallet, block, fetcher);
        expect(fetcher).not.toHaveBeenCalled();
        expect(r.holdingsComplete).toBe(true);
        expect(r.markets).toMatchObject([{ id, loan: { address: loan } }]);
        expect(r.vaults).toMatchObject([{ address: vault, version: 2, roles: ['owner'] }]);
        expect(r.warnings).toEqual([]);
    });
    it('retains zero-share vaults only for current owner/curator; historical owners do not imply holdings', async () => {
        const discover = createAvalancheMorphoDiscovery();
        const a = await discover(client({ owner: wallet }), wallet, block);
        expect(a.vaults).toHaveLength(1);
        const b = await discover(client(), wallet, block + 1n);
        expect(b.vaults).toHaveLength(0);
        expect(b.markets).toHaveLength(0);
        expect(b.holdingsComplete).toBe(true);
    });
    it('falls back to paginated Routescan events and verifies the identities on chain', async () => {
        const fetcher = vi.fn(async (url: any) => { const u = new URL(url); expect(u.hostname).toBe('api.routescan.io'); expect(u.searchParams.get('toBlock')).toBe(String(block)); return Response.json({ status: '1', result: index(u.searchParams.get('address')!.toLowerCase() === marketLog.address.toLowerCase() ? [marketLog] : [vaultLog]) }); });
        const r = await createAvalancheMorphoDiscovery()(client({ held: true, logsFail: true }), wallet, block, fetcher);
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(r.holdingsComplete).toBe(true);
        expect(r.markets).toHaveLength(1);
        expect(r.vaults).toHaveLength(1);
    });
    it.each(['future', 'wrong-emitter', 'malformed', 'truncated'])('rejects %s history and does not report a checked empty wallet', async (mode) => {
        const fetcher = vi.fn(async () => { const [raw] = index([marketLog]); return Response.json(mode === 'truncated' ? { status: '0', result: 'query timeout' } : { status: '1', result: [{ ...raw, ...(mode === 'future' ? { blockNumber: `0x${(block + 1n).toString(16)}` } : mode === 'wrong-emitter' ? { address: other } : { data: '0x1234' }) }] }); });
        const r = await createAvalancheMorphoDiscovery()(client({ logsFail: true }), wallet, block, fetcher);
        expect(r.holdingsComplete).toBe(false);
        expect(r.successfulFamilies).toBe(0);
        expect(r.warnings.join(' ')).toContain('holdings and roles are unknown');
        expect(new MorphoDiscoveryUnavailable(r.failures!).publicMessage).toContain('AVALANCHE_RPC_URL');
    });
    it('does not conceal failed role checks or a mismatched native market ID', async () => {
        const r = await createAvalancheMorphoDiscovery()(client({ rolesFail: true, wrongParams: true }), wallet, block);
        expect(r.holdingsComplete).toBe(false);
        expect(r.markets).toEqual([]);
        expect(r.warnings.join(' ')).toContain('roles could not be verified');
    });
    it('caches only event identities, rescans an overlap and reads wallet balances afresh', async () => {
        const discover = createAvalancheMorphoDiscovery(), c = client();
        await discover(c, wallet, block);
        await discover(c, wallet, block + 5n);
        expect(c.getLogs).toHaveBeenCalledTimes(4);
        expect(vi.mocked(c.getLogs).mock.calls[2][0]?.fromBlock).toBe(block - 64n);
        expect(vi.mocked(c.readContract).mock.calls.filter(([a]) => a.functionName === 'position')).toHaveLength(2);
    });
    it('does not accept another chain or missing deployment code', async () => {
        const c = client();
        vi.mocked(c.getChainId).mockResolvedValue(1);
        await expect(createAvalancheMorphoDiscovery()(c, wallet, block)).rejects.toThrow('Wrong chain');
        vi.mocked(c.getChainId).mockResolvedValue(43114);
        vi.mocked(c.getCode).mockResolvedValue('0x');
        await expect(createAvalancheMorphoDiscovery()(c, wallet, block)).rejects.toThrow('deployments unavailable');
    });
    it('integrates a verified empty Avalanche wallet without calling the unsupported GraphQL service', async () => {
        const c = client(), fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('No external API expected'));
        try {
            const r = await readMorpho(c, wallet, block, undefined, 'avalanche');
            expect(r.status).toBe('ok');
            expect(r.balanceDiscoveryComplete).toBe(true);
            expect(r.positions).toEqual([]);
            expect(r.coverage).toContain('official Vault V2');
            expect(fetcher).not.toHaveBeenCalled();
        }
        finally {
            fetcher.mockRestore();
        }
    });
});
