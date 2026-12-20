import { getAddress } from 'viem';
import { dataFilesFromEnv } from '../server/data-files.js';
import { parseWalletHistory } from '../src/wallet-history.js';
import { makeClient } from '../server/rpc.js';
import { readRysk, supportsRysk } from '../server/rysk/reader.js';
import { observe, type RyskStore } from '../server/rysk/alerts.js';
async function track() {
  const files = dataFilesFromEnv();
  if (!files) return;
  const history = parseWalletHistory((await files.read('wallet-history.json'))?.data);
  const path = 'rysk-alerts.json',
    previous = await files.read(path);
  const store: RyskStore = (previous?.data as RyskStore) ?? { watches: {}, notifications: [] };
  const stamp = new Date().toISOString();
  let changed = false;
  for (const wallet of history.wallets)
    for (const network of ['ethereum', 'hyperevm'] as const) {
      if (!supportsRysk(network)) continue;
      const rules = wallet.alerts?.filter(
        (a) =>
          a.network === network &&
          a.protocol === 'rysk' &&
          a.rules.rysk?.enabled &&
          a.positionId.split(':')[1] === wallet.address.toLowerCase() &&
          !store.watches[a.positionId]?.settled,
      );
      if (!rules?.length) continue;
      const client = makeClient(network);
      const r = await client
        .getBlockNumber()
        .then((block) =>
          readRysk(
            client,
            getAddress(wallet.address),
            block,
            network,
            rules.map((a) => BigInt(a.positionId.split(':')[2])),
          ),
        )
        .catch(() => null);
      for (const a of rules)
        observe(
          store,
          a.positionId,
          a.updatedAt,
          stamp,
          r?.positions.find((p) => p.id === a.positionId),
          a.rules.rysk,
        );
      changed = true;
    }
  if (changed && (await files.write(path, store, previous?.version ?? null)) !== 'ok')
    throw Error('Rysk observation conflict');
}
await track();
