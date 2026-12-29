import 'dotenv/config';
import { isAddress } from 'viem';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { makeClient } from '../server/rpc.js';
import { aaveV4Deployment } from '../server/deployments/aave-v4.js';
import { isNetworkId } from '../src/networks.js';
import { networks } from '../server/networks.js';
import { readAaveV4 } from '../server/adapters/aave-v4.js';
import { rememberWallets } from './remember-wallets.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy) setGlobalDispatcher(new EnvHttpProxyAgent());
const wallet = process.argv[2];
const network = process.argv[3] ?? 'ethereum';
if (!wallet || !isAddress(wallet, {strict:false}) || !isNetworkId(network) || !networks[network].protocolIds.includes('aave-v4')) {
  console.error('Usage: npm run check:aave-v4 -- 0xWalletAddressWithKnownAaveV4Positions [ethereum|arc|base]');
  process.exitCode = 1;
} else {
  try {
    const client = makeClient(network);
    if (await client.getChainId() !== networks[network].id) throw new Error('Wrong network');
    const block = await client.getBlockNumber();
    const result = await readAaveV4(client, wallet, block, aaveV4Deployment(network));
    console.log(JSON.stringify({ block: String(block), ...result }, null, 2));
    if (result.status !== 'ok' || !result.positions.length) {
      console.error('The check did not verify a complete, nonempty Aave v4 portfolio. Inspect the reported coverage and warnings.');
      process.exitCode = 1;
    }
  } catch {
    console.error('Could not complete the live Aave v4 check. Verify this network’s RPC configuration and access.');
    process.exitCode = 1;
  }
}
await rememberWallets([wallet]);
