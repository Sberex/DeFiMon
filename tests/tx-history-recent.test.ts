import { afterEach, describe, expect, it, vi } from 'vitest';
import { recentTransactions, safeReason } from '../server/tx-history/recent';

describe('transactions after the daily rebuild', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('says why Base is not read when the server has no Alchemy key, without calling any node', async () => {
    vi.stubEnv('BASE_ALCHEMY_URL', ''); vi.stubEnv('ALCHEMY_API_KEY', ''); vi.stubEnv('BASE_RPC_URL', 'https://mainnet.base.org');
    const fetcher = vi.fn(async () => { throw new Error('no network calls expected'); });
    const out = await recentTransactions({ address: '0xB47c72BE8a2968Dec42D3b9d8c6f464224605bFD', to: '2026-12-17T09:59:00.000Z', networks: ['base'], holdings: [] }, { fetcher: fetcher as unknown as typeof fetch });
    expect(out.failedNetworks).toEqual(['base']);
    expect(out.failures?.[0]?.reason).toMatch(/no Alchemy key/);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('takes the Alchemy key from BASE_RPC_URL when that is an Alchemy URL (as on Render)', async () => {
    const { alchemyUrl } = await import('../server/tx-history/alchemy');
    expect(alchemyUrl('arbitrum', { BASE_RPC_URL: 'https://base-mainnet.g.alchemy.com/v2/abcdefghij123456' })).toBe('https://arb-mainnet.g.alchemy.com/v2/abcdefghij123456');
    expect(alchemyUrl('base', { BASE_RPC_URL: 'https://mainnet.base.org' })).toBeNull();
  });
  it('never shows a provider URL or key in a failure reason', () => {
    const reason = safeReason(new Error('fetch failed https://base-mainnet.g.alchemy.com/v2/abcdefghijklmnopqrstuvwxyz123456 key abcdefghijklmnopqrstuvwxyz123456'));
    expect(reason).not.toMatch(/alchemy\.com|abcdefghijklmnop/);
  });
});
