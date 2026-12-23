import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import { isolateProtocol } from '../server/portfolio';
import { networks } from '../server/networks';
import { example } from '../src/example';
let server: Server;
let base: string;
let reads = 0;
const chains: string[] = [];
beforeAll(async () => {
  server = createApp(async (_wallet, network) => { reads++; chains.push(network); return { ...example, chain: networks[network].name, protocols: example.protocols.filter(p => networks[network].protocolIds.includes(p.id)) }; }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No HTTP port');
  base = `http://127.0.0.1:${address.port}`;
});
afterAll(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
it('rejects invalid addresses before reading the chain', async () => {
  const before = reads;
  for (const address of ['not-a-wallet', '0x0000000000000000000000000000000000000000']) {
    const response = await fetch(`${base}/api/portfolio/${address}`);
    expect(response.status).toBe(400);
  }
  expect(reads).toBe(before);
});
it('serves the reader response with no-store caching', async () => {
  const response = await fetch(`${base}/api/portfolio/${example.address}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect((await response.json()).protocols).toHaveLength(6);
});
it('returns health and configuration presence without secret values', async () => {
  const response = await fetch(`${base}/api/health`);
  const body = await response.json();
  expect(body.status).toBe('ok');
  expect(typeof body.ethereumConfigured).toBe('boolean');
  expect(body.bscConfigured).toBe(true);
  expect(body.avalancheConfigured).toBe(true);
});
it('isolates protocol errors without exposing RPC credentials or claiming empty balances', async () => {
  const failed = await isolateProtocol('aave', 'Aave', 'test market', async () => { throw new Error('https://secret-rpc/key-private'); });
  expect(failed.status).toBe('error');
  expect(failed.message).toContain('unknown');
  expect(JSON.stringify(failed)).not.toContain('key-private');
});

it('routes the selected network and rejects unsupported or ambiguous networks before any reads', async () => {
  await fetch(`${base}/api/portfolio/${example.address}?chain=bsc&tokens=bsc:0x55d398326f99059fF775485246999027B3197955`);
  expect(chains.at(-1)).toBe('bsc');
  await fetch(`${base}/api/portfolio/${example.address}?chain=avalanche&tokens=avalanche:0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E`);
  expect(chains.at(-1)).toBe('avalanche');
  await fetch(`${base}/api/portfolio/${example.address}?chain=plasma`);
  expect(chains.at(-1)).toBe('plasma');
  await fetch(`${base}/api/portfolio/${example.address}`);
  expect(chains.at(-1)).toBe('ethereum');
  const before = reads;
  for (const query of ['chain=unknown', 'chain=plasma&chain=ethereum', 'chain[network]=plasma']) {
    expect((await fetch(`${base}/api/portfolio/${example.address}?${query}`)).status).toBe(400);
  }
  expect(reads).toBe(before);
});

it('returns both networks grouped by protocol through the combined endpoint', async () => {
  const before = chains.length;
  const response = await fetch(`${base}/api/portfolio/${example.address}?chain=all`);
  expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
  const data = await response.json();
  expect(data.chain).toBe('Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM + Robinhood Chain + Polygon + Optimism'); expect(data.blockNumber).toBeNull();
  expect(data.protocols.map((p: any) => `${p.id}:${p.chain}`)).toEqual(['aave-v3:Ethereum', 'aave-v3:Plasma', 'aave-v3:Arbitrum', 'aave-v3:Base', 'aave-v3:Binance Smart Chain', 'aave-v3:Monad', 'aave-v3:Avalanche', 'aave-v3:Polygon', 'aave-v3:Optimism', 'aave-v4:Ethereum', 'aave-v4:Base', 'aave-v4:Arc', 'aave-v4:Avalanche', 'morpho:Ethereum', 'morpho:Arbitrum', 'morpho:Base', 'morpho:Arc', 'morpho:Monad', 'morpho:Avalanche', 'morpho:HyperEVM', 'morpho:Robinhood Chain', 'morpho:Polygon', 'morpho:Optimism', 'compound:Ethereum', 'compound:Arbitrum', 'compound:Base', 'compound:Polygon', 'compound:Optimism', 'fluid:Ethereum', 'fluid:Plasma', 'fluid:Arbitrum', 'fluid:Base', 'fluid:Binance Smart Chain', 'fluid:Polygon', 'euler:Ethereum', 'euler:Plasma', 'euler:Arbitrum', 'euler:Base', 'euler:Binance Smart Chain', 'euler:Monad', 'euler:Avalanche', 'euler:HyperEVM']);
  expect(chains.slice(before)).toEqual(['ethereum', 'plasma', 'arbitrum', 'base', 'bsc', 'arc', 'monad', 'avalanche', 'hyperevm', 'robinhood', 'polygon', 'optimism']);
});

it('rejects invalid, unsupported, zero, or excessive extra token contracts before blockchain reads', async () => {
  const before = reads;
  for (const tokens of ['ethereum:not-a-contract', 'solana:0x2222222222222222222222222222222222222222', 'ethereum:0x0000000000000000000000000000000000000000', Array(21).fill('ethereum:0x2222222222222222222222222222222222222222').join(',')]) {
    const response = await fetch(`${base}/api/portfolio/${example.address}?chain=all&tokens=${encodeURIComponent(tokens)}`);
    expect(response.status).toBe(400);
  }
  expect(reads).toBe(before);
});

it('rejects malformed vault action routes and quote payloads before any RPC read', async () => {
  for (const path of ['/api/morpho-vaults/bsc/0x1111111111111111111111111111111111111111','/api/morpho-vaults/ethereum/bad','/api/morpho-vaults/ethereum/0x1111111111111111111111111111111111111111?account=bad']) {
    expect((await fetch(base+path)).status).toBe(400);
  }
  const response=await fetch(base+'/api/morpho-vaults/ethereum/0x1111111111111111111111111111111111111111/quote',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({account:example.address,amount:'100',mode:'deposit',slippageBps:50,recipient:'0x2222222222222222222222222222222222222222'})});
  expect(response.status).toBe(400);expect(JSON.stringify(await response.json())).not.toContain('RPC');
});
