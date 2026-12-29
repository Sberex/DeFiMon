import 'dotenv/config';
import { isAddress } from 'viem';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { makeClient } from '../server/rpc.js';
import { readEthena } from '../server/adapters/ethena.js';
import { rememberWallets } from './remember-wallets.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
const wallet = process.argv[2];
if (!isAddress(wallet ?? '', {strict:false})) { console.error('Usage: npm run check:ethena -- 0xWallet'); process.exitCode=1; }
else try {
  const client=makeClient('ethereum'); if(await client.getChainId()!==1) throw Error('Wrong chain');
  const block=await client.getBlockNumber(); console.log(JSON.stringify({block:String(block),...await readEthena(client,wallet as `0x${string}`,block)},null,2));
} catch { console.error('Ethena positions could not be checked. Verify the Ethereum RPC connection.'); process.exitCode=1; }
await rememberWallets([wallet]);
