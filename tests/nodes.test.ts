import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { networkOrder } from '../src/networks';
import { alchemyNow, askNode, backupKey, nodeInUse, nodesFor, publicNodes, resetNodes, withBackup } from '../server/nodes';
import { networks } from '../server/networks';
import { makeClient } from '../server/rpc';
import { alchemyUrl } from '../server/tx-history/alchemy';
import { createRpc } from '../server/tx-history/rpc';
// The owner's rule: the main Alchemy key, then the backup key, then free public nodes.
const MAIN = 'https://eth-mainnet.g.alchemy.com/v2/main-key-0000', BACKUP = 'https://eth-mainnet.g.alchemy.com/v2/backup-key-1111', FREE = publicNodes.ethereum[0]!;
const json = (body: object, status = 200) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }), { status, headers: { 'Content-Type': 'application/json' } });
const usedUp = () => json({ error: { code: 429, message: 'Monthly capacity limit exceeded. Visit https://dashboard.alchemy.com/settings/billing' } }, 429);
/** What each address answers, and the addresses asked, in order. */
const serve = (answers: Record<string, () => Response | Promise<Response>>) => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => { const url = String(input).replace(/\/$/, ''); asked.push(url); const answer = answers[url]; if (!answer) throw new Error(`Nobody at ${url}`); return answer(); }));
  return asked;
};
beforeEach(() => { resetNodes(); vi.stubEnv('ETHEREUM_RPC_URL', MAIN); vi.stubEnv('BACKUP_RPC', 'backup-key-1111'); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); resetNodes(); });

describe('who is asked for blockchain data', () => {
  it('builds the backup address of every network from the key alone, or from a whole address', () => {
    expect(backupKey({ BACKUP_RPC: ' backup-key-1111 ' })).toBe('backup-key-1111'); expect(backupKey({ BACKUP_RPC: `${BACKUP}/` })).toBe('backup-key-1111'); expect(backupKey({})).toBeNull(); expect(backupKey({ BACKUP_RPC: 'no key' })).toBeNull();
    expect(withBackup('https://base-mainnet.g.alchemy.com/v2/main-key-0000')[1]).toBe('https://base-mainnet.g.alchemy.com/v2/backup-key-1111');
    expect(withBackup('https://hyperliquid-mainnet.g.alchemy.com/v2/main-key-0000/info')[1]).toBe('https://hyperliquid-mainnet.g.alchemy.com/v2/backup-key-1111/info');
    expect(withBackup(BACKUP)).toEqual([BACKUP]);
    expect(alchemyUrl('ethereum', { BACKUP_RPC: 'backup-key-1111' })).toBe(BACKUP);
  });
  it('knows a public node for every network, and starts with the usual one', () => {
    for (const network of networkOrder) { expect(publicNodes[network].length, network).toBeGreaterThan(0); if (networks[network].defaultRpc) expect(publicNodes[network][0]).toBe(networks[network].defaultRpc); }
    expect(publicNodes.hyperevm.join()).not.toContain('rpc.hyperliquid.xyz'); // Answers old blocks with today's state.
    expect(nodesFor('ethereum', MAIN)).toEqual([MAIN, BACKUP, ...publicNodes.ethereum]);
    expect(nodesFor('base', 'https://mainnet.base.org')).toEqual(publicNodes.base);
  });
  it('sends nothing elsewhere from another provider', () => { expect(nodesFor('ethereum', 'https://my-node.example/secret')).toEqual(['https://my-node.example/secret']); expect(nodesFor('plasma', 'http://127.0.0.1:8545')).toHaveLength(1); });

  it('goes to the backup key at once when the month of the main key is used up, and comes back later', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let paid = false; const asked = serve({ [MAIN]: () => paid ? json({ result: '0x9' }) : usedUp(), [BACKUP]: () => json({ result: '0x7' }) }), client = makeClient('ethereum');
    expect(nodeInUse(MAIN)).toBe('main');
    expect(await client.request({ method: 'eth_blockNumber' })).toBe('0x7'); expect(asked).toEqual([MAIN, BACKUP]); expect(nodeInUse(MAIN)).toBe('backup'); expect(alchemyNow(MAIN)).toBe(BACKUP);
    // The key is the same on every network, so Base does not try it again.
    expect(alchemyNow('https://base-mainnet.g.alchemy.com/v2/main-key-0000')).toContain('backup-key-1111');
    await makeClient('ethereum').request({ method: 'eth_blockNumber' }); expect(asked).toEqual([MAIN, BACKUP, BACKUP]);
    paid = true; vi.setSystemTime(Date.now() + 11 * 60_000);
    expect(await client.request({ method: 'eth_blockNumber' })).toBe('0x9'); expect(nodeInUse(MAIN)).toBe('main');
  });
  it('goes to the public nodes when both keys are refused, but not for what only Alchemy answers', async () => {
    const asked = serve({ [MAIN]: usedUp, [BACKUP]: () => json({ error: { code: -32600, message: 'Must be authenticated!' } }, 401), [FREE]: () => json({ result: '0x5' }) }), client = makeClient('ethereum');
    expect(await client.request({ method: 'eth_blockNumber' })).toBe('0x5'); expect(asked).toEqual([MAIN, BACKUP, FREE]); expect(nodeInUse(MAIN)).toBe('public'); expect(alchemyNow(MAIN)).toBeUndefined();
    await expect(client.request({ method: 'alchemy_getAssetTransfers' as never, params: [] as never })).rejects.toThrow(); expect(asked).toHaveLength(3);
  });
  it('works without a backup key', async () => { vi.stubEnv('BACKUP_RPC', ''); const asked = serve({ [MAIN]: usedUp, [FREE]: () => json({ result: '0x5' }) }); expect(await makeClient('ethereum').request({ method: 'eth_blockNumber' })).toBe('0x5'); expect(asked).toEqual([MAIN, FREE]); });
  it('closes a key on one network only when it is not allowed there', async () => {
    serve({ [MAIN]: () => json({ error: { code: -32600, message: 'ETH_MAINNET is not enabled for this app' } }, 403), [BACKUP]: () => json({ result: '0x7' }) });
    expect(await makeClient('ethereum').request({ method: 'eth_blockNumber' })).toBe('0x7'); expect(alchemyNow('https://base-mainnet.g.alchemy.com/v2/main-key-0000')).toContain('main-key-0000');
  });
  it('asks the next one for a second after "too many requests in this second"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); let busy = true;
    const asked = serve({ [MAIN]: () => busy ? json({ error: { code: 429, message: 'Your app has exceeded its compute units per second capacity.' } }, 429) : json({ result: '0x9' }), [BACKUP]: () => json({ result: '0x7' }) }), ask = () => makeClient('ethereum').request({ method: 'eth_blockNumber' });
    expect(await ask()).toBe('0x7'); expect(await ask()).toBe('0x7'); expect(asked).toEqual([MAIN, BACKUP, BACKUP]);
    busy = false; vi.setSystemTime(Date.now() + 1_100); expect(await ask()).toBe('0x9'); expect(nodeInUse(MAIN)).toBe('main');
  });
  it('leaves a node alone after three failures in a row, not after one', async () => {
    const asked = serve({ [MAIN]: () => new Response('bad gateway', { status: 502 }), [BACKUP]: () => json({ result: '0x7' }) }), ask = () => makeClient('ethereum').request({ method: 'eth_blockNumber' });
    for (let i = 0; i < 5; i++) expect(await ask()).toBe('0x7');
    expect(asked.filter(url => url === MAIN)).toHaveLength(3);
  });
  it('takes a contract\'s refusal as the answer', async () => {
    const asked = serve({ [MAIN]: () => json({ error: { code: 3, message: 'execution reverted', data: '0x' } }) });
    await expect(makeClient('ethereum').request({ method: 'eth_call', params: [{ to: '0x0000000000000000000000000000000000000001', data: '0x' }, 'latest'] })).rejects.toThrow(/reverted/); expect(asked).toEqual([MAIN]);
  });
  it('asks another node when one has no old blocks, and waits for a block that has not arrived everywhere', async () => {
    vi.stubEnv('BSC_RPC_URL', ''); const [first, second] = publicNodes.bsc as [string, string]; let rounds = 0;
    serve({ [first]: () => json({ error: { code: -32602, message: 'Archive requests require a personal token.' } }, 403), [second]: () => json({ result: '0x1' }) });
    const read = () => makeClient('bsc', undefined, undefined, { retryCount: 0 }).request({ method: 'eth_getBalance', params: ['0x0000000000000000000000000000000000000001', '0x5'] });
    expect(await read()).toBe('0x1');
    const late = () => rounds++ < 2 ? json({ error: { code: -32000, message: 'header not found' } }) : json({ result: '0x2' }); serve({ [first]: late, [second]: late });
    expect(await read()).toBe('0x2'); expect(rounds).toBe(3);
  });
  it('gives History the backup key too, and stops at once when both are refused', async () => {
    serve({ [MAIN]: usedUp, [BACKUP]: () => json({ result: '0x7' }) }); expect(await createRpc(MAIN).call('eth_blockNumber', [])).toBe('0x7');
    resetNodes(); const asked = serve({ [MAIN]: usedUp, [BACKUP]: usedUp }); await expect(createRpc(MAIN).call('eth_blockNumber', [])).rejects.toThrow('Alchemy refuses this key'); expect(asked).toEqual([MAIN, BACKUP]);
  });
  it('never repeats a key in what it returns itself', async () => { serve({ [MAIN]: usedUp }); const text = await (await askNode(MAIN)).text(); expect(text).not.toContain('main-key'); });
});
