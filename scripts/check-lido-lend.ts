import 'dotenv/config';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { getAddress, isAddress } from 'viem';
import { makeClient } from '../server/rpc.js';
import { readLidoLend } from '../server/adapters/lido-lend.js';
import { rememberWallets } from './remember-wallets.js';
const wallet=process.argv[2];
if(!wallet||!isAddress(wallet,{strict:false})){console.error('Usage: npm run check:lido-lend -- 0xWallet');process.exitCode=1;}
else{
 if(process.env.HTTPS_PROXY||process.env.HTTP_PROXY)setGlobalDispatcher(new EnvHttpProxyAgent());
 try{
  const client=makeClient('ethereum');
  if(await client.getChainId()!==1)throw Error('Wrong network');
  const block=await client.getBlockNumber();
  console.log(JSON.stringify({blockNumber:String(block),...await readLidoLend(client,getAddress(wallet.toLowerCase()),block)},null,2));
 }catch{console.error('Lido Lend check failed. Check the Ethereum provider connection.');process.exitCode=1;}
}
await rememberWallets([wallet]);
