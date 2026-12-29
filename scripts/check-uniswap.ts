import "dotenv/config";
import { isAddress, getAddress } from "viem";
import { networks as networkConfig } from "../server/networks.js";
import { makeClient } from "../server/rpc.js";
import { readUniswap } from "../server/uniswap/reader.js";
import { v3Deployments } from "../server/uniswap/deployments.js";
import { isNetworkId } from "../src/networks.js";
import { rememberWallets } from './remember-wallets.js';
const input = process.argv[2],
  selected = process.argv.slice(3);
if (!input || !isAddress(input, { strict: false }))
  throw Error(
    "Usage: npm run check:uniswap -- <wallet> [ethereum plasma arbitrum base bsc arc monad avalanche robinhood polygon optimism]",
  );
const networks = selected.length ? selected : Object.keys(v3Deployments);
for (const network of networks) {
  if (!isNetworkId(network)) throw Error("Unknown network");
  try {
    const client = makeClient(network),
      block = await client.getBlockNumber();
    if ((await client.getChainId()) !== networkConfig[network].id)
      throw Error("Wrong chain");
    const results = await readUniswap(
      client,
      getAddress(input.toLowerCase()),
      block,
      network,
    );
    console.log(JSON.stringify(results, null, 2));
  } catch {
    console.error(
      `${network}: Uniswap could not be checked. Check its RPC configuration.`,
    );
    process.exitCode = 1;
  }
}
await rememberWallets([input]);
