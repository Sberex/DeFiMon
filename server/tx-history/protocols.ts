import { protocolDeployment } from './protocol-deployments.js';
import type { NetworkId } from '../../src/types.js';
import type { ProtocolUseRow } from '../../src/wallet-months.js';
import { networks } from '../networks.js';
import type { ChainReads } from './chain-reads.js';
import type { Rpc } from './rpc.js';
import type { ChainTx } from './types.js';

/**
 * Protocols the wallet used, found while reading its transactions, so History can list the ones DeFiMon does not
 * support. Every contract the wallet dealt with in a transaction (the contract it called, the other side of its token
 * transfers, contracts whose events name the wallet) is identified by its verified source name (Sourcify) or, for a
 * token, its symbol, and grouped into a protocol.
 */
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const APPROVAL = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
const ZERO = '0x0000000000000000000000000000000000000000';

/** One contract the wallet dealt with in one transaction, and the wallet's token flows with it (+ received, − sent). */
export interface ContractUse {
  network: NetworkId; address: string; hash: string; time: number; flows: { token: string; amount: number }[];
  /** The engine booked this transaction into a position it rebuilds (Aave, Morpho, Fluid…): a contract here is a route to it. */
  handled?: boolean;
}

/** Contracts the wallet dealt with in a transaction (spam transactions are not passed in). */
export async function contractUses(item: ChainTx, network: NetworkId, wallet: string, reads: ChainReads, isSpam: (token: string) => boolean): Promise<ContractUse[]> {
  const W = wallet.toLowerCase(), padded = W.slice(2).padStart(64, '0'), out = new Map<string, ContractUse>();
  const use = (address: string) => {
    const a = address.toLowerCase();
    if (a === W || a === ZERO) return null;
    let u = out.get(a); if (!u) { u = { network, address: a, hash: item.hash, time: item.timestamp, flows: [] }; out.set(a, u); }
    return u;
  };
  if (item.tx.from.toLowerCase() === W && item.tx.to) {
    const u = use(item.tx.to);
    if (u && BigInt(item.tx.value) > 0n && item.receipt.status === '0x1') u.flows.push({ token: 'native', amount: -Number(BigInt(item.tx.value)) / 1e18 });
  }
  if (item.receipt.status !== '0x1') return [...out.values()];
  for (const l of item.receipt.logs) {
    const t0 = l.topics[0];
    if (t0 === TRANSFER && l.topics.length === 3) {
      const from = `0x${l.topics[1]!.slice(26)}`.toLowerCase(), to = `0x${l.topics[2]!.slice(26)}`.toLowerCase(), token = l.address.toLowerCase();
      if ((from === W) === (to === W) || isSpam(token)) continue;
      const u = use(from === W ? to : from); if (!u) continue;
      let decimals = 18; try { decimals = (await reads.token(token)).decimals; } catch { /* default */ }
      u.flows.push({ token, amount: (to === W ? 1 : -1) * Number(BigInt(l.data === '0x' ? 0 : l.data)) / 10 ** decimals });
    } else if (t0 !== APPROVAL && t0 !== TRANSFER && (l.topics.slice(1).some(t => t.toLowerCase().endsWith(padded)) || l.data.toLowerCase().includes(padded))) {
      use(l.address);
    }
  }
  return [...out.values()];
}

/** DeFiMon support: rebuilt from transactions, read by Wallet overview only, a swap or bridge route (nothing is held there), not supported, or plumbing. */
export type ProtocolStatus = ProtocolUseRow['status'];
interface Rule { test: RegExp; protocol: string; kind: string; status: ProtocolStatus }
// Contract names (Sourcify, implementation name for proxies) and token symbols. First match wins.
const rules: Rule[] = [
  { test: /^(Permit2|AllowanceTransfer|Multicall\d*|EntryPoint\w*|Safe\w*|GnosisSafe\w*|Simple7702Account|\w*7702\w*|\w*MSCA|ModularAccount\w*|LightAccount|Kernel|CoinbaseSmartWallet|WETH9?|WrappedEther|WETH\w*|Wrapped\w*Ether)$/i, protocol: 'Wallet and token plumbing', kind: 'Infrastructure', status: 'infrastructure' },
  { test: /^(PT|YT|SY|PLP|LPT)-|^Pendle|^ActionSwap|^Action\w+Pendle/i, protocol: 'Pendle', kind: 'Yield', status: 'overview' },
  { test: /^EVault$|EthereumVaultConnector|^EVC$|Euler/i, protocol: 'Euler', kind: 'Lending', status: 'rebuilt' },
  { test: /^Fraxlend|^FraxUnifiedFarm|^veFXS|^(StakedFrax|sFRAX|StakedFrxETH|sfrxETH|frxETHMinter)$/i, protocol: 'Frax', kind: 'Lending and savings', status: 'rebuilt' },
  { test: /Synthetix|^RewardEscrow/i, protocol: 'Synthetix', kind: 'Borrowing', status: 'rebuilt' },
  { test: /^(g\()?yb-|^(YB|veYB)$|Yieldbasis/i, protocol: 'Yieldbasis', kind: 'Liquidity', status: 'rebuilt' },
  { test: /-gauge$|^LiquidityGauge/i, protocol: 'Curve gauges', kind: 'Rewards', status: 'rebuilt' },
  { test: /Spark|^sp[A-Z]/, protocol: 'Spark', kind: 'Lending', status: 'overview' },
  { test: /^(stUSDS|sUSDS|USDS|DAI|sDAI|SKY|MKR)$|Usds|Sky|DssPsm|LitePsm|DaiJoin|Maker/i, protocol: 'Sky', kind: 'Savings', status: 'overview' },
  { test: /^(USDe|sUSDe|ENA|sENA)$|StakedUSDe|Ethena/i, protocol: 'Ethena', kind: 'Savings', status: 'overview' },
  { test: /Lista|Moolah/i, protocol: 'Lista DAO', kind: 'Lending', status: 'overview' },
  { test: /LlamaLend|OneWayLending|^Controller$/i, protocol: 'Curve LlamaLend', kind: 'Lending', status: 'overview' },
  { test: /Aave|^a(Eth|Arb|Pla|Bas|Opt|Pol|Ava)[A-Z]|^variableDebt|^(L2)?Pool(Instance)?$|^LendingPool(Core)?$|^stkGHO$|^(Variable)?DebtToken\w*|^AToken\w*|^(Spoke|Hub)(Instance)?$|WrappedTokenGateway/i, protocol: 'Aave', kind: 'Lending', status: 'rebuilt' },
  { test: /Morpho|MetaMorpho|^VaultV2|Bundler|VaultBundles|GeneralAdapter/i, protocol: 'Morpho', kind: 'Lending', status: 'rebuilt' },
  // Lenders with Compound v2's code are read by Wallet overview and not rebuilt. Flux is named by its addresses, because its coins are called like Fluid's.
  { test: /^C(Erc20|Ether)(Delegat\w*)?$|^c(DAI|ETH|USDC|USDT|UNI|WBTC|COMP)$/, protocol: 'Compound v2', kind: 'Lending', status: 'overview' },
  { test: /^VBep20|^VBNB$|^v(BNB|BTC|DAI|TRX|USDT|USDC|BUSD)$/, protocol: 'Venus', kind: 'Lending', status: 'overview' },
  { test: /^Qi(Avax|Erc20)|^qi[A-Z]/, protocol: 'BENQI', kind: 'Lending', status: 'overview' },
  { test: /^MErc20/, protocol: 'Moonwell', kind: 'Lending', status: 'overview' },
  // Yearn, PancakeSwap and GMX are not rebuilt; named, so that each is one line of the list.
  { test: /^yv[A-Z]|^yVault/, protocol: 'Yearn', kind: 'Vaults', status: 'unsupported' },
  { test: /^Pancake|^Cake/, protocol: 'PancakeSwap', kind: 'Swaps and liquidity', status: 'unsupported' },
  { test: /^GM$|^GMX/, protocol: 'GMX', kind: 'Trading', status: 'unsupported' },
  { test: /Comet|Compound|^c[A-Z]\w+v3$/i, protocol: 'Compound', kind: 'Lending', status: 'rebuilt' },
  { test: /Fluid|^f[A-Z]{2,}/, protocol: 'Fluid', kind: 'Lending', status: 'rebuilt' },
  { test: /Lido|^(wstETH|stETH)$|WstETH|StETH|WithdrawalQueue/i, protocol: 'Lido', kind: 'Staking', status: 'rebuilt' },
  { test: /Uniswap|UniversalRouter|PoolManager|PositionManager|SwapRouter|V3Pool|V2Pair|^UNI-V[23]/i, protocol: 'Uniswap', kind: 'Swaps and liquidity', status: 'rebuilt' },
  { test: /^Distributor$|MerklDistributor/i, protocol: 'Merkl', kind: 'Rewards', status: 'rebuilt' },
  { test: /GPv2|CoW/i, protocol: 'CoW Swap', kind: 'Swap route', status: 'route' },
  { test: /Kyber|MetaAggregationRouter/i, protocol: 'KyberSwap', kind: 'Swap route', status: 'route' },
  { test: /AggregationRouter|1inch|LimitOrderProtocol/i, protocol: '1inch', kind: 'Swap route', status: 'route' },
  { test: /Settler|ExchangeProxy|ZeroEx/i, protocol: '0x', kind: 'Swap route', status: 'route' },
  { test: /Odos/i, protocol: 'Odos', kind: 'Swap route', status: 'route' },
  { test: /Augustus|Paraswap|Velora/i, protocol: 'Velora (ParaSwap)', kind: 'Swap route', status: 'route' },
  { test: /Enso/i, protocol: 'Enso', kind: 'Swap route', status: 'route' },
  { test: /Bebop|JamSettlement/i, protocol: 'Bebop', kind: 'Swap route', status: 'route' },
  { test: /^DexRouter|OKX/i, protocol: 'OKX DEX', kind: 'Swap route', status: 'route' },
  { test: /Balancer/i, protocol: 'Balancer', kind: 'Swap route', status: 'route' },
  { test: /Curve|^\w+-f$|StableSwap|Tricrypto|CryptoSwap|Vyper_contract/i, protocol: 'Curve', kind: 'Swap route', status: 'route' },
  { test: /LiFi|LIFI/i, protocol: 'LI.FI', kind: 'Bridge', status: 'route' },
  { test: /Stargate/i, protocol: 'Stargate', kind: 'Bridge', status: 'route' },
  { test: /OFT|LayerZero|EndpointV2|SendUln|ReceiveUln|^OAdapter\w*$|^OUpgradeable$/i, protocol: 'LayerZero', kind: 'Bridge', status: 'route' },
  { test: /TokenMessenger|MessageTransmitter|TokenMinter|CCTP/i, protocol: 'Circle CCTP', kind: 'Bridge', status: 'route' },
  { test: /CCIP|OnRamp|OffRamp|Burn\w*MintTokenPool|LockReleaseTokenPool/i, protocol: 'Chainlink CCIP', kind: 'Bridge', status: 'route' },
  { test: /Across|SpokePool/i, protocol: 'Across', kind: 'Bridge', status: 'route' },
  { test: /Relay(Receiver|Depository)|^Relay/i, protocol: 'Relay', kind: 'Bridge', status: 'route' },
];

/** Identity of a contract: verified name, token symbol, or nothing (an account without code is not a contract). */
export interface ContractIdentity { contract: boolean; name: string | null; symbol: string | null }
export type NameCache = Record<string, ContractIdentity>;

/** Names that say nothing about the protocol (a proxy whose implementation is not verified, a generic helper). */
const GENERIC = /^(TransparentUpgradeableProxy|ERC1967Proxy|\w*Proxy|Router|Helper|Executor|Vault|Token|Adapter)$/i;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
/** Readable name: the token symbol when the source name is generic, the address when nothing is known. */
export function displayName(id: ContractIdentity, address: string): string {
  if (id.name && !GENERIC.test(id.name)) return id.name;
  if (id.symbol) return id.symbol;
  return id.name ? `${id.name} ${short(address)}` : `Unknown contract ${short(address)}`;
}
export function classifyContract(id: ContractIdentity, address: string, network?: NetworkId): { protocol: string; kind: string; status: ProtocolStatus } {
  const deployment = network && protocolDeployment(network, address);
  if (deployment) return deployment;
  for (const value of [id.symbol, id.name]) {
    if (!value) continue;
    const rule = rules.find(r => r.test.test(value));
    if (rule) return { protocol: rule.protocol, kind: rule.kind, status: rule.status };
  }
  return { protocol: displayName(id, address), kind: id.symbol ? 'Token or vault' : 'Unknown', status: 'unsupported' };
}

/** Verified contract name from Sourcify (the implementation's name for a proxy), with Ethereum's Blockscout as a fallback. */
async function sourceName(network: NetworkId, address: string, fetcher: typeof fetch): Promise<string | null> {
  try {
    const r = await fetcher(`https://sourcify.dev/server/v2/contract/${networks[network].id}/${address}?fields=compilation.name,proxyResolution`, { signal: AbortSignal.timeout(20_000) });
    if (r.ok) {
      const b = await r.json() as { compilation?: { name?: string }; proxyResolution?: { isProxy?: boolean; implementations?: { name?: string }[] } };
      const impl = b.proxyResolution?.isProxy ? b.proxyResolution.implementations?.find(i => i.name)?.name : undefined;
      if (impl || b.compilation?.name) return impl ?? b.compilation!.name!;
    }
  } catch { /* try the next source */ }
  if (network === 'ethereum') {
    try {
      const r = await fetcher(`https://eth.blockscout.com/api/v2/addresses/${address}`, { signal: AbortSignal.timeout(20_000) });
      if (r.ok) { const b = await r.json() as { name?: string | null; implementations?: { name?: string | null }[] }; return b.implementations?.find(i => i.name)?.name ?? b.name ?? null; }
    } catch { /* unnamed */ }
  }
  return null;
}

export async function identifyContract(network: NetworkId, address: string, rpc: Rpc, reads: ChainReads, fetcher: typeof fetch, cache: NameCache): Promise<ContractIdentity> {
  const key = `${network}:${address}`;
  if (cache[key]) return cache[key]!;
  const code = await rpc.call<string>('eth_getCode', [address, 'latest']).catch(() => null);
  // No code, or an EIP-7702 delegation (0xef0100…): a person's account, not a protocol.
  if (code !== null && (code === '0x' || code.toLowerCase().startsWith('0xef0100'))) return (cache[key] = { contract: false, name: null, symbol: null });
  let symbol: string | null = null;
  try { const t = await reads.token(address); if (t.symbol && t.symbol !== address.slice(0, 8)) symbol = t.symbol; } catch { /* not a token */ }
  const name = await sourceName(network, address, fetcher);
  const id = { contract: true, name, symbol };
  // An unreadable contract is not cached, so the next run tries again.
  if (code !== null) cache[key] = id;
  return id;
}

/**
 * Groups the contracts the wallet used into protocols. `price(network, token, time)` values the wallet's flows.
 * Returns one row per protocol (plumbing left out), sorted: not supported first, then by money moved.
 */
export async function protocolsUsed(uses: ContractUse[], identify: (network: NetworkId, address: string) => Promise<ContractIdentity>,
  price: (network: NetworkId, token: string, time: number) => number | null): Promise<ProtocolUseRow[]> {
  const byContract = new Map<string, ContractUse[]>();
  for (const u of uses) { const k = `${u.network}:${u.address}`; byContract.set(k, [...(byContract.get(k) ?? []), u]); }
  const rows = new Map<string, ProtocolUseRow & { hashes: Set<string> }>();
  const queue = [...byContract.values()];
  const ids = new Map<string, ContractIdentity>();
  await Promise.all(Array.from({ length: 4 }, async () => { for (let list = queue.shift(); list; list = queue.shift()) ids.set(`${list[0]!.network}:${list[0]!.address}`, await identify(list[0]!.network, list[0]!.address)); }));
  for (const [key, list] of byContract) {
    const id = ids.get(key)!, { network, address } = list[0]!;
    if (!id.contract) continue;
    const c = classifyContract(id, address, network), matched = c.status !== 'unsupported';
    if (c.status === 'infrastructure') continue;
    // Not named by any rule: left out when every transaction with it was booked into a position the engine rebuilds
    // (bundlers and adapters on the way to Morpho, Aave…), or when no money moved with it (a token the wallet holds,
    // a contract that only logged the wallet's address).
    if (!matched && (list.every(u => u.handled) || list.every(u => !u.flows.length))) continue;
    const row = rows.get(c.protocol) ?? { protocol: c.protocol, kind: c.kind, status: c.status, networks: [], contracts: [], transactions: 0, sentUsd: 0, receivedUsd: 0, unpricedFlows: 0, firstTime: '', lastTime: '', exampleHash: '', hashes: new Set<string>() };
    if (!row.networks.includes(network)) row.networks.push(network);
    row.contracts.push({ network, address, name: displayName(id, address) });
    for (const u of list) {
      row.hashes.add(`${u.network}:${u.hash}`);
      const iso = new Date(u.time * 1000).toISOString();
      if (!row.firstTime || iso < row.firstTime) row.firstTime = iso;
      if (!row.lastTime || iso > row.lastTime) { row.lastTime = iso; row.exampleHash = u.hash; row.exampleNetwork = u.network; }
      for (const f of u.flows) {
        const p = price(u.network, f.token, u.time);
        if (p === null) { row.unpricedFlows++; continue; }
        if (f.amount < 0) row.sentUsd += -f.amount * p; else row.receivedUsd += f.amount * p;
      }
    }
    rows.set(c.protocol, row);
  }
  const order: ProtocolStatus[] = ['unsupported', 'overview', 'route', 'rebuilt'];
  return [...rows.values()].map(({ hashes, ...r }) => ({ ...r, transactions: hashes.size, sentUsd: Math.round(r.sentUsd * 100) / 100, receivedUsd: Math.round(r.receivedUsd * 100) / 100 }))
    // An unnamed contract with less than $1 moved (unpriced airdrops, dust) is noise, not a protocol.
    .filter(r => r.status !== 'unsupported' || r.sentUsd + r.receivedUsd >= 1)
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || (b.sentUsd + b.receivedUsd) - (a.sentUsd + a.receivedUsd) || b.transactions - a.transactions);
}
