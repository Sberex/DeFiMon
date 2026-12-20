import { expect, test, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { emptyCookbook } from '../src/cookbook.js';
import { networkNames, networkOrder } from '../src/networks.js';
import type { NetworkId, Portfolio, MerklRewards } from '../src/types.js';

const address = '0x5929D94eb4C41D91955154465a58a531Ad4CF7b8';
const updatedAt = '2026-01-01T00:00:00Z';
test('public plugin uses the overview readers without recording the lookup', async () => {
  const write = vi.fn();
  const load = vi.fn(async (_owner: string, network: NetworkId): Promise<Portfolio> => {
    if (network === 'base') throw Error('private provider error');
    return { address, chain: networkNames[network], blockNumber:'1',updatedAt,
      protocols: [{name:'Morpho', id:'morpho',status:'ok',coverage:'',positions:network==='ethereum' ? [
        {id:'1',label:'WETH / USDC',suppliedUsd:120,debtUsd:80,risk:'high',healthFactor:1.05,assets:[],notes:['private note']},
        {id:'2',label:'Excluded',suppliedUsd:10,debtUsd:20,collateralValueUsd:10,risk:'high',healthFactor:0.5,assets:[],notes:[]},
      ]:[]}] };
  });
  const rewards = vi.fn(async ():Promise<MerklRewards> => ({address, updatedAt, status:'ok',aprStatus:'ok',
    networks:[{chain:'Ethereum',status:'ok',unclaimedUsd:2,pendingUsd:1,rewards:[]}]}));
  const cookbook = { read:async()=>({data:emptyCookbook(),persistence:{mode:'local' as const,synced:true}}),record:write };
  vi.stubEnv('DEFIMON_MCP_ENABLED','true');
  const http = createApp(load,rewards,undefined,cookbook,{record:write},undefined,undefined,async () => ({
    schemaVersion:1, asOfSec:1767225600, publicationStatus:'current', methodologyVersion:'test',
    grades:[{id:'usdc-circle', grade:'A+', score:91, ratingStatus:'rated'}],
  })).listen(0,'127.0.0.1');
  vi.unstubAllEnvs();
  const client = new Client({name:'test',version:'1'});
  try {
    await once(http,'listening');
    const bound = http.address();
    if (!bound || typeof bound === 'string') throw Error();
    const url = new URL('http://127.0.0.1:'+bound.port+'/mcp');
    expect((await fetch(url,{method:'POST',headers:{Origin:'https://example.org'}})).status).toBe(403);
    expect((await fetch(url)).status).toBe(405);
    await client.connect(new StreamableHTTPClientTransport(url));
    expect((await client.listTools()).tools.map(t=>t.name).sort()).toEqual(['get_cookbook','get_portfolio','get_rewards','get_safety_score']);
    const widget = await client.readResource({uri:'ui://defimon/portfolio-v1.html'});
    expect(widget.contents[0].mimeType).toContain('mcp-app');
    const call = (name:string,args:Record<string,unknown>)=>client.callTool({name,arguments:args});
    expect((await call('get_portfolio',{address:'invalid'})).isError).toBe(true);
    expect(load).not.toHaveBeenCalled();
    const result = await call('get_portfolio',{address});
    expect(result.structuredContent).toMatchObject({partial:true,failedNetworks:['Base'],netValueUsd:43,borrowedUsd:80,
      suppliedUsd:120,excludedBadDebtCount:1,positions:[{market:'WETH / USDC',healthFactor:1.05}]});
    expect(JSON.stringify(result)).not.toContain('private');
    expect(load).toHaveBeenCalledTimes(networkOrder.length);
    expect((await call('get_rewards',{address})).structuredContent).toMatchObject({pendingUsd:1,unclaimedUsd:2});
    expect((await call('get_cookbook',{})).structuredContent).toMatchObject({matches:0});
    const contract='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
    expect((await call('get_safety_score',{network:'ethereum',contract})).structuredContent)
      .toMatchObject({supported:true,grade:'A+',score:91});
    expect((await call('get_safety_score',{network:'base',contract})).structuredContent)
      .toMatchObject({supported:false,score:null});
    expect(write).not.toHaveBeenCalled();
  } finally {
    await client.close();
    http.close();
    http.closeAllConnections();
  }
});
