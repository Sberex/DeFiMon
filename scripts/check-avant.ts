import 'dotenv/config';
import { writeFile } from 'node:fs/promises';
import { createPublicClient, http, parseAbi, type Address } from 'viem';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { configuredTokenRegistry, evmChains } from '../server/token-registry.js';
import { savingsRateService } from '../server/savings-rates.js';
import { makeClient } from '../server/rpc.js';
import { isNetworkId } from '../src/networks.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
const tokens = ['avUSD', 'savUSD', 'avUSDx', 'avBTC', 'savBTC', 'avBTCx', 'avETH', 'savETH', 'avETHx'];
const extraRpcs: Record<string, string> = { avalanche: 'https://api.avax.network/ext/bc/C/rpc', linea: 'https://rpc.linea.build', berachain: 'https://rpc.berachain.com', katana: 'https://rpc.katana.network', megaeth: 'https://mainnet.megaeth.com/rpc', 'sei-v2': 'https://evm-rpc.sei-apis.com' };
const abi = parseAbi(['function name() view returns(string)', 'function symbol() view returns(string)', 'function decimals() view returns(uint8)']);
const networks = [...new Set(tokens.flatMap(token => Object.keys(configuredTokenRegistry[token].addresses)))];
const observations = await Promise.all(networks.map(async network => {
  const entries = tokens.flatMap(token => configuredTokenRegistry[token].addresses[network] ? [{ token, address: configuredTokenRegistry[token].addresses[network] as Address }] : []);
  try {
    const client = isNetworkId(network) ? makeClient(network) : createPublicClient({ transport: http(extraRpcs[network], { timeout: 15000, retryCount: 1 }) });
    if (await client.getChainId() !== evmChains[network].chainId) throw Error('Wrong chain');
    const blockNumber = await client.getBlockNumber();
    const result = await client.multicall({ multicallAddress: '0xcA11bde05977b3631167028862bE2a173976CA11', contracts: entries.flatMap(({ address }) => ['name', 'symbol', 'decimals'].map(functionName => ({ address, abi, functionName }))), blockNumber, allowFailure: true });
    return entries.map((entry, i) => {
      const [name, symbol, decimals] = result.slice(i * 3, i * 3 + 3);
      const verified = name.status === 'success' && symbol.status === 'success' && symbol.result === entry.token && decimals.status === 'success' && decimals.result === 18;
      return { ...entry, network, chainId: evmChains[network].chainId, blockNumber: String(blockNumber), status: verified ? 'verified' : 'unverified', name: name.status === 'success' ? name.result : null, symbol: symbol.status === 'success' ? symbol.result : null, decimals: decimals.status === 'success' ? decimals.result : null };
    });
  } catch { return entries.map(entry => ({ ...entry, network, chainId: evmChains[network].chainId, status: 'providerUnavailable' })); }
}));
const rates = await Promise.all(['savUSD', 'avUSDx'].map(async group => ({ group, ...await savingsRateService.quote(group, { network: 'ethereum' }) })));
const deployments = observations.flat();
const report = { checkedAt: new Date().toISOString(), sources: ['https://docs.avantprotocol.com/security/contract-addresses', 'https://docs.avantprotocol.com/overview/core-tokens', 'https://app.avantprotocol.com/transparency?product=avusd'], note: 'Only token contracts are registered. Issuance managers, bridge pools and adapters are not token addresses. Non-EVM deployments are outside token-matches.json. Arbitrum savUSD is also identified by the official app and confirmed on-chain.', deployments, rates };
await writeFile('analysis/avant-token-sources.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ deployments: deployments.length, verified: deployments.filter(d => d.status === 'verified').length, unresolved: deployments.filter(d => d.status !== 'verified'), rates: rates.map(r => ({ group: r.group, apr: r.apr, source: r.source })) }, null, 2));
if (deployments.some(d => d.status !== 'verified') || rates.some(r => r.apr === null)) process.exitCode = 1;
