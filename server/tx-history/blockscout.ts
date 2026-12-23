/**
 * Ethereum's public Blockscout (etherscan-style API, no key). The Ethereum scan reads logs that name the wallet, so it
 * cannot see moves of the native coin that leave no log: ETH sent to the wallet in a plain transaction, and ETH paid
 * to it from inside a contract (an internal transfer, as when a swap through a Uniswap v4 native-ETH pool pays out
 * ETH). This lists those transactions so the engine can read them too.
 */
export interface NativeMoves {
  /** Transactions the wallet sent or received, logs or not. */
  hashes: string[];
  /** Transactions in which a contract paid native coin to the wallet (or took it from it) internally. */
  internal: string[];
  /** How much each of those moved, in whole coins (out is negative), where the list says so. */
  amounts?: Map<string, number>;
}
const BLOCKSCOUT_API = 'https://eth.blockscout.com/api';
type Row = { hash?: string; transactionHash?: string; from?: string; to?: string; value?: string; isError?: string };
async function list(fetcher: typeof fetch, action: 'txlist' | 'txlistinternal', wallet: string, fromBlock: number, toBlock: number): Promise<Row[]> {
  const out: Row[] = [], offset = 1000;
  for (let page = 1; page <= 50; page++) {
    const url = `${BLOCKSCOUT_API}?module=account&action=${action}&address=${wallet}&startblock=${fromBlock}&endblock=${toBlock}&sort=asc&page=${page}&offset=${offset}`;
    const r = await fetcher(url, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`Blockscout ${action} answered ${r.status}`);
    const body = await r.json() as { status?: string; message?: string; result?: Row[] | string };
    // status "2": some internal transactions are not indexed yet; the rows it has are still returned.
    if (!Array.isArray(body.result)) { if (/no (transactions|internal transactions) found/i.test(body.message ?? '')) break; throw new Error(`Blockscout ${action}: ${body.message ?? 'no result'}`); }
    out.push(...body.result);
    if (body.result.length < offset) break;
  }
  return out;
}
export async function blockscoutNativeMoves(fetcher: typeof fetch, wallet: string, fromBlock: number, toBlock: number): Promise<NativeMoves> {
  const W = wallet.toLowerCase();
  const [txs, internal] = await Promise.all([list(fetcher, 'txlist', W, fromBlock, toBlock), list(fetcher, 'txlistinternal', W, fromBlock, toBlock)]);
  const hashes = txs.filter(t => t.hash && (t.from?.toLowerCase() === W || t.to?.toLowerCase() === W)).map(t => t.hash!.toLowerCase());
  const moved = internal.filter(t => t.isError !== '1' && BigInt(t.value ?? '0') > 0n && (t.to?.toLowerCase() === W || t.from?.toLowerCase() === W)).map(t => (t.transactionHash ?? t.hash ?? '').toLowerCase()).filter(Boolean);
  return { hashes: [...new Set(hashes)], internal: [...new Set(moved)] };
}
