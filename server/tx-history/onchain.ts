import { decodeFunctionResult, encodeFunctionData, parseAbi, type Address, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { aaveV4SpokeAbi } from '../abis/aave-v4.js';
import { morphoCoreAbi } from '../abis/morpho.js';
import { MULTICALL3, decodeAggregate3, encodeAggregate3, type LeanCall, type LeanResult } from '../lean-multicall.js';
import { isContractFault, type ChainReads } from './chain-reads.js';
import { isAaveV2 } from './labels.js';
import { DAI, vaultAmount, vaultCalls } from './maker-vaults.js';
import { smartVaultAt } from './fluid-smart.js';
import { heldInstrument, queueBalance } from './held.js';
import { stakeAmount, stakeCalls } from './monad-staking.js';
import { SUSD_KEY, loanLocation, synthetixLoans } from './synthetix.js';
import type { Rpc } from './rpc.js';
import { vaultCall, vaultCoins } from './rysk-options.js';
/**
 * What a position or wallet token really held at a past block (DeFiMon Manifest rules 4, 18, 19 and 20). The rebuild
 * works backwards from today with interest rates seen in logs, so its balances drift; at every month start they are
 * replaced with these reads, and the drift is booked as interest (a loan or deposit) or shown as Not classified.
 */
export interface MeasuredAmount {
  /** Token units, debt negative. Null when the read failed: the replay then keeps its own figure. */
  amount: number | null;
  /** False where a balance can only change through a transaction (wallet tokens, isolated collateral). */
  accrues: boolean;
}
export interface MeasureRequest { location: string; token: string }
const abi = parseAbi([
  // Synthetix v2, asked at the SNX coin.
  'function debtBalanceOf(address account, bytes32 currencyKey) view returns (uint256)',
  // Aave v1 LendingPool (aave/aave-protocol LendingPool.sol).
  'function getUserReserveData(address reserve, address user) view returns (uint256 aTokenBalance, uint256 borrowBalance, uint256 principal, uint256 rateMode, uint256 borrowRate, uint256 liquidityRate, uint256 originationFee, uint256 variableBorrowIndex, uint256 lastUpdate, bool asCollateral)',
  'function balanceOf(address) view returns (uint256)', 'function borrowBalanceOf(address) view returns (uint256)',
  'function collateralBalanceOf(address, address) view returns (uint128)', 'function debtOf(address) view returns (uint256)',
  'function userCollateralBalance(address) view returns (uint256)', 'function userBorrowShares(address) view returns (uint256)', 'function totalBorrow() view returns (uint128 amount, uint128 shares)',
  'function convertToAssets(uint256) view returns (uint256)', 'function user_state(address) view returns (uint256[4])',
  // Aave v3 Pool: the legacy reserve struct, still returned by v3.4 and later (aave-dao/aave-v3-origin IPool).
  'function getReserveData(address asset) view returns ((uint256 configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt))',
]);
/** Aave v2 LendingPool: the same function with the fields in another order (aave/protocol-v2 DataTypes.ReserveData). */
const aaveV2Abi = parseAbi(['function getReserveData(address asset) view returns ((uint256 configuration, uint128 liquidityIndex, uint128 variableBorrowIndex, uint128 currentLiquidityRate, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint8 id))']);
const VIRTUAL_SHARES = 10n ** 6n, VIRTUAL_ASSETS = 1n;
const ZERO = /^0x0{40}$/i;
const call = (target: string, functionName: string, args: readonly unknown[], from = abi as never): LeanCall => ({ target: target as Address, data: encodeFunctionData({ abi: from, functionName, args } as never) });
/** A uint256 result. A contract that did not exist yet answers with no data, which means nothing was held there. */
export function amountOf(result: LeanResult | undefined): bigint | null {
  if (!result?.success) return null;
  if (result.data === '0x') return 0n;
  return result.data.length >= 66 ? BigInt(result.data.slice(0, 66)) : null;
}
/** Ethereum's first block of the Constantinople upgrade (28 February 2019), which added the shift instructions. */
const CONSTANTINOPLE = 7_280_000;
interface Probe { request: MeasureRequest; accrues: boolean; calls: LeanCall[]; read(results: LeanResult[]): bigint | null | { shares: bigint; vault: string; debt: bigint }[] }
const sum = (parts: (bigint | null)[]) => parts.some(p => p === null) ? null : (parts as bigint[]).reduce((s, p) => s + p, 0n);
export interface OnchainContext {
  network: NetworkId; wallet: string; archive: Rpc; reads: ChainReads; wrappedNative: string;
  /** Euler v2 vaults used per holding (`<network>|euler:<account>|<asset>`): an account can use several vaults of one asset. */
  eulerVaults: Map<string, Set<string>>;
}
export function createOnchainReader(ctx: OnchainContext) {
  const { wallet, reads, network } = ctx;
  const once = new Map<string, Promise<unknown>>();
  const cached = <T,>(key: string, load: () => Promise<T>) => { if (!once.has(key)) once.set(key, load()); return once.get(key) as Promise<T>; };
  const aaveTokens = (pool: string, asset: string) => cached(`aave:${pool}:${asset}`, async () => {
    const read = (shape: unknown) => reads.call<{ aTokenAddress: string; stableDebtTokenAddress: string; variableDebtTokenAddress: string }>(shape as never, pool, 'getReserveData', [asset]);
    const r = isAaveV2(network, pool) ? await read(aaveV2Abi) : await read(abi);
    return r && !ZERO.test(r.aTokenAddress) ? { supply: r.aTokenAddress, debts: [r.variableDebtTokenAddress, r.stableDebtTokenAddress].filter(a => !ZERO.test(a)) } : null;
  });
  const spokeReserves = (spoke: string) => cached(`spoke:${spoke}`, async () => {
    const count = Number(await reads.call<bigint>(aaveV4SpokeAbi as never, spoke, 'getReserveCount') ?? 0n);
    return Promise.all(Array.from({ length: count }, async (_, i) => ({ id: BigInt(i), underlying: (await reads.aaveV4Reserve(spoke, BigInt(i)))?.underlying ?? null })));
  });
  async function probe(request: MeasureRequest): Promise<Probe | null> {
    const { location, token } = request, simple = (accrues: boolean, calls: LeanCall[], read: Probe['read']): Probe => ({ request, accrues, calls, read });
    if (location === 'wallet') return token === 'native' || token === 'usd' ? null : simple(false, [call(token, 'balanceOf', [wallet])], r => amountOf(r[0]));
    if (location.startsWith('aave3:')) {
      const t = await aaveTokens(location.slice(6), token); if (!t) return null;
      return simple(true, [t.supply, ...t.debts].map(a => call(a, 'balanceOf', [wallet])), r => sum(r.map((x, i) => { const v = amountOf(x); return v === null ? null : i ? -v : v; })));
    }
    if (location.startsWith('aave1:')) {
      // What is owed now, with interest, and the fee charged when the loan was taken.
      return simple(true, [call(location.slice(6), 'getUserReserveData', [token === ctx.wrappedNative ? '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' : token, wallet])], r => {
        const x = r[0]; if (!x?.success) return null; if (x.data === '0x') return 0n;
        const data = decodeFunctionResult({ abi, functionName: 'getUserReserveData', data: x.data }); return -(data[1] + data[6]);
      });
    }
    if (location.startsWith('synthetix:')) {
      const s = synthetixLoans(network); if (!s || location !== loanLocation(s.snx) || token !== s.susd) return null;
      return simple(true, [call(s.snx, 'debtBalanceOf', [wallet, SUSD_KEY])], r => { const v = amountOf(r[0]); return v === null ? null : -v; });
    }
    if (location.startsWith('maker:')) return simple(token === DAI, vaultCalls(location), r => vaultAmount(r, token === DAI ? 'loan' : 'pledged'));
    if (location.startsWith('aave4:')) {
      const spoke = location.slice(6), ids = (await spokeReserves(spoke)).filter(r => r.underlying === token); if (!ids.length) return null;
      return simple(true, ids.flatMap(r => [call(spoke, 'getUserSuppliedAssets', [r.id, wallet], aaveV4SpokeAbi as never), call(spoke, 'getUserTotalDebt', [r.id, wallet], aaveV4SpokeAbi as never)]),
        r => sum(r.map((x, i) => { const v = amountOf(x); return v === null ? null : i % 2 ? -v : v; })));
    }
    if (location.startsWith('comet:')) {
      const comet = location.slice(6), base = await reads.cometBase(comet);
      if (base === token) return simple(true, [call(comet, 'balanceOf', [wallet]), call(comet, 'borrowBalanceOf', [wallet])], r => { const s = amountOf(r[0]), b = amountOf(r[1]); return s === null || b === null ? null : s - b; });
      return simple(false, [call(comet, 'collateralBalanceOf', [wallet, token])], r => amountOf(r[0]));
    }
    if (location.startsWith('morpho:')) {
      const [, core, id] = location.split(':') as [string, string, string], market = await reads.morphoMarket(core, id); if (!market) return null;
      const params = await cached(`params:${core}:${id}`, () => reads.call<object>(morphoCoreAbi as never, core, 'idToMarketParams', [id])); if (!params) return null;
      // Accrue inside the simulated call, so the debt includes interest up to this block and not up to the market's last use.
      const calls = [call(core, 'accrueInterest', [params], morphoCoreAbi as never), call(core, 'market', [id], morphoCoreAbi as never), call(core, 'position', [id, wallet], morphoCoreAbi as never)];
      return simple(token === market.loan, calls, r => {
        const m = r[1], p = r[2]; if (!m?.success || !p?.success) return null; if (p.data === '0x') return 0n;
        const state = decodeFunctionResult({ abi: morphoCoreAbi, functionName: 'market', data: m.data }), position = decodeFunctionResult({ abi: morphoCoreAbi, functionName: 'position', data: p.data });
        const supplied = position.supplyShares * (state.totalSupplyAssets + VIRTUAL_ASSETS) / (state.totalSupplyShares + VIRTUAL_SHARES);
        const owed = position.borrowShares ? (position.borrowShares * (state.totalBorrowAssets + VIRTUAL_ASSETS) + state.totalBorrowShares + VIRTUAL_SHARES - 1n) / (state.totalBorrowShares + VIRTUAL_SHARES) : 0n;
        return (token === market.loan ? supplied - owed : 0n) + (token === market.collateral ? position.collateral : 0n);
      });
    }
    if (location.startsWith('euler:')) {
      const account = location.slice(6), vaults = [...ctx.eulerVaults.get(`${network}|${location}|${token}`) ?? []]; if (!vaults.length) return null;
      return simple(true, vaults.flatMap(v => [call(v, 'balanceOf', [account]), call(v, 'debtOf', [account])]), r => {
        const parts = vaults.map((vault, i) => ({ vault, shares: amountOf(r[i * 2]), debt: amountOf(r[i * 2 + 1]) }));
        return parts.some(p => p.shares === null || p.debt === null) ? null : parts as { vault: string; shares: bigint; debt: bigint }[];
      });
    }
    if (location.startsWith('curve-loan:')) {
      const controller = location.slice('curve-loan:'.length), market = await reads.curveLoan(controller); if (!market) return null;
      // [collateral, collateral already traded into the borrowed coin, debt with interest, bands]
      return simple(token === market.borrowed, [call(controller, 'user_state', [wallet])], r => {
        const x = r[0]; if (!x?.success) return null; if (x.data === '0x') return 0n;
        const [collateral, converted, debt] = decodeFunctionResult({ abi, functionName: 'user_state', data: x.data });
        return token === market.borrowed ? converted - debt : token === market.collateral ? collateral : 0n;
      });
    }
    if (location.startsWith('fraxlend-loan:')) {
      const at = location.slice('fraxlend-loan:'.length), pair = await reads.fraxlendPair(at); if (!pair) return null;
      if (token === pair.collateral) return simple(false, [call(at, 'userCollateralBalance', [wallet])], r => amountOf(r[0]));
      if (token !== pair.asset) return null;
      // Loan shares × what one is worth. Interest since the pair was last used is not in it yet.
      return simple(true, [call(at, 'userBorrowShares', [wallet]), call(at, 'totalBorrow', [])], r => {
        const shares = amountOf(r[0]), total = r[1]; if (shares === null || !total?.success) return null; if (!shares || total.data === '0x') return 0n;
        const [amount, all] = decodeFunctionResult({ abi, functionName: 'totalBorrow', data: total.data }); return all ? -(shares * amount / all) : 0n;
      });
    }
    if (location.startsWith('monad-stake:')) return simple(true, stakeCalls(location.slice('monad-stake:'.length), wallet), stakeAmount);
    if (location.startsWith('rysk:')) { const c = vaultCall(network, wallet, location.slice(5)); return c && simple(false, [c], r => { const coins = vaultCoins(r[0]); return coins && (coins.get(token) ?? 0n); }); }
    if (location.startsWith('held:')) {
      const balance = heldInstrument(network, location.slice(5))?.balance; if (!balance) return null;
      return simple(false, [call(location.slice(5), balance.name, balance.args(wallet, token), balance.abi as never)], r => !r[0]?.success ? null : r[0].data === '0x' ? 0n : balance.amount(r[0].data));
    }
    if (location.startsWith('redeem:')) {
      // The shares waiting in an exit queue, where the queue says how many are the wallet's.
      const balance = queueBalance(network, location.slice(7)); if (!balance || balance.token !== token) return null;
      return simple(false, [call(location.slice(7), balance.name, balance.args(wallet, token), balance.abi as never)], r => !r[0]?.success ? null : r[0].data === '0x' ? 0n : balance.amount(r[0].data));
    }
    return null;
  }
  // Multicall3 exists on Ethereum since March 2022. For an earlier block the node is given its code for the one call, and
  // before February 2019 also the block number from which Ethereum knows every instruction in it. The balances stay those of
  // the block that was asked for, and so does its time, by which interest is counted.
  let first = Infinity;
  /** The answer, or null where the node cannot run the contract at that block. */
  async function multicallAt(data: Hex, block: number): Promise<Hex | null> {
    const at = `0x${block.toString(16)}`, request = { to: MULTICALL3, data };
    if (block >= first) return ctx.archive.call<Hex>('eth_call', [request, at]);
    const result = await ctx.archive.call<Hex>('eth_call', [request, at]).catch(error => { if (network === 'ethereum' && block < CONSTANTINOPLE) return '0x' as Hex; throw error; });
    if (result !== '0x') { first = Math.min(first, block); return result; }
    const code = await cached('multicall', () => ctx.archive.call<Hex>('eth_getCode', [MULTICALL3, 'latest']));
    const given = await ctx.archive.call<Hex>('eth_call', [request, at, { [MULTICALL3]: { code } }, ...(network === 'ethereum' && block < CONSTANTINOPLE ? [{ number: `0x${CONSTANTINOPLE.toString(16)}` }] : [])]).catch(() => '0x' as Hex);
    return given === '0x' ? null : given;
  }
  async function multicall(calls: LeanCall[], block: number): Promise<LeanResult[]> {
    const out: LeanResult[] = [];
    for (let i = 0; i < calls.length; i += 100) {
      const part = calls.slice(i, i + 100);
      const together = await multicallAt(encodeAggregate3(part), block);
      out.push(...together ? decodeAggregate3(together, part.length) : await Promise.all(part.map(c => ctx.archive.call<Hex>('eth_call', [{ to: c.target, data: c.data }, `0x${block.toString(16)}`])
        .then(data => ({ success: true as const, data }), error => { if (isContractFault(error)) return { success: false as const }; throw error; }))));
    }
    return out;
  }
  /** Reads every requested holding at one block. Holdings DeFiMon has no direct read for are left out of the result. */
  async function at(block: number, requests: MeasureRequest[]): Promise<Map<string, Map<string, MeasuredAmount>>> {
    const out = new Map<string, Map<string, MeasuredAmount>>();
    const put = (r: MeasureRequest, m: MeasuredAmount) => { const l = out.get(r.location) ?? new Map<string, MeasuredAmount>(); l.set(r.token, m); out.set(r.location, l); };
    // A network's first block: nobody has anything yet.
    if (block <= 1) { for (const r of requests) put(r, { amount: 0, accrues: r.location !== 'wallet' }); return out; }
    const fluid = [...new Set(requests.map(r => r.location).filter(l => /^fluid-nft-\d+$/.test(l)))];
    const probes = (await Promise.all(requests.filter(r => !fluid.includes(r.location)).map(probe))).filter((p): p is Probe => !!p);
    let results: LeanResult[] | null = null;
    try { results = await multicall(probes.flatMap(p => p.calls), block); } catch { /* the provider could not serve this block */ }
    const shares: { probe: Probe; parts: { vault: string; shares: bigint; debt: bigint }[] }[] = [];
    let next = 0;
    for (const p of probes) {
      const mine = results?.slice(next, next + p.calls.length); next += p.calls.length;
      const value = mine ? p.read(mine) : null;
      if (Array.isArray(value)) { shares.push({ probe: p, parts: value }); continue; }
      put(p.request, { amount: value === null ? null : Number(value) / 10 ** (await reads.token(p.request.token)).decimals, accrues: p.accrues });
    }
    if (shares.length) {
      const converted = await multicall(shares.flatMap(s => s.parts.map(p => call(p.vault, 'convertToAssets', [p.shares]))), block).catch(() => null);
      let i = 0;
      for (const s of shares) {
        const parts = s.parts.map(p => { const v = converted ? amountOf(converted[i++]) : null; return v === null ? null : v - p.debt; }), total = sum(parts);
        put(s.probe.request, { amount: total === null ? null : Number(total) / 10 ** (await reads.token(s.probe.request.token)).decimals, accrues: true });
      }
    }
    await Promise.all(fluid.map(async location => {
      const real = await smartVaultAt(ctx.archive.url, network, BigInt(location.slice('fluid-nft-'.length)), block, wallet);
      const amounts = new Map([...real ?? []].map(([t, v]) => [t === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' ? ctx.wrappedNative : t, v]));
      for (const token of new Set([...requests.filter(r => r.location === location).map(r => r.token), ...amounts.keys()])) put({ location, token }, { amount: real ? amounts.get(token) ?? 0 : null, accrues: true });
    }));
    return out;
  }
  return { at };
}
export type OnchainReader = ReturnType<typeof createOnchainReader>;
