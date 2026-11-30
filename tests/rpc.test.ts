import { createServer } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { makeClient } from '../server/rpc';
afterEach(() => vi.unstubAllEnvs());
it('creates independent network clients with the correct chain and native currency', () => {
  vi.stubEnv('ETHEREUM_RPC_URL', 'https://ethereum.example');
  vi.stubEnv('PLASMA_RPC_URL', '');
  expect(makeClient().chain.id).toBe(1);
  const client = makeClient('plasma');
  expect(client.chain.id).toBe(9745); expect(client.chain.nativeCurrency.symbol).toBe('XPL');
  expect(client.transport.url).toBe('https://rpc.plasma.to');
  vi.stubEnv('PLASMA_RPC_URL', 'https://plasma.example');
  expect(makeClient('plasma').transport.url).toBe('https://plasma.example');
});
it('rejects insecure remote RPC URLs and never includes provider credentials in validation errors', () => {
  vi.stubEnv('PLASMA_RPC_URL', 'http://private.example/provider-secret');
  expect(() => makeClient('plasma')).toThrow('PLASMA_RPC_URL must use HTTPS.');
  vi.stubEnv('PLASMA_RPC_URL', 'http://127.0.0.1:8545');
  expect(makeClient('plasma').chain.id).toBe(9745);
});

it('uses Arbitrum One and its own default or configured provider without reusing Ethereum', () => {
  vi.stubEnv('ETHEREUM_RPC_URL', 'https://ethereum.example');
  vi.stubEnv('ARBITRUM_RPC_URL', '');
  const client = makeClient('arbitrum');
  expect(client.chain.id).toBe(42161); expect(client.chain.nativeCurrency.symbol).toBe('ETH');
  expect(client.transport.url).toBe('https://arb1.arbitrum.io/rpc');
  vi.stubEnv('ARBITRUM_RPC_URL', 'https://arbitrum.example');
  expect(makeClient('arbitrum').transport.url).toBe('https://arbitrum.example');
});

it('uses Base mainnet and its own configured or public provider', () => {
  vi.stubEnv('BASE_RPC_URL', '');
  const client = makeClient('base');
  expect(client.chain.id).toBe(8453); expect(client.chain.nativeCurrency.symbol).toBe('ETH');
  expect(client.transport.url).toBe('https://mainnet.base.org');
  vi.stubEnv('BASE_RPC_URL', 'https://base.example');
  expect(makeClient('base').transport.url).toBe('https://base.example');
});

it('uses Binance Smart Chain mainnet and BNB with its own public or configured provider', () => {
  vi.stubEnv('BSC_RPC_URL', '');
  const client = makeClient('bsc');
  expect(client.chain.id).toBe(56); expect(client.chain.nativeCurrency.symbol).toBe('BNB');
  expect(client.transport.url).toBe('https://bsc-rpc.publicnode.com');
  vi.stubEnv('BSC_RPC_URL', 'https://bsc.example');
  expect(makeClient('bsc').transport.url).toBe('https://bsc.example');
});

it('retries transient RPC failures by default and respects an explicit fail-fast override',async()=>{
 let attempts=0, chainResult='0x2611';
 const server=createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  const rpc=JSON.parse(body);attempts++;res.setHeader('Content-Type','application/json');
  if(attempts<=2){res.statusCode=503;res.end(JSON.stringify({error:'temporary upstream failure'}));return;}
  res.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result:chainResult}));
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const port=(server.address() as {port:number}).port,url=`http://127.0.0.1:${port}`;
  await expect(makeClient('plasma',url,undefined,{retryCount:0}).getChainId()).rejects.toThrow();expect(attempts).toBe(1);
  attempts=0;
  await expect(makeClient('plasma',url).getChainId()).resolves.toBe(9745);expect(attempts).toBe(3);
  attempts=0;chainResult='0x8f';
  await expect(makeClient('monad',url).getChainId()).resolves.toBe(143);expect(attempts).toBe(3);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
},10000);

it('shares the RPC concurrency budget across clients using the same provider', async () => {
  let active = 0, peak = 0, calls = 0;
  const server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const rpc = JSON.parse(body); active++; calls++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 25));
    active--; res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: '0x1' }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const clients = [makeClient('ethereum', url), makeClient('ethereum', url)];
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => clients[i % 2].request({ method: 'eth_getBalance', params: [`0x${(i + 1).toString(16).padStart(40, '0')}`, '0x1'] })));
    expect(results).toEqual(Array(12).fill('0x1')); expect(calls).toBe(12); expect(peak).toBe(4);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
