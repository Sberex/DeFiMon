/**
 * Live, read-only check of the rate after a loan (docs/lending/interest-rate-models.md): every market that lends one coin against
 * another on one network. Where the protocol's own contract can say what the rate would be, its answer is compared.
 *   npm run check:loan-rates -- ethereum wstETH USDC
 */
import 'dotenv/config';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Address, type Hex } from 'viem';
import { loanCost, useOf } from '../src/loan-rate.js';
import type { MarketAlternative } from '../src/market-comparison.js';
import type { NetworkId } from '../src/types.js';
import { morphoCoreAbi, morphoIrmAbi, morphoMulticallAbi } from '../server/abis/morpho.js';
import { EULER_YEAR_SECONDS } from '../server/euler.js';
import { marketReaders } from '../server/market-search.js';
import { expandTargets } from '../server/market-readers.js';
import { marketProtocolIds } from '../server/networks.js';
import { perSecondApr, rayApr } from '../server/rates.js';
import { makeClient } from '../server/rpc.js';
import { configuredTokenRegistry } from '../server/token-registry.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
const [network = 'ethereum', supply = 'wstETH', borrow = 'USDC'] = process.argv.slice(2) as [NetworkId, string, string];
const address = (name: string) => /^0x[0-9a-f]{40}$/i.test(name) ? name : configuredTokenRegistry[name]?.addresses[network];
const supplied = address(supply), borrowed = address(borrow);
if (!supplied || !borrowed) throw new Error(`Use two names from config/token-matches.json, or two addresses, that exist on ${network}.`);
const client = makeClient(network), block = await client.getBlockNumber(), warnings = new Set<string>();
const abi = parseAbi([
  'function getBorrowRate(uint256) view returns (uint64)', 'function interestRateModel() view returns (address)', 'function computeInterestRateView(address,uint256,uint256) view returns (uint256)', 'function cash() view returns (uint256)', 'function totalBorrows() view returns (uint256)',
  'function getAsset(uint256) view returns ((uint120 liquidity,uint120 realizedFees,uint8 decimals,uint120 addedShares,uint120 swept,int200 premiumOffsetRay,uint120 drawnShares,uint120 premiumShares,uint16 liquidityFee,uint120 drawnIndex,uint96 drawnRate,uint40 lastUpdateTimestamp,address underlying,address irStrategy,address reinvestmentController,address feeReceiver,uint200 deficitRay))',
  'function calculateInterestRate(uint256,uint256,uint256,uint256,uint256) view returns (uint256)', 'function monetary_policy() view returns (address)', 'function future_rate(address,int256,int256) view returns (uint256)', 'function future_rate(int256,int256) view returns (uint256)',
  'function getPool() view returns (address)', 'function ADDRESSES_PROVIDER() view returns (address)', 'function getPoolDataProvider() view returns (address)', 'function getInterestRateStrategyAddress(address) view returns (address)',
  'function calculateInterestRates((uint256 unbacked,uint256 liquidityAdded,uint256 liquidityTaken,uint256 totalDebt,uint256 reserveFactor,address reserve,bool usingVirtualBalance,uint256 virtualUnderlyingBalance)) view returns (uint256,uint256)',
]);
const read = (to: string, functionName: string, args: unknown[] = []) => client.readContract({ address: to as Address, abi, functionName, args, blockNumber: block } as never) as Promise<never>;
/** The rate the protocol's own contract gives for `loan` more borrowed, in the coin's smallest units. Null where it has no such function. */
async function contractSays(m: MarketAlternative, loan: bigint, decimals: number): Promise<number | null> {
  const model = m.loanRate!, raw = (coins: number) => BigInt(Math.round(coins * 10 ** decimals)), debt = raw(model.borrowed), all = raw(model.supplied), [family, , ...rest] = model.pool.split(':'), at = rest[0]!;
  if (family === 'comet') return perSecondApr(await read(at, 'getBorrowRate', [(debt + loan) * 10n ** 18n / all]));
  if (family === 'euler') { const [irm, cash, owed] = await Promise.all([read(at, 'interestRateModel'), read(at, 'cash') as Promise<bigint>, read(at, 'totalBorrows') as Promise<bigint>]); return Number(await read(irm, 'computeInterestRateView', [at, cash - loan, owed + loan])) / 1e27 * EULER_YEAR_SECONDS; }
  if (family === 'curve') { const policy = await read(at, 'monetary_policy'); return perSecondApr(await read(policy, 'future_rate', [at, 0n, loan]).catch(() => read(policy, 'future_rate', [0n, loan]))); }
  if (family === 'aave4') { const [hub, id] = at.split('/') as [string, string], a = await read(hub, 'getAsset', [BigInt(id)]) as { liquidity: bigint; swept: bigint; irStrategy: string }; return rayApr(await read(a.irStrategy, 'calculateInterestRate', [BigInt(id), a.liquidity - loan, debt + loan, 0n, a.swept])) * (model.factor ?? 1); }
  if (family === 'aave3' && m.protocol !== 'Spark') {
    const data = await read(await read(at, 'ADDRESSES_PROVIDER'), 'getPoolDataProvider'), strategy = await read(data, 'getInterestRateStrategyAddress', [rest[1]]);
    return rayApr((await read(strategy, 'calculateInterestRates', [{ unbacked: 0n, liquidityAdded: 0n, liquidityTaken: loan, totalDebt: debt + loan, reserveFactor: 0n, reserve: rest[1], usingVirtualBalance: true, virtualUnderlyingBalance: all - debt }]))[1]);
  }
  if (family === 'morpho') {
    const id = rest[1] as Hex, core = at as Address, params = await client.readContract({ address: core, abi: morphoCoreAbi, functionName: 'idToMarketParams', args: [id], blockNumber: block });
    if (/^0x0{40}$/.test(params.irm)) return 0;
    const accrue = { target: core, allowFailure: false, callData: encodeFunctionData({ abi: morphoCoreAbi, functionName: 'accrueInterest', args: [params] }) }, together = async (calls: typeof accrue[]) => decodeFunctionResult({ abi: morphoMulticallAbi, functionName: 'aggregate3', data: (await client.call({ to: '0xcA11bde05977b3631167028862bE2a173976CA11', data: encodeFunctionData({ abi: morphoMulticallAbi, functionName: 'aggregate3', args: [calls] }), blockNumber: block })).data! });
    const state = decodeFunctionResult({ abi: morphoCoreAbi, functionName: 'market', data: (await together([accrue, { target: core, allowFailure: false, callData: encodeFunctionData({ abi: morphoCoreAbi, functionName: 'market', args: [id] }) }]))[1]!.returnData });
    const after = await together([accrue, { target: params.irm, allowFailure: false, callData: encodeFunctionData({ abi: morphoIrmAbi, functionName: 'borrowRateView', args: [params, { ...state, totalBorrowAssets: state.totalBorrowAssets + loan }] }) }]);
    return perSecondApr(decodeFunctionResult({ abi: morphoIrmAbi, functionName: 'borrowRateView', data: after[1]!.returnData }));
  }
  return null;
}
const target = expandTargets([{ id: 'check', network, supplied, borrowed, ownNetworkOnly: true }], network).map(t => ({ ...t, discovery: true }));
const percent = (n: number | null) => n === null ? 'unknown' : `${(n * 100).toFixed(3)}%`;
let wrong = 0;
await Promise.all(marketProtocolIds(network).map(async id => {
  const source = marketReaders[id]; if (!source) return;
  const rows = await source.read(client, network, block, target, w => warnings.add(`${source.name}: ${w}`)).catch(() => { warnings.add(`${source.name}: could not be read`); return []; });
  const markets = [...new Map(rows.filter(r => r.borrowApr !== null).map(r => [`${r.market}:${r.route ?? ''}`, r])).values()];
  const lines = await Promise.all(markets.map(async m => {
    const decimals = m.liquidity?.decimals ?? 0, raw = BigInt(m.liquidity?.rawAmount ?? 0), parts = m.loanRate && raw > 0n ? [raw / 100n, raw / 2n, raw * 99n / 100n] : [];
    const worked = await Promise.all(parts.map(async loan => { const after = loanCost(m, Number(loan) / 10 ** decimals)!.after, contract = await contractSays(m, loan, decimals).catch(() => null); if (after === null || contract !== null && Math.abs(after - contract) > Math.max(1e-4, contract * .002)) wrong++; return `${percent(after)}${contract === null ? '' : ` (contract ${percent(contract)})`}`; }));
    return `  ${m.label.slice(0, 44).padEnd(44)} now ${percent(m.borrowApr)}  ${m.loanRate ? `${m.loanRate.model}${m.loanRate.estimated ? ', estimated' : ''}, use ${(useOf(m.loanRate.borrowed, m.loanRate.supplied) * 100).toFixed(1)}% of ${Math.round(m.loanRate.supplied).toLocaleString('en-US')}` : 'RATE AFTER A LOAN UNKNOWN'}${worked.length ? `; after borrowing 1%, 50%, 99% of what is free: ${worked.join(', ')}` : ''}`;
  }));
  if (lines.length) console.log([`${source.name}: ${markets.length} markets, ${markets.filter(m => m.loanRate).length} with a rate model`, ...lines].join('\n'));
}));
for (const w of warnings) console.log(`note: ${w}`);
console.log(wrong ? `${wrong} rates after a loan differ from the contract.` : 'Every rate after a loan that a contract could confirm agrees with it.');
process.exitCode = wrong ? 1 : 0;
