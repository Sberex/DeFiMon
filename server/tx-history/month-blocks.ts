import type { NetworkId } from '../../src/types.js';
import type { PriceStore } from './price-cache.js';
import type { Rpc } from './rpc.js';

const FILE = 'month-blocks-v1.json', DAY = 86_400;
type Saved = { version: 1; blocks: Partial<Record<NetworkId, Record<string, number>>> };
interface Network { rpc: Rpc; blockTime: number; /** A block within half an hour of a time. */ near: (time: number) => Promise<number> }

/**
 * The last block before a time, exactly: balances read there must sit on the right side of every transaction. Month starts
 * never change, so they are kept between runs, for all wallets together: a history of nine years on ten networks asks for
 * about a thousand of them.
 */
export function createMonthBlocks(network: (n: NetworkId) => Network, store?: Pick<PriceStore, 'read' | 'write'>, now = () => Date.now() / 1000) {
  const found = new Map<string, Promise<number>>(), began = new Map<NetworkId, Promise<[number, number]>>(), fresh: [NetworkId, number, number][] = [];
  let saved: Promise<Saved> | null = null;
  const read = async (): Promise<Saved> => {
    try { const file = JSON.parse(await store?.read(FILE) ?? 'null') as Saved | null; if (file?.version === 1) return file; } catch { /* unreadable: found again */ }
    return { version: 1, blocks: {} };
  };
  async function search(n: NetworkId, t: number): Promise<number> {
    const { rpc, blockTime, near } = network(n), times = new Map<number, number>();
    const timeOf = async (b: number) => { if (!times.has(b)) times.set(b, parseInt((await rpc.call<{ timestamp: string }>('eth_getBlockByNumber', [`0x${b.toString(16)}`, false])).timestamp, 16)); return times.get(b)!; };
    // Before the network's first blocks there was nothing. Plasma's block 1 carries no time, so block 2 tells when it began.
    if (!began.has(n)) began.set(n, Promise.all([timeOf(1), timeOf(2)]));
    const [one, two] = await began.get(n)!; if (t <= two) return t <= one ? 0 : 1;
    const guess = Math.max(1, await near(t));
    let lo = guess, hi = guess, step = 64;
    while (lo > 0 && await timeOf(lo) >= t) { hi = lo; lo = Math.max(0, lo - Math.max(step, Math.ceil((await timeOf(lo) - t) / blockTime))); step *= 4; }
    if (hi === lo) {
      const latest = parseInt(await rpc.call<string>('eth_blockNumber', []), 16); step = 64;
      while (hi < latest && await timeOf(hi) < t) { lo = hi; hi = Math.min(latest, hi + Math.max(step, Math.ceil((t - await timeOf(hi)) / blockTime))); step *= 4; }
      if (hi === latest && await timeOf(hi) < t) return latest;
    }
    // Along the straight line between the two, then a little to its other side: blocks come at an uneven pace, and halving
    // the range takes about twice as many reads. The middle every third time, for a stretch where the pace changed.
    for (let i = 0, below = true; hi - lo > 1; i++) {
      const from = await timeOf(lo), line = lo + (hi - lo) * (t - from) / Math.max(1, await timeOf(hi) - from), aside = i % 3 === 1 ? (below ? 1 : -1) * Math.ceil((hi - lo) / 16) : 0;
      const at = Math.min(hi - 1, Math.max(lo + 1, i % 3 === 2 ? Math.floor((lo + hi) / 2) : Math.round(line + aside)));
      below = await timeOf(at) < t; if (below) lo = at; else hi = at;
    }
    return lo;
  }
  return {
    before(n: NetworkId, t: number): Promise<number> {
      const key = `${n}:${t}`;
      if (!found.has(key)) found.set(key, (async () => {
        const known = (await (saved ??= read())).blocks[n]?.[t]; if (known !== undefined) return known;
        const block = await search(n, t);
        // Kept only for a start of a day that is over for more than a day: such blocks are final on every network.
        if (t % DAY === 0 && t < now() - DAY) fresh.push([n, t, block]);
        return block;
      })());
      return found.get(key)!;
    },
    async save(): Promise<void> {
      if (!store || !fresh.length) return;
      const file = await (saved ??= read()); for (const [n, t, block] of fresh.splice(0)) (file.blocks[n] ??= {})[t] = block;
      await store.write(FILE, JSON.stringify(file));
    },
  };
}
