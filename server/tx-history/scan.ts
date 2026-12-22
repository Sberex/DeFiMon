import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NetworkId } from '../../src/types.js';
import type { ChainTx, RawLog, RawReceipt, RawTx } from './types.js';
import type { Rpc } from './rpc.js';
const hex = (n: number) => `0x${n.toString(16)}`;
const pad = (address: string) => `0x${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
/** Latest block at or before `timestamp` (binary search on block headers). */
export async function blockAtTime(rpc: Rpc, timestamp: number, hint?: { latest: number; latestTime: number; blockTime: number }): Promise<number> {
  const latestBlock = hint?.latest ?? parseInt(await rpc.call<string>('eth_blockNumber', []), 16);
  const time = async (b: number) => parseInt((await rpc.call<{ timestamp: string }>('eth_getBlockByNumber', [hex(b), false])).timestamp, 16);
  const latestTime = hint?.latestTime ?? await time(latestBlock);
  if (timestamp >= latestTime) return latestBlock;
  // Start from an estimate, then bisect.
  let lo = Math.max(0, Math.floor(latestBlock - (latestTime - timestamp) / (hint?.blockTime ?? 12) * 1.5)), hi = latestBlock;
  while (lo > 0 && await time(lo) > timestamp) lo = Math.max(0, lo - (hi - lo));
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (await time(mid) <= timestamp) lo = mid; else hi = mid; }
  return lo;
}
/** How far from the asked time an estimated block may lie. Rates are sampled once a day, so half an hour changes nothing. */
const CLOCK_TOLERANCE = 1_800;
/**
 * Block numbers for past times. A chain's block time changes (Base, Arbitrum) and a first block can carry the time 0
 * (Plasma, so the search starts at block 1): a straight line between two known blocks can be months off: every estimate is checked against the block's
 * own time and corrected until it is within half an hour. Blocks already seen narrow the next search. A time before the
 * chain started gives block 0, where nothing can be read.
 */
export function createBlockClock(rpc: Rpc): (timestamp: number) => Promise<number> {
  const seen: { t: number; b: number }[] = [], known = new Map<number, Promise<number>>();
  const timeOf = (b: number) => {
    if (!known.has(b)) known.set(b, rpc.call<{ timestamp: string }>('eth_getBlockByNumber', [hex(b), false]).then(x => {
      const t = parseInt(x.timestamp, 16); let i = seen.length; while (i > 0 && seen[i - 1]!.b > b) i--; seen.splice(i, 0, { t, b }); return t;
    }).catch(error => { known.delete(b); throw error; }));
    return known.get(b)!;
  };
  let ends: Promise<unknown> | null = null;
  return async timestamp => {
    await (ends ??= (async () => { await Promise.all([timeOf(1), rpc.call<string>('eth_blockNumber', []).then(x => timeOf(parseInt(x, 16)))]); })().catch(error => { ends = null; throw error; }));
    for (let step = 0; ; step++) {
      const at = seen.findIndex(x => x.t > timestamp); if (at === 0) return 0; if (at < 0) return seen[seen.length - 1]!.b;
      const lo = seen[at - 1]!, hi = seen[at]!;
      if (timestamp - lo.t <= CLOCK_TOLERANCE || hi.b - lo.b <= 1) return lo.b;
      // The straight line first; the middle every other time, so a chain with an odd start cannot make it crawl.
      const line = lo.b + Math.floor((timestamp - lo.t) * (hi.b - lo.b) / (hi.t - lo.t)), guess = Math.min(hi.b - 1, Math.max(lo.b + 1, step % 3 === 2 ? Math.floor((lo.b + hi.b) / 2) : line));
      if (Math.abs(await timeOf(guess) - timestamp) <= CLOCK_TOLERANCE) return guess;
    }
  };
}
/**
 * Every log where the wallet is an indexed topic (position 1, 2 or 3), window by window. A provider that refuses a
 * window as too wide makes the window shrink. Returns logs sorted by block and log index.
 */
export async function walletLogs(rpc: Rpc, wallet: string, fromBlock: number, toBlock: number, maxRange: number, onProgress?: (done: number, total: number) => void): Promise<RawLog[]> {
  if (!Number.isSafeInteger(maxRange) || maxRange < 1) throw new Error('Invalid log window');
  const topic = pad(wallet), out: RawLog[] = [], windows: [number, number][] = [];
  for (let a = fromBlock; a <= toBlock; a += maxRange) windows.push([a, Math.min(a + maxRange - 1, toBlock)]);
  let done = 0;
  async function scan([a, b]: [number, number]): Promise<RawLog[]> {
    try {
      const parts = await Promise.all([1, 2, 3].map(position => rpc.call<RawLog[]>('eth_getLogs', [{ fromBlock: hex(a), toBlock: hex(b), topics: [...Array(position).fill(null), topic] }])));
      return parts.flat();
    } catch (error) {
      const message = (error as Error).message;
      if (!stopped && b > a && !/rate limit|too many requests|quota|429/i.test(message) &&
          /range|too many|limit|exceed|10000 results|response size|timed out|timeout/i.test(message)) {
        const mid = Math.floor((a + b) / 2); return [...await scan([a, mid]), ...await scan([mid + 1, b])];
      }
      throw error;
    }
  }
  // Fast chains can span tens of thousands of windows. Keep only a few in flight
  // and stop dispatching work as soon as one fails.
  let next = 0, stopped = false;
  const worker = async () => {
    try {
      while (!stopped && next < windows.length) {
        const part = await scan(windows[next++]);
        out.push(...part);
        onProgress?.(++done, windows.length);
      }
    } catch (error) { stopped = true; throw error; }
  };
  await Promise.all(Array.from({length: Math.min(4, windows.length)},worker));
  const seen = new Set<string>();
  return out.filter(l => { const k = `${l.transactionHash}:${l.logIndex}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .map(l => ({ ...l, address: l.address.toLowerCase() }))
    .sort((x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16) || parseInt(x.logIndex, 16) - parseInt(y.logIndex, 16));
}
/** Receipt, transaction and block time for each hash; cached as one JSON file per transaction when `cacheDir` is set. */
export async function loadTransactions(rpc: Rpc, network: NetworkId, hashes: string[], cacheDir?: string, onProgress?: (done: number, total: number) => void): Promise<ChainTx[]> {
  if (cacheDir) await mkdir(cacheDir, { recursive: true });
  const blockTimes = new Map<number, number>();
  let done = 0;
  const tick = <T,>(v: T) => { onProgress?.(++done, hashes.length); return v; };
  return Promise.all(hashes.map(async hash => tick(await (async () => {
    const file = cacheDir ? join(cacheDir, `${hash}.json`) : null;
    if (file) { try { return JSON.parse(await readFile(file, 'utf8')) as ChainTx; } catch { /* not cached */ } }
    const [receipt, tx] = await Promise.all([rpc.call<RawReceipt>('eth_getTransactionReceipt', [hash]), rpc.call<RawTx>('eth_getTransactionByHash', [hash])]);
    if (!receipt || !tx) throw new Error(`Transaction ${hash} on ${network} could not be read.`);
    const block = parseInt(receipt.blockNumber, 16);
    let timestamp = blockTimes.get(block);
    if (timestamp === undefined) { timestamp = parseInt((await rpc.call<{ timestamp: string }>('eth_getBlockByNumber', [receipt.blockNumber, false])).timestamp, 16); blockTimes.set(block, timestamp); }
    const item: ChainTx = {
      network, hash, block, index: parseInt(receipt.transactionIndex, 16), timestamp,
      tx: { hash, from: tx.from.toLowerCase(), to: tx.to?.toLowerCase() ?? null, value: tx.value, input: tx.input.slice(0, 10), transactionIndex: tx.transactionIndex, blockNumber: tx.blockNumber, gasPrice: tx.gasPrice },
      receipt: { ...receipt, from: receipt.from.toLowerCase(), to: receipt.to?.toLowerCase() ?? null, logs: receipt.logs.map(l => ({ address: l.address.toLowerCase(), topics: l.topics, data: l.data, logIndex: l.logIndex, transactionHash: l.transactionHash, blockNumber: l.blockNumber })) },
    };
    if (file) await writeFile(file, JSON.stringify(item));
    return item;
  })())));
}
