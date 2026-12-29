import 'dotenv/config';
import { getAddress } from 'viem';
import { makeClient } from '../server/rpc.js';
import { checkHashes, verify } from '../server/rysk/discovery.js';
import { readRysk, supportsRysk } from '../server/rysk/reader.js';
import { rememberWallets } from './remember-wallets.js';
const [network, address] = process.argv.slice(2);
if (!supportsRysk(network) || !address) throw Error('Usage: npm run check:rysk -- ethereum|hyperevm 0xWallet');
try {
  const client = makeClient(network, undefined, undefined, { retryCount: 0 });
  const block = await client.getBlockNumber();
  await verify(client, network, block);
  await checkHashes(client, network, block);
  const r = await readRysk(client, getAddress(address), block, network);
  console.log(JSON.stringify(r, null, 2));
  if (
    r.status === 'error' ||
    r.unknownVaults.length ||
    Number(r.counter) !== r.positions.length ||
    r.positions.some((p) => p.state === 'unknown')
  )
    process.exitCode = 1;
} catch (e) {
  console.error('Rysk verification failed', (e as Error).name);
  process.exitCode = 1;
}
await rememberWallets([address]);
