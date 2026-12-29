import { networkOrder } from '../../src/networks.js';
import type { NetworkId } from '../../src/types.js';
import { ctokenLenders } from '../deployments/ctoken-lenders.js';
import { aavePools } from '../deployments/aave-pools.js';
import { CURVE_FACTORIES } from '../deployments/curve-llamalend.js';
import { networks } from '../networks.js';
import { morphoApi } from '../morpho-api.js';
import { avalancheMarketIds } from '../morpho-native-avalanche.js';
import { LIDO_LEND } from '../deployments/lido-lend.js';
import { listaDeployments } from '../deployments/lista.js';
import { listaCatalog } from '../lista.js';
import type { ChainClient } from '../rpc.js';
import { sources } from './yields.js';
import type { Kind } from './types.js';
export function parts(kind: Kind) {
  if (kind === 'options') return ['BTC', 'ETH'];
  if (kind === 'rewards') return ['merkl'];
  if (kind === 'yields') return [...new Set(sources.map((s) => String(s.network))), 'pendle'];
  return networkOrder.flatMap((net) => {
    const protocols = networks[net].protocolIds;
    const lenders = [
      ...protocols.filter((p) =>
        ['aave-v3', 'aave-v4', 'compound', 'morpho', 'fluid', 'euler', 'lista', 'curvance', 'dolomite'].includes(p),
      ),
      ...ctokenLenders.filter((c) => c.network === net).map((c) => c.protocol),
      ...aavePools.filter((p) => p.network === net).map((p) => p.id),
      ...(CURVE_FACTORIES[net].length ? ['curve'] : []),
      ...(net === 'ethereum' ? ['lido-lend', 'cooler'] : []),
    ];
    return [...new Set(lenders)].map((l) => net + '/' + l);
  });
}
export async function morphoMarkets(net: NetworkId, lender: string, client: ChainClient, block: bigint) {
  if (lender === 'lido-lend') return { core: LIDO_LEND.core, ids: [LIDO_LEND.id] };
  if (lender === 'lista') return { core: listaDeployments[net]!.core, ids: (await listaCatalog(net)).markets };
  const ids =
    net === 'avalanche' ? await avalancheMarketIds(client, block) : [...(await morphoApi().listedMarkets(networks[net].id))];
  return { core: networks[net].morphoBlue!, ids };
}
