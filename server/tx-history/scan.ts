import parameters from '../../config/config.json' with { type: 'json' };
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
export const walletLogs = (rpc: Rpc, wallet: string, fromBlock: number, toBlock: number, maxRange: number, onProgress?: (done: number, total: number) => void) =>
  scanLogs(rpc, [1, 2, 3].map(position => ({ topics: [...Array<null>(position).fill(null), pad(wallet)] })), fromBlock, toBlock, maxRange, onProgress);
/** Every log that one of the filters finds, in the same way. */
export async function scanLogs(rpc: Rpc, filters: { address?: string; topics: (string | string[] | null)[] }[], fromBlock: number, toBlock: number, maxRange: number, onProgress?: (done: number, total: number) => void): Promise<RawLog[]> {
  if (!Number.isSafeInteger(maxRange) || maxRange < 1) throw new Error('Invalid log window');
  const out: RawLog[] = [], windows: [number, number][] = [];
  for (let a = fromBlock; a <= toBlock; a += maxRange) windows.push([a, Math.min(a + maxRange - 1, toBlock)]);
  let done = 0;
  async function scan([a, b]: [number, number]): Promise<RawLog[]> {
    try {
      const parts = await Promise.all(filters.map(f => rpc.call<RawLog[]>('eth_getLogs', [{ fromBlock: hex(a), toBlock: hex(b), ...f }])));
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
/** Token events of which a mass send holds thousands, almost all between other people: Transfer, Approval, TransferSingle and TransferBatch. */
const TOKEN_EVENTS = new Set(['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925',
  '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62', '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb']);
/** A transaction sent by somebody else with more events than this is read without the token events that do not name the wallet. */
const MASS_SEND = parameters.manifest.massSendEvents;
/**
 * Spam coins reach thousands of wallets in one transaction: five thousand of those on Base are gigabytes of other people's
 * transfers, more memory than the rebuild has. What is left out is only counted.
 */
export function withoutOthers(item: ChainTx, wallet: string): ChainTx {
  const own = wallet.toLowerCase().slice(2), logs = item.receipt.logs;
  if (logs.length <= MASS_SEND || item.tx.from.toLowerCase().endsWith(own)) return item;
  const counts = new Map<string, number>(), kept: RawLog[] = [];
  for (const l of logs) {
    if (!TOKEN_EVENTS.has(l.topics[0] ?? '') || l.topics.some(t => t.toLowerCase().endsWith(own)) || l.data.toLowerCase().includes(own)) { kept.push(l); continue; }
    const key = `${l.address}|${l.topics[0]}`; counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return kept.length === logs.length ? item : { ...item, receipt: { ...item.receipt, logs: kept }, others: [...counts].map(([key, n]) => { const [address, topic] = key.split('|') as [string, string]; return [address, topic, n]; }) };
}
/** Transactions read at the same time. Each is cut to what is needed before the next one starts. */
const AT_ONCE = 12;
/**
 * Receipt, transaction and block time for each hash; cached as one JSON file per transaction when `cacheDir` is set. All
 * wallets share the cache, so a mass send cut to one wallet has that wallet in its file name.
 */
export async function loadTransactions(rpc: Rpc, network: NetworkId, hashes: string[], wallet: string, cacheDir?: string, onProgress?: (done: number, total: number) => void): Promise<ChainTx[]> {
  if (cacheDir) await mkdir(cacheDir, { recursive: true });
  const blockTimes = new Map<number, number>(), out: ChainTx[] = new Array(hashes.length);
  async function load(hash: string): Promise<ChainTx> {
    const read = async (name: string) => { if (cacheDir) try { return JSON.parse(await readFile(join(cacheDir, name), 'utf8')) as ChainTx; } catch { /* not cached */ } return null; };
    const keep = async (item: ChainTx) => { if (cacheDir) await writeFile(join(cacheDir, item.others ? cut : whole), JSON.stringify(item)); return item; };
    const whole = `${hash}.json`, cut = `${hash}-${wallet.toLowerCase()}.json`, ready = await read(cut); if (ready) return ready;
    const saved = await read(whole); if (saved) { const item = withoutOthers(saved, wallet); return item === saved ? item : keep(item); }
    const [receipt, tx] = await Promise.all([rpc.call<RawReceipt>('eth_getTransactionReceipt', [hash]), rpc.call<RawTx>('eth_getTransactionByHash', [hash])]);
    if (!receipt || !tx) throw new Error(`Transaction ${hash} on ${network} could not be read.`);
    const block = parseInt(receipt.blockNumber, 16);
    let timestamp = blockTimes.get(block);
    if (timestamp === undefined) { timestamp = parseInt((await rpc.call<{ timestamp: string }>('eth_getBlockByNumber', [receipt.blockNumber, false])).timestamp, 16); blockTimes.set(block, timestamp); }
    return keep(withoutOthers({
      network, hash, block, index: parseInt(receipt.transactionIndex, 16), timestamp,
      tx: { hash, from: tx.from.toLowerCase(), to: tx.to?.toLowerCase() ?? null, value: tx.value, input: tx.input.slice(0, 10), transactionIndex: tx.transactionIndex, blockNumber: tx.blockNumber, gasPrice: tx.gasPrice },
      receipt: { ...receipt, from: receipt.from.toLowerCase(), to: receipt.to?.toLowerCase() ?? null, logs: receipt.logs.map(l => ({ address: l.address.toLowerCase(), topics: l.topics, data: l.data, logIndex: l.logIndex, transactionHash: l.transactionHash, blockNumber: l.blockNumber })) },
    }, wallet));
  }
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, hashes.length) }, async () => {
    // One transaction that cannot be read ends the network: the others are not asked in vain.
    try { while (next < hashes.length) { const at = next++; out[at] = await load(hashes[at]!); onProgress?.(++done, hashes.length); } } catch (error) { next = hashes.length; throw error; }
  }));
  return out;
}
