import type { Rpc } from './rpc.js';
import type { RawLog } from './types.js';
/**
 * Coins must add up (DeFiMon Manifest rule 19): for every coin, the balance at one month start plus what the known
 * transactions moved must equal the balance at the next. Where it does not, a transaction is missing: an index left it
 * out, or a native coin arrived from inside a contract without an event. The block where the balance stops matching is
 * found by halving the interval, and the transaction in that block is read like any other.
 */
export interface Mark { block: number; amount: number }
export interface KnownMove { block: number; amount: number }
const PADDED = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
const hex = (n: number) => `0x${n.toString(16)}`;
/** Largest rounding error allowed between a balance read on chain and the sum of its moves. */
const tolerance = (marks: Mark[], known: KnownMove[]) => 1e-9 * Math.max(1, ...marks.map(m => Math.abs(m.amount)), ...known.map(k => Math.abs(k.amount)));
/**
 * Blocks in which a balance changed without a known transaction, oldest first. `minimum` is the smallest difference
 * worth looking for, in token units. At most `limit` blocks are returned.
 */
export async function unexplainedBlocks(marks: Mark[], known: KnownMove[], balanceAt: (block: number) => Promise<number | null>, minimum: number, limit = 20): Promise<{ block: number; amount: number }[]> {
  const out: { block: number; amount: number }[] = [], slack = Math.max(minimum, tolerance(marks, known));
  const moves = [...known].sort((a, b) => a.block - b.block);
  const moved = (after: number, upTo: number) => moves.reduce((s, m) => m.block > after && m.block <= upTo ? s + m.amount : s, 0);
  for (let i = 1; i < marks.length && out.length < limit; i++) {
    let from = marks[i - 1]!; const to = marks[i]!;
    while (out.length < limit) {
      const gap = to.amount - from.amount - moved(from.block, to.block);
      if (Math.abs(gap) < slack) break;
      let lo = from, hi = to;
      while (hi.block - lo.block > 1) {
        const block = Math.floor((lo.block + hi.block) / 2), amount = await balanceAt(block);
        if (amount === null) return out;
        if (Math.abs(amount - lo.amount - moved(lo.block, block)) < slack) lo = { block, amount }; else hi = { block, amount };
      }
      out.push({ block: hi.block, amount: hi.amount - lo.amount - moved(lo.block, hi.block) });
      from = hi;
    }
  }
  return out;
}
/** Transactions in one block that moved this token to or from the wallet. */
export async function tokenTransactionsIn(rpc: Rpc, token: string, wallet: string, block: number, transferTopic: string): Promise<string[]> {
  const w = PADDED(wallet); return eventTransactionsIn(rpc, token, block, [[transferTopic, w], [transferTopic, null, w]]);
}
/** Transactions in one block in which a contract named the wallet as the owner of a stake (second indexed value). */
export const stakeTransactionsIn = (rpc: Rpc, contract: string, wallet: string, block: number) => eventTransactionsIn(rpc, contract, block, [[null, null, PADDED(wallet)]]);
async function eventTransactionsIn(rpc: Rpc, address: string, block: number, filters: (string | null)[][]): Promise<string[]> {
  const found = await Promise.all(filters.map(topics => rpc.call<RawLog[]>('eth_getLogs', [{ address, fromBlock: hex(block), toBlock: hex(block), topics }])));
  return [...new Set(found.flat().map(l => l.transactionHash.toLowerCase()))];
}
type BlockTx = { hash: string; from: string; to: string | null; value: string; input: string };
/**
 * The transaction in one block that most likely moved the wallet's native coin: sent by or to the wallet, or, for a
 * payment made inside a contract, the only one whose call data names the wallet.
 */
export async function nativeTransactionIn(rpc: Rpc, wallet: string, block: number): Promise<{ hash: string; direct: boolean } | null> {
  const full = await rpc.call<{ transactions: BlockTx[] } | null>('eth_getBlockByNumber', [hex(block), true]), w = wallet.toLowerCase();
  const txs = full?.transactions ?? [], direct = txs.find(t => t.to?.toLowerCase() === w && BigInt(t.value) > 0n) ?? txs.find(t => t.from.toLowerCase() === w);
  if (direct) return { hash: direct.hash.toLowerCase(), direct: true };
  const naming = txs.filter(t => t.input.toLowerCase().includes(w.slice(2)));
  return naming.length === 1 ? { hash: naming[0]!.hash.toLowerCase(), direct: false } : null;
}
