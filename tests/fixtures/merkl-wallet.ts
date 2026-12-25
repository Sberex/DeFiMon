import { detail, opportunities, vault } from './merkl-apr';
import type { ChainClient } from '../../server/rpc';
import { createMerklList, withMerkl } from '../../server/merkl-list';
import { networkNames, networkOrder, portfolioNetwork } from '../../src/networks';
import type { NetworkId, Portfolio } from '../../src/types';
/** A campaign answer from the older fixtures, as Merkl's list shows it: `apr` (a fraction) is paid on a million shared dollars. */
export const listed = (detail: any, apr: number, tvl = 1_000_000) => ({ ...detail, name: detail.name ?? detail.type, status: 'LIVE', tvl, apr: apr * 100, campaigns: detail.campaigns.map((c: any, i: number) => ({ ...c, id: `${detail.id}-c${i}`, computeChainId: detail.chainId, startTimestamp: Math.floor(Date.now() / 1000) - 60, endTimestamp: Math.floor(Date.now() / 1000) + 86_400, dailyRewards: apr * tvl / 365, rewardToken: { ...c.rewardToken, price: 1 } })) });
/** A wallet check as the server returns it, with the programmes of a made-up list. */
export async function checked(portfolio: Portfolio, opportunities: any[], client: Partial<ChainClient> = {}): Promise<Portfolio> {
  const fetcher = (async (url: any) => Response.json(opportunities.filter(o => String(o.chainId) === new URL(String(url)).searchParams.get('chainId')))) as typeof fetch;
  // The older fixtures answer one read at a time; the list asks for many together.
  const together = { multicall: async ({ contracts }: any) => Promise.all(contracts.map(async (c: any) => { try { return { status: 'success', result: await (client as any).readContract({ ...c, blockNumber: 123n }) }; } catch (error) { return { status: 'failure', error }; } })) } as unknown as ChainClient;
  const list = createMerklList({ fetcher }), networks = networkOrder.filter(n => portfolio.protocols.some(p => p.chain === networkNames[n]) || portfolio.wallets?.some(w => w.chain === networkNames[n]) || n === portfolioNetwork(portfolio.chain));
  const parts = await Promise.all(networks.map(async (n: NetworkId) => withMerkl(portfolio, n, await list.lookup(n, together)).merkl!));
  return { ...portfolio, merkl: { networks: parts.flatMap(p => p.networks), programmes: parts.flatMap(p => p.programmes) } };
}
/** The two made-up lenders of merkl-apr.ts with the rewards of their three programmes. */
export async function checkedLenders(portfolio: Portfolio) {
  const at = (i: number, apr: number) => { const d: any = detail(i); if (i) d.campaigns[0].params.vault = vault; return listed({ ...d, name: opportunities[i].name }, apr); };
  return checked(portfolio, opportunities.map((o, i) => at(i, o.apr)));
}
