import { afterEach, describe, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { getAddress, type Address } from 'viem';
import { createApp } from '../server/app.js';
import { createNameResolver, ensGatewayOnly, ENS_GATEWAY, WalletNameError } from '../server/ens.js';

const wallet: Address = '0x5cA1ab1e0000000000000000000000000000beef';
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('wallet names', () => {
  it('normalizes the spelling, shares one read and keeps it for five minutes', async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => wallet), resolve = createNameResolver(read);
    const [first, second] = await Promise.all([resolve(' Alice.ETH '), resolve('alice.eth')]);
    expect(first).toEqual({ name: 'alice.eth', address: getAddress(wallet) });
    expect(second).toEqual(first);
    expect(read.mock.calls).toEqual([['alice.eth']]);
    vi.advanceTimersByTime(5 * 60_000 + 1);
    await resolve('alice.eth');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('tells an invalid name, a name without a wallet and a failed read apart', async () => {
    const read = vi.fn(async (name: string): Promise<Address | null> => {
      if (name === 'down.eth') throw new Error('https://private-provider.example/key');
      return name === 'zero.eth' ? `0x${'0'.repeat(40)}` : null;
    });
    const resolve = createNameResolver(read);
    for (const name of ['', 'alice', 'a..eth', 'bad name.eth', 'https://alice.eth', wallet]) await expect(resolve(name)).rejects.toMatchObject({ kind: 'invalid' });
    expect(read).not.toHaveBeenCalled();
    for (const name of ['free.eth', 'zero.eth']) await expect(resolve(name)).rejects.toMatchObject({ kind: 'unknown' });
    const failed = await resolve('down.eth').catch(e => e);
    expect(failed).toMatchObject({ kind: 'unavailable' });
    expect(failed.message).not.toContain('private');
    // A failed read is not kept: the next question reads again.
    await resolve('down.eth').catch(() => {});
    expect(read.mock.calls.filter(([name]) => name === 'down.eth')).toHaveLength(2);
  });

  it('never opens a web address chosen by the owner of a name', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('no', { status: 500 }));
    await expect(ensGatewayOnly({ data: '0x', sender: wallet, urls: ['http://169.254.169.254/{data}'] })).rejects.toThrow();
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([ENS_GATEWAY]);
  });

  it('answers the website with the address or the reason', async () => {
    const resolveName = async (name: string) => {
      if (name === 'alice.eth') return { name, address: wallet };
      if (name === 'free.eth') throw new WalletNameError('unknown', 'No wallet is linked to the name free.eth.');
      if (name === 'bad') throw new WalletNameError('invalid', 'Not a name.');
      throw new Error('private');
    };
    const args = Array.from({ length: 20 }, () => undefined) as unknown as Parameters<typeof createApp>;
    args[20] = resolveName;
    const server = createApp(...args).listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const bound = server.address() as { port: number };
      const ask = async (name: string) => { const r = await fetch(`http://127.0.0.1:${bound.port}/api/ens/${name}`); return [r.status, await r.json()]; };
      expect(await ask('alice.eth')).toEqual([200, { name: 'alice.eth', address: wallet }]);
      expect(await ask('free.eth')).toEqual([404, { error: 'No wallet is linked to the name free.eth.' }]);
      expect(await ask('bad')).toEqual([400, { error: 'Not a name.' }]);
      const [status, body] = await ask('down.eth');
      expect(status).toBe(503);
      expect(JSON.stringify(body)).not.toContain('private');
    } finally { server.close(); server.closeAllConnections(); }
  });
});
