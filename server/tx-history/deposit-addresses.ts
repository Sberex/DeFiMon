import type { NetworkId } from '../../src/types.js';
import type { ExchangeTags } from '../exchange-tags.js';
import type { Rpc } from './rpc.js';
/**
 * A customer's deposit address at an exchange has no name tag, but it gives itself away: it does nothing but pass what it
 * gets on to the exchange's own wallets. Recognizing it makes all addresses of one exchange one question
 * (docs/history/address-questions.md, rule 2). It still says nothing about whose account it is.
 */
const LOOKED_AT = 25, ASKED = 40;
interface Sent { to: string | null }
export async function findDepositAddresses(addresses: { address: string; network: NetworkId }[], tags: ExchangeTags, transfers: (network: NetworkId) => Rpc | null): Promise<number> {
  const seen = new Map<string, string[]>();
  await Promise.all(addresses.slice(0, ASKED).map(async ({ address, network }) => {
    const rpc = transfers(network); if (!rpc) return;
    try {
      const r = await rpc.call<{ transfers: Sent[]; pageKey?: string }>('alchemy_getAssetTransfers', [{ fromBlock: '0x0', toBlock: 'latest', fromAddress: address, category: ['external', 'erc20'], withMetadata: false, excludeZeroValue: true, maxCount: `0x${LOOKED_AT.toString(16)}`, order: 'desc' }]);
      const to = r.transfers.map(t => t.to?.toLowerCase()).filter(t => t !== undefined); if (to.length) seen.set(address, to);
    } catch { /* It stays an address without a name. */ }
  }));
  // A person sends money to many places. Only an address with very few of them is worth looking up.
  for (const [address, to] of seen) if (new Set(to).size > 3) seen.delete(address);
  await tags.find([...seen.values()].flat());
  let found = 0;
  for (const [address, to] of seen) { const at = new Set(to.map(t => tags.houseOf(t))), [exchange] = at; if (at.size === 1 && exchange) { tags.learn(address, exchange); found++; } }
  return found;
}
