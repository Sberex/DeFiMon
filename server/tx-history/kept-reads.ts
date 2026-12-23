import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { NetworkId } from '../../src/types.js';
import { RpcError, type Rpc } from './rpc.js';

/** What a node answered about one past block: its result, or `null` where the contract refused the call. */
type Kept = [block: number, result: unknown];
interface File { version: 1; reads: Record<string, Kept> }
const VERSION = 1;
/** Where the block stands in the parameters of the reads that never change once the block is final. */
const BLOCK_AT: Record<string, number> = { eth_call: 1, eth_getBalance: 1, eth_getCode: 1, eth_getBlockByNumber: 0 };
const refusal = (error: unknown) => error instanceof RpcError && /revert/i.test(error.message);

/**
 * Reads of past blocks, kept between the daily rebuilds of one wallet. A history of nine years checks every coin at more
 * than a hundred month starts and every position at each of its moves: the same questions about the same blocks each day,
 * and a past block never answers differently. Only answers the last rebuild needed are kept, and only for blocks that are final.
 */
export function createKeptReads(dir: string, wallet: string) {
  const open = new Map<NetworkId, Promise<{ reads: Map<string, Kept>; used: Set<string> }>>();
  const path = (n: NetworkId) => join(dir, `${wallet.toLowerCase()}-reads-${n}.json.gz`);
  const load = (n: NetworkId) => {
    if (!open.has(n)) open.set(n, readFile(path(n)).then(body => JSON.parse(gunzipSync(body).toString('utf8')) as File).then(f => f.version === VERSION ? Object.entries(f.reads) : [])
      .catch(() => [] as [string, Kept][]).then(rows => ({ reads: new Map(rows), used: new Set<string>() })));
    return open.get(n)!;
  };
  return {
    wrap(n: NetworkId, rpc: Rpc): Rpc {
      return { url: rpc.url, call: async <T,>(method: string, params: unknown[]): Promise<T> => {
        const where = BLOCK_AT[method], tag = where === undefined ? undefined : params[where];
        // A block with all its transactions is large and asked once.
        if (typeof tag !== 'string' || !tag.startsWith('0x') || (method === 'eth_getBlockByNumber' && params[1] !== false)) return rpc.call<T>(method, params);
        const { reads, used } = await load(n), key = createHash('sha256').update(`${method}${JSON.stringify(params)}`).digest('base64url').slice(0, 24), kept = reads.get(key);
        used.add(key);
        if (kept) { if (kept[1] === null) throw new RpcError('execution reverted (kept)'); return kept[1] as T; }
        try {
          const result: unknown = await rpc.call(method, params);
          // Of a block only its number and time are asked here.
          if (result !== null && result !== undefined) reads.set(key, [parseInt(tag, 16), method === 'eth_getBlockByNumber' ? { number: (result as { number: string }).number, timestamp: (result as { timestamp: string }).timestamp } : result]);
          return result as T;
        } catch (error) { if (refusal(error)) reads.set(key, [parseInt(tag, 16), null]); throw error; }
      } };
    },
    /** Writes what this rebuild used, up to the last block that is final. */
    async save(n: NetworkId, finalBlock: number): Promise<void> {
      if (!open.has(n)) return;
      const { reads, used } = await load(n), file: File = { version: VERSION, reads: Object.fromEntries([...used].flatMap(key => { const kept = reads.get(key); return kept && kept[0] <= finalBlock ? [[key, kept]] : []; })) };
      await mkdir(dir, { recursive: true }); const tmp = `${path(n)}.${process.pid}.tmp`;
      await writeFile(tmp, gzipSync(JSON.stringify(file))); await rename(tmp, path(n));
    },
  };
}
