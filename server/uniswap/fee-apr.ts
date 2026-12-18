import { decodeEventLog, decodeFunctionData, decodeFunctionResult, encodeAbiParameters, formatUnits, keccak256, parseAbi, parseAbiParameters, toEventSelector, toHex, zeroAddress, type Address, type Hex } from 'viem';
import type { FeeAprQuote, FeeAprRequest } from '../../src/uniswap-fee-apr.js';
import { uniswapCapitalValuationPeriodHours } from '../../src/app-config.js';
import { tradingFeeApr } from '../../src/uniswap-fee-apr.js';
import { networks } from '../networks.js';
import { uniswapDeployments, v3Deployments, supportsUniswap } from './deployments.js';
import { nftAbi, tokenAbi, v2Abi, v3Abi, v4Abi } from './abis.js';
import { accruedFees, insideGrowth, liquidityAmounts, unpackTicks } from './math.js';
import { FeeHistory, historicalPriceAt, historicalPrices, HistoryUnavailable, WINDOW_SECONDS, workers, type HistoryBlock } from './fee-history-data.js';

const extra = parseAbi([
  'function feeTo() view returns(address)', 'function kLast() view returns(uint256)', 'function liquidity() view returns(uint128)',
  'function getLiquidity(bytes32) view returns(uint128)',
  'function modifyLiquidity((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key,(int24 tickLower,int24 tickUpper,int256 liquidityDelta,bytes32 salt) params,bytes hookData) returns(int256 callerDelta,int256 feesAccrued)',
]);
const v2Events = parseAbi([
  'event Transfer(address indexed from,address indexed to,uint256 value)',
  'event Swap(address indexed sender,uint256 amount0In,uint256 amount1In,uint256 amount0Out,uint256 amount1Out,address indexed to)',
]);
const managerEvents = parseAbi([
  'event IncreaseLiquidity(uint256 indexed tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
  'event DecreaseLiquidity(uint256 indexed tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
  'event Collect(uint256 indexed tokenId,address recipient,uint256 amount0,uint256 amount1)',
]);
const transfers = parseAbi(['event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)']);
const flashEvents = parseAbi([
  'event Flash(address indexed sender,address indexed recipient,uint256 amount0,uint256 amount1,uint256 paid0,uint256 paid1)',
  'event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)',
  'event Mint(address sender,address indexed owner,int24 indexed tickLower,int24 indexed tickUpper,uint128 amount,uint256 amount0,uint256 amount1)',
  'event Burn(address indexed owner,int24 indexed tickLower,int24 indexed tickUpper,uint128 amount,uint256 amount0,uint256 amount1)',
  'event SetFeeProtocol(uint8 feeProtocol0Old,uint8 feeProtocol1Old,uint8 feeProtocol0New,uint8 feeProtocol1New)',
]);
const v4Events = parseAbi([
  'event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)',
  'event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)',
  'event ModifyLiquidity(bytes32 indexed id,address indexed sender,int24 tickLower,int24 tickUpper,int256 liquidityDelta,bytes32 salt)',
  'event Donate(bytes32 indexed id,address indexed sender,uint256 amount0,uint256 amount1)',
]);
const Q128 = 1n << 128n;
type RawAmounts = [bigint, bigint];
type Event = { name: string; args: any; block: bigint; index: number; transaction: Hex; raw: any };
type Snapshot = { block: HistoryBlock; liquidity: bigint; amounts: RawAmounts; receivable: RawAmounts; checkpoint?: RawAmounts; total?: bigint; feeOn?: boolean };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const call = (address: Address, abi: any, functionName: string, args: any[] = []) => ({ address, abi, functionName, args });
const selectors = (abi: readonly any[]) => abi.filter(a => a.type === 'event').map(e => toEventSelector(e));
const zero: RawAmounts = [0n, 0n];
function decode(logs: any[], abi: readonly any[]): Event[] {
  return logs.map(raw => {
    let value: any;
    try { value = decodeEventLog({ abi, data: raw.data, topics: raw.topics, strict: true }); }
    catch { throw new HistoryUnavailable('Historical liquidity events could not be decoded completely.'); }
    return { name: value.eventName, args: value.args, block: BigInt(raw.blockNumber), index: Number(BigInt(raw.logIndex)), transaction: raw.transactionHash, raw };
  });
}
export function integerSqrt(n: bigint): bigint {
  if (n < 0n) throw Error('Negative square root'); if (n < 2n) return n;
  let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x;
}
export function pendingV2ProtocolSupply(supply: bigint, reserve0: bigint, reserve1: bigint, kLast: bigint) {
  if (!kLast) return 0n;
  const root = integerSqrt(reserve0 * reserve1), old = integerSqrt(kLast);
  return root > old ? supply * (root - old) / (root * 5n + old) : 0n;
}
export function receivableFeeChange(before: RawAmounts, after: RawAmounts, collected: RawAmounts, releasedPrincipal: RawAmounts, excluded: RawAmounts = zero): RawAmounts {
  return [0, 1].map(i => after[i] - before[i] + collected[i] - releasedPrincipal[i] - excluded[i]) as RawAmounts;
}
export function donationShare(amount: bigint, position: bigint, active: bigint) {
  if (!position || !amount) return 0n;
  if (active < position || active <= 0n) throw new HistoryUnavailable('Donation-time active liquidity could not be verified.');
  return position * (amount * Q128 / active) / Q128;
}

export async function calculateUniswapFeeApr(request: FeeAprRequest, progress: (s: string) => void = () => {}, history = new FeeHistory(request.network)): Promise<FeeAprQuote> {
  const { network, wallet, version, pool } = request, d = uniswapDeployments[network];
  if (!supportsUniswap(network, version)) throw new HistoryUnavailable('No verified Uniswap deployment exists on this chain.');
  let chain: number;
  try { chain = await history.client.getChainId(); } catch { throw new HistoryUnavailable('The historical RPC connection is unavailable.'); }
  if (chain !== networks[network].id) throw new HistoryUnavailable('The historical RPC returned the wrong chain.');
  const end = await history.block(BigInt(request.block));
  if (end.timestamp > Date.now() / 1000 + 300 || Date.now() / 1000 - end.timestamp > 6 * 3600) throw new HistoryUnavailable('Refresh the wallet to request a current historical observation window.');
  progress('Locating the 30-day observation boundary');
  const start = await history.atTime(end.timestamp - WINDOW_SECONDS, end);
  const id = version === 2 ? undefined : BigInt(request.id), salt = id === undefined ? undefined : toHex(id, { size: 32 });
  let addresses: [Address, Address], lower = 0, upper = 0, mint: Event | undefined, pairFirstSupply: bigint | undefined;
  let events: Event[] = [], poolEvents: Event[] = [], donations: Event[] = [];
  let manager: Address = version === 3 ? v3Deployments[network]!.v3Manager : d!.v4Manager;
  if (version === 2) {
    const [factory, a, b, owned] = await history.calls(end.number, [call(pool, v2Abi, 'factory'), call(pool, v2Abi, 'token0'), call(pool, v2Abi, 'token1'), call(pool, v2Abi, 'balanceOf', [wallet])]);
    if (!same(factory, d!.factory) || owned <= 0n) throw new HistoryUnavailable('The wallet’s canonical Uniswap v2 LP ownership could not be verified.');
    const [pair] = await history.calls(end.number, [call(d!.factory, v2Abi, 'getPair', [a, b])]);
    if (!same(pair, pool)) throw new HistoryUnavailable('The historical pool does not match the official Uniswap factory.');
    addresses = [a, b];
    progress('Indexing v2 swaps and LP ownership changes');
    events = decode(await history.logs(pool, [selectors(v2Events)], start.number + 1n, end.number), v2Events);
    const code = await history.code(pool, start.number);
    if (!code || code === '0x') {
      pairFirstSupply = events.find(e => e.name === 'Transfer' && same(e.args.from, zeroAddress) && e.args.value > 0n)?.block;
      if (pairFirstSupply === undefined) throw new HistoryUnavailable('The newly deployed v2 pair’s first liquidity funding could not be verified.');
    }
  } else {
    const [owner] = await history.calls(end.number, [call(manager, nftAbi, 'ownerOf', [id])]);
    if (!same(owner, wallet)) throw new HistoryUnavailable('The wallet does not own this position at the analysis block.');
    if (version === 3) {
      const [p] = await history.calls(end.number, [call(manager, v3Abi, 'positions', [id])]);
      addresses = [p[2], p[3]]; lower = p[5]; upper = p[6];
      const [canonical] = await history.calls(end.number, [call(v3Deployments[network]!.v3Factory, v3Abi, 'getPool', [addresses[0], addresses[1], p[4]])]);
      if (!same(canonical, pool)) throw new HistoryUnavailable('The position does not match this canonical v3 pool.');
    } else {
      const [[key, info], core] = await history.calls(end.number, [call(manager, v4Abi, 'getPoolAndPositionInfo', [id]), call(manager, v4Abi, 'poolManager')]);
      if (!same(core, d!.poolManager) || !same(keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks])), pool)) throw new HistoryUnavailable('The v4 pool and PositionManager identities could not be verified.');
      if (!same(key.hooks, zeroAddress)) throw new HistoryUnavailable('This v4 pool uses a hook. A verified hook adapter is required to separate trading fees, donations and custom capital accounting.');
      addresses = [key.currency0, key.currency1]; [lower, upper] = unpackTicks(info);
    }
    progress('Verifying historical position ownership');
    const ownership = decode(await history.logs(manager, [selectors(transfers), null, null, salt!], start.number + 1n, end.number), transfers);
    if (ownership.some(e => !same(e.args.from, zeroAddress) && !same(e.args.from, e.args.to))) throw new HistoryUnavailable('This NFT changed owner during the window. Transaction-level ownership attribution is required before a wallet Fee APR can be verified.');
    mint = ownership.find(e => same(e.args.from, zeroAddress));
    if (mint && !same(mint.args.to, wallet)) throw new HistoryUnavailable('The position’s historical ownership is not attributable to this wallet.');
    if (!mint) {
      const [oldOwner] = await history.calls(start.number, [call(manager, nftAbi, 'ownerOf', [id])]);
      if (!same(oldOwner, wallet)) throw new HistoryUnavailable('Historical position ownership could not be verified.');
    }
    if (version === 3) {
      progress('Indexing liquidity changes, collections and non-trading fee sources');
      events = decode(await history.logs(manager, [selectors(managerEvents), salt!], start.number + 1n, end.number), managerEvents);
      poolEvents = decode(await history.logs(pool, [[toEventSelector(flashEvents[0])]], start.number + 1n, end.number), flashEvents);
    } else {
      progress('Indexing v4 fee realizations and donations');
      donations = decode(await history.logs(d!.poolManager, [[toEventSelector(v4Events[3])], pool], start.number + 1n, end.number), v4Events);
      // Swaps are already represented by fee growth. Only donation blocks need
      // full pool-event replay to establish their exact liquidity allocation.
      poolEvents = decode(await history.logs(d!.poolManager, [[toEventSelector(v4Events[2])], pool, `0x${manager.slice(2).toLowerCase().padStart(64, '0')}`], start.number + 1n, end.number), v4Events);
      events = poolEvents.filter(e => e.name === 'ModifyLiquidity' && same(e.args.sender, manager) && same(e.args.salt, salt!) && e.args.tickLower === lower && e.args.tickUpper === upper);
    }
  }
  if (version !== 2 && events.length > 4000) throw new HistoryUnavailable('Position modifications exceed the bounded historical analysis limit.');
  const decimals = await workers(addresses, async address => {
    if (same(address, zeroAddress)) return 18;
    const [value] = await history.calls(end.number, [call(address, tokenAbi, 'decimals')]);
    if (!Number.isInteger(value) || value < 0 || value > 36) throw new HistoryUnavailable('Token units could not be verified.'); return value as number;
  });
  const memo = new Map<string, Promise<Snapshot>>();
  function snapshot(block: HistoryBlock): Promise<Snapshot> {
    const key = String(block.number); if (memo.has(key)) return memo.get(key)!;
    const value = (async (): Promise<Snapshot> => {
      if (mint && block.number < mint.block) return { block, liquidity: 0n, amounts: [0n, 0n], receivable: [0n, 0n] };
      if (version === 2) {
        // Canonical V2 pairs are immutable. Before a verified first mint there
        // is no LP capital; an existing pair needs no repeated code discovery.
        if (pairFirstSupply !== undefined && block.number < pairFirstSupply) return { block, liquidity: 0n, amounts: [0n, 0n], receivable: [0n, 0n], total: 0n };
        const [reserves, supply, balance, kLast, feeTo, balance0, balance1] = await history.calls(block.number, [call(pool, v2Abi, 'getReserves'), call(pool, v2Abi, 'totalSupply'), call(pool, v2Abi, 'balanceOf', [wallet]), call(pool, extra, 'kLast'), call(d!.factory, extra, 'feeTo'), call(addresses[0], tokenAbi, 'balanceOf', [pool]), call(addresses[1], tokenAbi, 'balanceOf', [pool])]);
        const feeOn = !same(feeTo, zeroAddress), effective = supply + (feeOn ? pendingV2ProtocolSupply(supply, reserves[0], reserves[1], kLast) : 0n);
        if (balance < 0n || supply < balance || (balance > 0n && effective === 0n)) throw new HistoryUnavailable('Historical v2 ownership shares could not be verified.');
        return { block, liquidity: balance, total: supply, feeOn, amounts: effective ? [BigInt(balance) * BigInt(balance0) / BigInt(effective), BigInt(balance) * BigInt(balance1) / BigInt(effective)] : [0n, 0n], receivable: [0n, 0n] };
      }
      if (version === 3) {
        const [p, slot] = await history.calls(block.number, [call(manager, v3Abi, 'positions', [id]), call(pool, v3Abi, 'slot0')]);
        if (!same(p[2], addresses[0]) || !same(p[3], addresses[1]) || p[5] !== lower || p[6] !== upper) throw new HistoryUnavailable('Historical NFT identity or range changed.');
        let owed: RawAmounts = [p[10], p[11]];
        if (p[7] > 0n) {
          const [g0, g1, l, u] = await history.calls(block.number, [call(pool, v3Abi, 'feeGrowthGlobal0X128'), call(pool, v3Abi, 'feeGrowthGlobal1X128'), call(pool, v3Abi, 'ticks', [lower]), call(pool, v3Abi, 'ticks', [upper])]);
          owed = [accruedFees(p[7], insideGrowth(g0, l[2], u[2], slot[1], lower, upper), p[8], p[10]), accruedFees(p[7], insideGrowth(g1, l[3], u[3], slot[1], lower, upper), p[9], p[11])];
        }
        return { block, liquidity: p[7], amounts: p[7] ? liquidityAmounts(p[7], slot[0], lower, upper) : [0n, 0n], receivable: owed, checkpoint: [p[8], p[9]] };
      }
      const [state, slot, growth] = await history.calls(block.number, [call(d!.stateView, v4Abi, 'getPositionInfo', [pool, manager, lower, upper, salt]), call(d!.stateView, v4Abi, 'getSlot0', [pool]), call(d!.stateView, v4Abi, 'getFeeGrowthInside', [pool, lower, upper])]);
      return { block, liquidity: state[0], amounts: state[0] ? liquidityAmounts(state[0], slot[0], lower, upper) : [0n, 0n], receivable: state[0] ? [accruedFees(state[0], growth[0], state[1]), accruedFees(state[0], growth[1], state[2])] : [0n, 0n], checkpoint: [state[1], state[2]] };
    })();
    memo.set(key, value); return value;
  }
  const initial = await snapshot(start), final = await snapshot(end);
  // Prove the liquidity-event ledger reconciles with the end snapshot. Collection
  // events do not represent new fees or deployed capital by themselves.
  let ledger = initial.liquidity;
  for (const e of events) {
    if (version === 2) {
      if (e.name === 'Transfer') { if (same(e.args.to, wallet)) ledger += e.args.value; if (same(e.args.from, wallet)) ledger -= e.args.value; }
    } else if (version === 3) {
      if (e.name === 'IncreaseLiquidity') ledger += e.args.liquidity;
      if (e.name === 'DecreaseLiquidity') ledger -= e.args.liquidity;
    } else ledger += e.args.liquidityDelta;
    if (ledger < 0n) throw new HistoryUnavailable('The historical position-event ledger is incomplete.');
  }
  if (ledger !== final.liquidity) throw new HistoryUnavailable('Historical liquidity events do not reconcile with the on-chain ending balance.');
  const corrections = new Map<string, { collected: RawAmounts; principal: RawAmounts; excluded: RawAmounts }>();
  const correction = (block: bigint) => {
    const key = String(block); if (!corrections.has(key)) corrections.set(key, { collected: [0n, 0n], principal: [0n, 0n], excluded: [0n, 0n] }); return corrections.get(key)!;
  };
  if (version === 3) {
    for (const e of events) {
      const c = correction(e.block);
      if (e.name === 'Collect') { c.collected[0] += e.args.amount0; c.collected[1] += e.args.amount1; }
      if (e.name === 'DecreaseLiquidity') { c.principal[0] += e.args.amount0; c.principal[1] += e.args.amount1; }
    }
    // Fee growth includes flash fees and overpayments. Reconstruct active
    // liquidity and protocol-fee configuration at each flash before excluding it.
    let positionLiquidity = initial.liquidity, mod = 0;
    for (const block of [...new Set(poolEvents.map(e => e.block))]) {
      const [activeStart, slot] = await history.calls(block - 1n, [call(pool, extra, 'liquidity'), call(pool, v3Abi, 'slot0')]);
      let active = activeStart, tick = slot[1], protocol = [slot[5] & 15, slot[5] >> 4];
      const atBlock = decode(await history.logs(pool, [selectors(flashEvents)], block, block), flashEvents);
      for (const e of atBlock) {
        while (mod < events.length && (events[mod].block < block || (events[mod].block === block && events[mod].index < e.index))) {
          const m = events[mod++]; if (m.name === 'IncreaseLiquidity') positionLiquidity += m.args.liquidity; if (m.name === 'DecreaseLiquidity') positionLiquidity -= m.args.liquidity;
        }
        if (e.name === 'Swap') { active = e.args.liquidity; tick = e.args.tick; }
        if ((e.name === 'Mint' || e.name === 'Burn') && tick >= e.args.tickLower && tick < e.args.tickUpper) active += e.name === 'Mint' ? e.args.amount : -e.args.amount;
        if (e.name === 'SetFeeProtocol') protocol = [e.args.feeProtocol0New, e.args.feeProtocol1New];
        if (e.name === 'Flash' && tick >= lower && tick < upper && positionLiquidity > 0n) {
          for (const j of [0, 1]) {
            const paid = j === 0 ? e.args.paid0 : e.args.paid1, net = paid - (protocol[j] ? paid / BigInt(protocol[j]) : 0n);
            correction(block).excluded[j] += donationShare(net, positionLiquidity, active);
          }
        }
      }
    }
  }
  if (version === 4) {
    const realizations = new Set<Hex>();
    let positionLiquidity = initial.liquidity;
    for (const e of events) {
      if (positionLiquidity > 0n) realizations.add(e.transaction);
      positionLiquidity += e.args.liquidityDelta;
    }
    if (realizations.size > 512) throw new HistoryUnavailable('V4 fee realizations exceed the bounded transaction-replay limit.');
    let mod = 0; positionLiquidity = initial.liquidity;
    for (const block of [...new Set(donations.map(e => e.block))]) {
      const [activeStart, slot] = await history.calls(block - 1n, [call(d!.stateView, extra, 'getLiquidity', [pool]), call(d!.stateView, v4Abi, 'getSlot0', [pool])]);
      let active = activeStart, tick = slot[1];
      const atBlock = decode(await history.logs(d!.poolManager, [selectors(v4Events), pool], block, block), v4Events);
      for (const e of atBlock) {
        while (mod < events.length && (events[mod].block < block || (events[mod].block === block && events[mod].index < e.index))) positionLiquidity += events[mod++].args.liquidityDelta;
        if (e.name === 'Initialize') tick = e.args.tick;
        if (e.name === 'Swap') { active = e.args.liquidity; tick = e.args.tick; }
        if (e.name === 'Donate' && tick >= lower && tick < upper) {
          correction(block).excluded[0] += donationShare(e.args.amount0, positionLiquidity, active);
          correction(block).excluded[1] += donationShare(e.args.amount1, positionLiquidity, active);
        }
        if (e.name === 'ModifyLiquidity' && tick >= e.args.tickLower && tick < e.args.tickUpper) active += e.args.liquidityDelta;
        if (active < 0n || positionLiquidity < 0n) throw new HistoryUnavailable('V4 event-time liquidity could not be reconstructed.');
      }
      const [endingActive] = await history.calls(block, [call(d!.stateView, extra, 'getLiquidity', [pool])]);
      if (active !== endingActive) throw new HistoryUnavailable('Donation-block pool events do not reconcile with on-chain active liquidity.');
    }
    for (const transaction of realizations) {
      progress('Verifying v4 trading fees realized by liquidity actions');
      const emitted = events.filter(e => e.transaction === transaction);
      let trace: any;
      try {
        const [chainId, receipt] = await Promise.all([history.traceClient.getChainId(), history.traceClient.getTransactionReceipt({ hash: transaction })]);
        if (chainId !== networks[network].id || receipt.status !== 'success' || receipt.blockNumber !== emitted[0].block || receipt.blockHash !== (await history.block(emitted[0].block)).hash) throw new HistoryUnavailable('The v4 trace provider does not match the canonical liquidity transaction.');
        trace = await history.traceClient.request({ method: 'debug_traceTransaction' as any, params: [transaction, { tracer: 'callTracer', timeout: '20s' }] as any });
      }
      catch { throw new HistoryUnavailable('V4 liquidity or fee-collection actions occurred in this window. A call-trace-capable RPC is required to verify realized fees separately from principal.'); }
      if (!trace || trace.error) throw new HistoryUnavailable('The v4 transaction trace could not be verified.');
      const matching: { amounts: RawAmounts; delta: bigint }[] = [];
      const visit = (node: any) => {
        if (node.to && node.from && same(node.to, d!.poolManager) && same(node.from, manager)) {
          let decoded: any; try { decoded = decodeFunctionData({ abi: extra, data: node.input }); } catch { /* Other PoolManager methods are not fee realizations. */ }
          if (decoded?.functionName === 'modifyLiquidity') {
            const [key, params] = decoded.args;
            if (same(keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks])), pool) && params.tickLower === lower && params.tickUpper === upper && same(params.salt, salt!)) {
              if (node.error || !node.output) throw new HistoryUnavailable('A v4 fee realization trace is incomplete.');
              const output = decodeFunctionResult({ abi: extra, functionName: 'modifyLiquidity', data: node.output }) as [bigint, bigint];
              matching.push({ amounts: [BigInt.asIntN(128, output[1] >> 128n), BigInt.asIntN(128, output[1])], delta: params.liquidityDelta });
            }
          }
        }
        for (const child of node.calls ?? []) visit(child);
      };
      visit(trace);
      if (matching.length !== emitted.length || matching.some((m, i) => m.delta !== emitted[i].args.liquidityDelta || m.amounts.some(a => a < 0n))) throw new HistoryUnavailable('V4 transaction traces do not reconcile with the position’s liquidity events.');
      for (const m of matching) { const c = correction(emitted[0].block); c.collected[0] += m.amounts[0]; c.collected[1] += m.amounts[1]; }
    }
  }
  let observedStart = start.timestamp;
  if (mint) observedStart = (await history.block(mint.block)).timestamp;
  if (version === 2 && initial.liquidity === 0n) {
    const first = events.find(e => e.name === 'Transfer' && same(e.args.to, wallet) && e.args.value > 0n);
    if (!first) throw new HistoryUnavailable('The wallet’s first LP funding could not be located.'); observedStart = (await history.block(first.block)).timestamp;
  }
  if (observedStart >= end.timestamp) throw new HistoryUnavailable('The position has no elapsed capital-exposure interval yet.');
  const observedBlock = await history.atTime(observedStart, end);
  for (let i = 0; i < addresses.length; i++) if (!same(addresses[i], zeroAddress)) {
    const [oldDecimals] = await history.calls(observedBlock.number, [call(addresses[i], tokenAbi, 'decimals')]);
    if (oldDecimals !== decimals[i]) throw new HistoryUnavailable('Token units changed during the historical observation window.');
  }
  progress('Loading hourly historical USD prices');
  const prices = await Promise.all(addresses.map((address, i) => historicalPrices(network, address, decimals[i], observedStart, end.timestamp)));
  const usd = (raw: bigint, j: number, timestamp: number) => {
    if (raw === 0n) return 0;
    const value = Number(formatUnits(raw, decimals[j])) * historicalPriceAt(prices[j], timestamp);
    if (!Number.isFinite(value) || value < 0) throw new HistoryUnavailable('Historical income or capital exceeds supported valuation limits.'); return value;
  };
  const targets = capitalValuationTimestamps(start.timestamp, end.timestamp);
  let located = 0;
  progress(`Locating historical blocks every ${uniswapCapitalValuationPeriodHours} hours`);
  const blocks = await workers(targets, async t => { const b = await history.atTime(t, end); if (++located % 24 === 0) progress(`Historical block observations: ${located}/${targets.length}`); return b; });
  const grid = new Map(blocks.map(b => [String(b.number), b])); grid.set(String(end.number), end);
  const modifications = version === 2 ? events.filter(e => e.name === 'Transfer' && (same(e.args.from, wallet) || same(e.args.to, wallet))) : events.filter(e => version === 4 || e.name !== 'Collect');
  if (modifications.length > 4000) throw new HistoryUnavailable('Position modifications exceed the bounded historical snapshot limit.');
  for (const e of modifications) for (const n of [e.block - 1n, e.block]) if (n >= start.number) grid.set(String(n), await history.block(n));
  let completed = 0;
  progress(`Reading deployed capital and fee accrual every ${uniswapCapitalValuationPeriodHours} hours`);
  const ordered = [...grid.values()].sort((a, b) => Number(a.number - b.number));
  const snapshots = await workers(ordered, async b => { const state = await snapshot(b); if (++completed % 24 === 0) progress(`Historical position observations: ${completed}/${ordered.length}`); return state; });
  let feesUsd = 0, exposure = 0, eventIndex = 0;
  const adjusted = [...corrections.entries()].map(([block, value]) => ({ block: BigInt(block), ...value })).sort((a, b) => Number(a.block - b.block));
  if (version === 2) {
    let balance = initial.liquidity, supply = initial.total!, lastBlock: bigint | undefined, feeOn = false;
    for (const e of events) {
      if (e.name === 'Transfer') {
        if (same(e.args.from, zeroAddress)) supply += e.args.value;
        else if (same(e.args.to, zeroAddress)) supply -= e.args.value;
        if (same(e.args.to, wallet)) balance += e.args.value;
        if (same(e.args.from, wallet)) balance -= e.args.value;
      } else if (balance > 0n) {
        if (supply < balance || supply <= 0n) throw new HistoryUnavailable('Swap-time LP ownership shares could not be verified.');
        if (lastBlock !== e.block) { const [recipient] = await history.calls(e.block, [call(d!.factory, extra, 'feeTo')]); feeOn = !same(recipient, zeroAddress); lastBlock = e.block; }
        const at = (await history.block(e.block)).timestamp, rate = feeOn ? .0025 : .003;
        feesUsd += Number(balance) / Number(supply) * (usd(e.args.amount0In, 0, at) + usd(e.args.amount1In, 1, at)) * rate;
      }
    }
    if (supply !== final.total || balance !== final.liquidity) throw new HistoryUnavailable('Historical LP transfers do not reconcile with the ending total supply and wallet balance.');
  }
  for (let i = 1; i < snapshots.length; i++) {
    const before = snapshots[i - 1], after = snapshots[i];
    const capitalBefore = usd(before.amounts[0], 0, before.block.timestamp) + usd(before.amounts[1], 1, before.block.timestamp);
    const capitalAfter = usd(after.amounts[0], 0, after.block.timestamp) + usd(after.amounts[1], 1, after.block.timestamp);
    // Configured-period trapezoidal approximation, supplemented around every capital change.
    exposure += (capitalBefore + capitalAfter) / 2 * (after.block.timestamp - before.block.timestamp);
    if (version !== 2) {
      const changed = before.liquidity !== after.liquidity || (before.checkpoint && after.checkpoint && before.checkpoint.some((v, j) => v !== after.checkpoint![j]));
      if (changed && !events.some(e => e.block > before.block.number && e.block <= after.block.number)) throw new HistoryUnavailable('Historical fee checkpoints changed without matching liquidity or collection events. Event coverage is incomplete.');
      const collected: RawAmounts = [0n, 0n], principal: RawAmounts = [0n, 0n], excluded: RawAmounts = [0n, 0n];
      while (eventIndex < adjusted.length && adjusted[eventIndex].block <= after.block.number) {
        const e = adjusted[eventIndex++];
        if (e.block > before.block.number) for (const j of [0, 1]) { collected[j] += e.collected[j]; principal[j] += e.principal[j]; excluded[j] += e.excluded[j]; }
      }
      const earned = receivableFeeChange(before.receivable, after.receivable, collected, principal, excluded);
      if (earned.some(v => v < 0n)) throw new HistoryUnavailable('Historical fee accrual did not reconcile after excluding principal and non-trading income.');
      feesUsd += usd(earned[0], 0, after.block.timestamp) + usd(earned[1], 1, after.block.timestamp);
    }
  }
  let canonical;
  try { canonical = await history.blockClient.getBlock({ blockNumber: end.number }); } catch { throw new HistoryUnavailable('The analysis block’s canonical identity could not be rechecked.'); }
  if (canonical.hash !== end.hash) throw new HistoryUnavailable('The analysis block changed during historical reconstruction. Refresh to retry.');
  const apr = tradingFeeApr(feesUsd, exposure);
  if (apr === null) throw new HistoryUnavailable('A positive, fully valued deployed-capital exposure could not be verified.');
  const observedSeconds = end.timestamp - observedStart;
  return { apr, estimated: true, feesUsd, capitalUsdSeconds: exposure, averageCapitalUsd: exposure / observedSeconds, observedDays: observedSeconds / 86400,
    startTimestamp: start.timestamp, endTimestamp: end.timestamp, startBlock: String(start.number), endBlock: String(end.number), samples: snapshots.length,
    method: version === 2 ? 'v2_swap_share' : version === 3 ? 'v3_fee_growth_receivable_reconciliation' : 'v4_fee_growth_adjusted',
    note: `Historical Fee APR = trading fees in USD × 365 × 86400 ÷ time-weighted deployed-capital exposure. Hourly USD prices and ${uniswapCapitalValuationPeriodHours}-hour capital observations are estimated, with extra observations around liquidity changes. Includes out-of-range capital; excludes separately claimable fees from deployed capital. ${version === 2 ? 'V2 uses swap inputs and transaction-ordered LP ownership/supply; fee-on income uses the methodology’s approximate 0.25% effective LP fee, with pending protocol dilution included in capital.' : version === 3 ? 'V3 uses changes in accrued receivables plus collections minus released principal; flash fees and overpayments are excluded. This reconciles fee growth across liquidity changes without treating collected principal as fee income.' : 'V4 uses core fee-growth receivables plus trace-verified fee realizations, excluding event-time donations. Only verified standard pools without hooks are supported.'} Incentives, gas costs, token-price appreciation and future fee forecasts are excluded. ${observedSeconds < WINDOW_SECONDS - 60 ? 'The position is younger than 30 days; the actual shorter capital-exposure period is annualized.' : ''}`.trim() };
}

/** Include both window boundaries even when the period does not divide the window. */
export function capitalValuationTimestamps(start: number, end: number, hours = uniswapCapitalValuationPeriodHours): number[] {
  if (!Number.isInteger(hours) || hours < 1 || hours > 720 || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error('Invalid capital valuation interval.');
  const step = hours * 3600;
  const targets = Array.from({ length: Math.ceil((end - start) / step) }, (_, i) => start + i * step);
  targets.push(end);
  return targets;
}
