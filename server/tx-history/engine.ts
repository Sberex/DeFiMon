import { networkNames } from '../../src/networks.js';
import { overviewProtocols } from '../../src/risk-assessment.js';
import { closeAtOverview } from './closing.js';
import type { MerklRewards, NetworkId, Portfolio } from '../../src/types.js';
import { applyMerklApr } from '../../src/merkl-rates.js';
import type { LedgerFileRow, WalletMonthsReport } from '../../src/wallet-months.js';
import { checkTransaction, checkTransferToken, markUnsolicitedTokens, type HistoryTransfer, type TokenVerdict } from '../spam-tokens.js';
import { anchorFromPortfolio } from './anchor.js';
import { matchBridges } from './bridges.js';
import { createChainReads, type ChainReads } from './chain-reads.js';
import { txHistoryChain } from './chains.js';
import { interpretTransaction } from './interpret.js';
import { filePriceStore, type PriceStore } from './price-cache.js';
import { loadPrices } from './prices.js';
import { alchemyWalletTransactions } from './alchemy.js';
import { blockscoutNativeMoves, type NativeMoves } from './blockscout.js';
import { smartVaultAt } from './fluid-smart.js';
import { uniswapV3At, uniswapV4At } from './uniswap-v4.js';
import { txDetail, type TxDetail } from './tx-detail.js';
import { contractUses, identifyContract, protocolsUsed, type ContractUse, type NameCache } from './protocols.js';
import type { LedgerRow } from './rebuild.js';
import { rebuildNetwork, type RebuildResult } from './rebuild.js';
import { buildReport } from './report.js';
import { createRpc, type Rpc } from './rpc.js';
import { blockAtTime, loadTransactions, walletLogs } from './scan.js';
import { SCAN_STATE_VERSION, planScan, type ScanStore } from './scan-state.js';
import { holdingKey, splitKey, type InterpretedTx, type Location, type RawLog } from './types.js';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const WITHDRAWAL = '0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65';
/** One step of a rebuild, for the live tracker on History. `done`/`total` count windows, receipts or transactions. */
export interface RebuildProgressEvent { stage: 'scan' | 'receipts' | 'decode' | 'prices' | 'rebuild' | 'report'; network?: NetworkId; done?: number; total?: number }
export interface RebuildOptions {
  address: string; portfolio: Portfolio; /** The snapshot's saved Merkl result: its campaigns give Rewards APR per position for the latest month. */ rewards?: MerklRewards | null; anchorTime: number; anchorFile?: string | null; networks: NetworkId[];
  /** First day rebuilt (UTC midnight of the 1st of a month). */
  from: number; cacheDir?: string;
  /** Where the scanned wallet logs are kept between runs (Google Drive in the daily job, a local folder otherwise). */
  scanStore?: ScanStore;
  priceStore?: PriceStore;
  /** Names of contracts identified in earlier runs (`network:address` → identity), read and written back so each contract is looked up once. */
  nameCache?: { read(): Promise<NameCache | null>; write(cache: NameCache): Promise<void> };
  log?: (message: string) => void;
  /** Progress for the live tracker on History: stage per network (scan, receipts, decode), then prices, rebuild and report. */
  progress?: (event: RebuildProgressEvent) => void; fetcher?: typeof fetch;
}
/**
 * Category once native coin moved inside the transaction is known: tokens paid out for ETH paid back is a swap, not
 * money sent away; ETH alone arriving (or leaving) is money in (or out).
 */
export function recategorize(category: InterpretedTx['category'], internal: number): InterpretedTx['category'] {
  if (category === 'Transfer out' && internal > 0) return 'Swap';
  if (category === 'Transfer in' && internal < 0) return 'Swap';
  if (category === 'Gas only') return internal > 0 ? 'Transfer in' : 'Transfer out';
  return category;
}
/** Month starts (UTC) from `from` up to the anchor. */
export function monthStarts(from: number, to: number): number[] {
  const out: number[] = []; const d = new Date(from * 1000);
  for (let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000; t < to; ) { out.push(t); const n = new Date(t * 1000); t = Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1) / 1000; }
  return out;
}
/** First day of the month `months` months before the anchor's month (owner's rule: 3 months back from the 1st). */
export const defaultFrom = (anchorTime: number, months = 3) => { const d = new Date(anchorTime * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months, 1) / 1000; };
/**
 * Rebuilds a wallet's history from its transactions: downloads every transaction since `from` on each network,
 * reads what each one did, undoes them newest first starting from the snapshot, and reports month by month.
 */
export async function rebuildWalletHistory(options: RebuildOptions): Promise<{ report: WalletMonthsReport; ledger: LedgerFileRow[] }> {
  const log = options.log ?? (() => {}), progress = options.progress ?? (() => {}), wallet = options.address.toLowerCase(), fetcher = options.fetcher ?? fetch;
  const boundaries = monthStarts(options.from, options.anchorTime);
  const rpcs = new Map<NetworkId, { logs: Rpc; archive: Rpc; reads: ChainReads }>();
  const rpcFor = (n: NetworkId) => { if (!rpcs.has(n)) { const c = txHistoryChain(n); const archive = createRpc(c.archiveRpc, { fetcher }); rpcs.set(n, { logs: createRpc(c.logsRpc, { fetcher }), archive, reads: createChainReads(archive) }); } return rpcs.get(n)!; };
  // Block numbers for past times: linear between two known blocks (exact enough for daily rate samples and month starts).
  const estimators = new Map<NetworkId, Promise<(t: number) => number>>();
  const blockAt = (n: NetworkId, t: number) => {
    if (!estimators.has(n)) estimators.set(n, (async () => {
      const rpc = rpcFor(n).archive, latest = parseInt(await rpc.call<string>('eth_blockNumber', []), 16);
      const timeOf = async (b: number) => parseInt((await rpc.call<{ timestamp: string }>('eth_getBlockByNumber', [`0x${b.toString(16)}`, false])).timestamp, 16);
      const lt = await timeOf(latest), early = await blockAtTime(rpc, options.from - 31 * 86_400, { latest, latestTime: lt, blockTime: txHistoryChain(n).blockTime }), et = await timeOf(early);
      return (time: number) => Math.min(latest, Math.max(0, Math.round(early + (time - et) * (latest - early) / (lt - et))));
    })());
    return estimators.get(n)!.then(f => f(t));
  };
  const enriched = applyMerklApr(options.portfolio, options.rewards ?? null).portfolio;
  const overview = { ...enriched, protocols: overviewProtocols(enriched.protocols) };
  const wanted = [...new Set(options.networks)].filter(n => !overview.networks?.length || overview.networks.some(r => r.chain === networkNames[n] && r.status === 'ok'));
  const anchor = await anchorFromPortfolio(overview, wanted, n => rpcFor(n).reads, options.rewards ?? null);
  const locations = new Map<string, Location>(anchor.locations), rateLinks = new Map<string, string>();
  const perNetwork: { network: NetworkId; events: InterpretedTx[]; spam: number }[] = [];
  // Kept for the ledger file: each transaction's detail, and spam transactions (left out of the rebuild) with their reason.
  const details = new Map<string, TxDetail>(), spamRows: LedgerRow[] = [];
  // Contracts the wallet dealt with in each (non-spam) transaction, for the list of protocols it used.
  const uses: ContractUse[] = [];
  /**
   * Wallet logs for [fromBlock, toBlock]. Blocks already scanned in an earlier run (the saved scan state) are not
   * scanned again: only blocks after it are read. The state is saved only after a scan finished without error, and
   * only up to the network's finalized block, so a saved range never changes later (no reorganisation can undo it).
   */
  async function scanWithState(network: NetworkId, fromBlock: number, toBlock: number): Promise<RawLog[]> {
    const chain = txHistoryChain(network), { logs } = rpcFor(network), store = options.scanStore;
    const saved = store ? await store.read(network).catch(() => null) : null;
    const { reuse: usable, kept, gaps } = planScan(saved, wallet, fromBlock, toBlock);
    log(usable ? `${network}: ${kept.length} logs reused (blocks ${usable.fromBlock}–${usable.toBlock}); scanning ${gaps.map(([a, b]) => `${a}–${b}`).join(', ') || 'nothing new'}` : `${network}: scanning blocks ${fromBlock}–${toBlock}`);
    const fresh: RawLog[] = [];
    progress({ stage: 'scan', network, done: 0, total: 1 });
    for (const [i, [a, b]] of gaps.entries()) fresh.push(...(chain.alchemy ? await alchemyWalletTransactions(logs, network, wallet, a, b).finally(() => progress({ stage: 'scan', network, done: i + 1, total: gaps.length }))
      : await walletLogs(logs, wallet, a, b, chain.maxLogRange, (d, t) => { progress({ stage: 'scan', network, done: d, total: t }); if (d % 50 === 0 || d === t) log(`${network}: ${d}/${t} windows`); })));
    progress({ stage: 'scan', network, done: 1, total: 1 });
    const all = [...kept, ...fresh];
    if (store) {
      let finalized: number;
      try { finalized = parseInt((await logs.call<{ number: string }>('eth_getBlockByNumber', ['finalized', false])).number, 16); }
      catch { finalized = toBlock - Math.ceil(3600 / chain.blockTime); /* no finality tag: treat blocks older than an hour as final */ }
      const savedTo = Math.min(toBlock, finalized);
      if (!usable || savedTo > usable.toBlock || usable.fromBlock !== fromBlock) {
        await store.write(network, { version: SCAN_STATE_VERSION, wallet, network, fromBlock, toBlock: savedTo, scannedAt: new Date().toISOString(), logs: all.filter(l => parseInt(l.blockNumber, 16) <= savedTo) })
          .then(() => log(`${network}: scan saved up to finalized block ${savedTo}`))
          .catch(error => log(`${network}: scan state not saved (${error instanceof Error ? error.message : 'error'}); the next run scans these blocks again`));
      }
    }
    return all;
  }
  async function collect(network: NetworkId) {
    const chain = txHistoryChain(network), { logs, archive, reads } = rpcFor(network);
    const [fromBlock, toBlock] = await Promise.all([blockAtTime(logs, options.from - 3600), blockAtTime(logs, options.anchorTime)]);
    const found = await scanWithState(network, fromBlock, toBlock);
    // The Ethereum scan sees logs only: plain ETH transfers and ETH paid inside a contract leave none, so Blockscout lists them.
    let native: NativeMoves | null = null;
    if (network === 'ethereum' && !chain.alchemy) {
      native = await blockscoutNativeMoves(fetcher, wallet, fromBlock, toBlock).catch(error => { log(`${network}: native-coin transactions not listed (${error instanceof Error ? error.message : 'error'}); the month-start balance check shows any difference`); return null; });
      if (native) log(`${network}: Blockscout lists ${native.hashes.length} wallet transactions, ${native.internal.length} with internal native transfers`);
    }
    const hashes = [...new Set([...found.map(l => l.transactionHash.toLowerCase()), ...(native?.hashes ?? []), ...(native?.internal ?? [])])];
    log(`${network}: ${hashes.length} transactions`);
    // Receipts from the logs provider; a provider that cannot serve one (arb1 fails to decode some old receipts) falls
    // back to the archive provider.
    const receipts: Rpc = { url: logs.url, call: async <T,>(method: string, params: unknown[]) => { try { return await logs.call<T>(method, params); } catch { return archive.call<T>(method, params); } } } as Rpc;
    const txs = await loadTransactions(receipts, network, hashes, options.cacheDir ? `${options.cacheDir}/${network}` : undefined, (done, total) => progress({ stage: 'receipts', network, done, total }));
    // Spam: tokens moved to or from the wallet that are neither known nor priced, and look-alike tokens (server/spam-tokens.ts).
    const moved = new Set<string>();
    for (const t of txs) for (const l of t.receipt.logs) if (l.topics[0] === TRANSFER && l.topics.length === 3 && [l.topics[1], l.topics[2]].some(x => x?.toLowerCase().endsWith(wallet.slice(2)))) moved.add(l.address);
    const current = await currentPrices(network, [...moved], fetcher);
    const known = new Set([...anchor.holdings.keys()].map(k => splitKey(k)).filter(k => k.network === network).map(k => `${network}:${k.token}`));
    const verdicts = new Map<string, TokenVerdict>();
    for (const token of moved) { const info = await reads.token(token); verdicts.set(`${network}:${token}`, checkTransferToken({ network, address: token, symbol: info.symbol, name: info.name ?? null }, current.get(token) ?? null, known).verdict); }
    const transfersOf = (t: (typeof txs)[number]): HistoryTransfer[] => t.receipt.logs.filter(l => l.topics[0] === TRANSFER && l.topics.length === 3).map(l => ({ token: { network, address: l.address }, from: `0x${l.topics[1]!.slice(26)}`, to: `0x${l.topics[2]!.slice(26)}`, amount: BigInt(l.data === '0x' ? 0 : l.data) }));
    const airdrops = markUnsolicitedTokens(wallet, txs.map(t => ({ sender: t.tx.from, transfers: transfersOf(t) })), verdicts);
    if (airdrops.length) log(`${network}: ${airdrops.length} unpriced tokens only ever pushed to the wallet by others, treated as spam`);
    const isSpam = (t: string) => verdicts.get(`${network}:${t}`) === 'spam';
    const events: InterpretedTx[] = []; let spam = 0;
    let decoded = 0;
    for (const t of txs.sort((a, b) => a.block - b.block || a.index - b.index)) {
      if (++decoded % 20 === 0 || decoded === txs.length) progress({ stage: 'decode', network, done: decoded, total: txs.length });
      const transfers = transfersOf(t);
      const check = checkTransaction(wallet, t.tx.from, transfers, verdicts);
      if (t.timestamp >= options.from && t.timestamp <= options.anchorTime) details.set(`${network}:${t.hash}`, await txDetail(t, network, wallet, reads));
      const spamRow = async (reason: string) => {
        if (t.timestamp < options.from || t.timestamp > options.anchorTime) return;
        const changes = [];
        for (const x of transfers) {
          const from = x.from.toLowerCase(), to = x.to.toLowerCase(); if ((from === wallet) === (to === wallet)) continue;
          let decimals = 18; try { decimals = (await reads.token(x.token.address)).decimals; } catch { /* default */ }
          changes.push({ location: 'wallet', token: x.token.address.toLowerCase(), amount: (to === wallet ? 1 : -1) * Number(x.amount) / 10 ** decimals });
        }
        spamRows.push({ network, hash: t.hash, time: t.timestamp, category: 'Spam', valueUsd: 0, changes, notes: [reason] });
      };
      if (check.spam) { spam++; await spamRow(check.reason ?? 'Spam'); continue; }
      const e = await interpretTransaction(t, { wallet, network, reads, wrappedNative: chain.wrappedNative, isSpam, locations, rateLinks });
      if (e.category === 'Spam') { spam++; await spamRow(e.spam ?? 'Only spam tokens moved.'); continue; }
      if (t.timestamp >= options.from && t.timestamp <= options.anchorTime) {
        const handled = [...e.deltas.keys()].some(k => { const l = splitKey(k).location; return l !== 'wallet' && l !== 'pending'; });
        uses.push(...(await contractUses(t, network, wallet, reads, isSpam)).filter(u => u.address !== chain.wrappedNative).map(u => ({ ...u, handled })));
      }
      if (!anchor.nativeTracked.has(network)) e.gasNative = 0;
      if (!anchor.nativeTracked.has(network)) for (const k of [...e.deltas.keys()]) if (splitKey(k).token === 'native') e.deltas.delete(k);
      events.push(e);
    }
    // ETH paid to the wallet from inside a contract (an internal transfer: unwrapped WETH sent on, as when a borrow is
    // paid out in ETH, or a swap through a Uniswap v4 native-ETH pool) leaves no log. Where another address unwraps the
    // wrapped native token in a wallet transaction, or Blockscout lists an internal transfer to or from the wallet, the
    // wallet's balance is read before and after that block, and what the known moves do not explain is booked.
    if (anchor.nativeTracked.has(network)) {
      const byHash = new Map(txs.map(t => [t.hash, t])), nativeKey = holdingKey(network, 'wallet', 'native');
      const blocks = new Map<number, InterpretedTx[]>();
      for (const e of events) { const list = blocks.get(e.block) ?? []; list.push(e); blocks.set(e.block, list); }
      for (const [block, list] of blocks) {
        const internal = new Set(native?.internal ?? []);
        const target = list.find(e => internal.has(e.hash.toLowerCase())) ?? list.find(e => byHash.get(e.hash)?.receipt.logs.some(l => l.address === chain.wrappedNative && l.topics[0] === WITHDRAWAL && l.topics[1] && !l.topics[1].toLowerCase().endsWith(wallet.slice(2))));
        if (!target) continue;
        try {
          const [before, after] = await Promise.all([reads.balance(wallet, block - 1), reads.balance(wallet, block)]);
          const known = list.reduce((s, e) => s + (e.deltas.get(nativeKey) ?? 0), 0), internal = (Number(after - before) / 1e18) - known;
          if (Math.abs(internal) > 1e-9) {
            target.deltas.set(nativeKey, (target.deltas.get(nativeKey) ?? 0) + internal);
            target.notes.push(`Native token ${internal > 0 ? 'received' : 'sent'} inside the transaction (internal transfer), from the on-chain balance.`);
            target.category = recategorize(target.category, internal);
          }
        } catch { /* archive read unavailable: the month-start balance check shows the difference */ }
      }
    }
    perNetwork.push({ network, events, spam });
  }
  const failures: string[] = [];
  for (const network of wanted) {
    const spamStart = spamRows.length, useStart = uses.length;
    try { await collect(network); }
    catch (error) {
      spamRows.length = spamStart;
      uses.length = useStart;
      for (const key of anchor.holdings.keys()) if (splitKey(key).network === network) anchor.holdings.delete(key);
      failures.push(networkNames[network] + ': transaction replay unavailable. Only checked closing balances are included.');
      log(network + ': replay failed (' + (error instanceof Error ? error.name : 'provider error') + ')');
    }
  }
  if (!perNetwork.length) throw new Error('No network could be replayed. Previous report retained.');
  // Prices for every token held or moved.
  const tokens = new Map<string, [NetworkId, string]>();
  for (const k of anchor.holdings.keys()) { const s = splitKey(k); if (s.token !== 'usd') tokens.set(`${s.network}:${s.token}`, [s.network, s.token]); }
  for (const p of perNetwork) for (const e of p.events) for (const k of e.deltas.keys()) { const s = splitKey(k); tokens.set(`${s.network}:${s.token}`, [s.network, s.token]); }
  log(`prices for ${tokens.size} tokens`);
  progress({ stage: 'prices' });
  const prices = await loadPrices([...tokens.values()], options.from, options.anchorTime, { wrappedNative: n => txHistoryChain(n).wrappedNative, readsFor: n => rpcFor(n).reads, blockAt, fetcher, log,
    priceStore: options.priceStore ?? (options.cacheDir ? filePriceStore(options.cacheDir) : undefined) });
  const results: RebuildResult[] = [];
  for (const { network, events } of perNetwork) {
    const reads = rpcFor(network).reads;
    const holdings = new Map([...anchor.holdings].filter(([k]) => splitKey(k).network === network));
    // Compound v3 rates are not in its logs: read them on chain once a week.
    const sampledRates = new Map<string, { t: number; supply: number | null; borrow: number | null }[]>(), cometBase = new Map<string, string>();
    for (const id of new Set([...holdings.keys(), ...events.flatMap(e => [...e.deltas.keys()])].map(k => splitKey(k).location).filter(l => l.startsWith('comet:')))) {
      const comet = id.slice(6), base = await reads.cometBase(comet); if (base) cometBase.set(id, base);
      const points = [];
      for (let t = options.from; t <= options.anchorTime; t += 7 * 86_400) { const r = await reads.cometRates(comet, await blockAt(network, t)); if (r) points.push({ t, ...r }); }
      sampledRates.set(`${id}|*`, points);
    }
    const nativeAt = new Map<number, number>();
    if (anchor.nativeTracked.has(network)) for (const b of boundaries) { try { nativeAt.set(b, Number(await reads.balance(wallet, await blockAt(network, b))) / 1e18); } catch { /* archive read unavailable: no check */ } }
    // Fluid smart (DEX) vaults and Uniswap v4 liquidity: read each position on chain at every month start (pool shares
    // and liquidity change value with trades and fees).
    const smartAt = new Map<number, Map<string, Map<string, number>>>();
    const smartIds = new Set([...holdings.keys(), ...events.flatMap(e => [...e.deltas.keys()])].map(k => splitKey(k).location).filter(l => (locations.get(l)?.kind === 'smart-vault' && /^fluid-nft-\d+$/.test(l)) || /^univ[34]:\d+$/.test(l)));
    for (const id of smartIds) for (const b of boundaries) {
      if (b >= options.anchorTime) continue;
      const archive = txHistoryChain(network).archiveRpc, block = await blockAt(network, b);
      const real = id.startsWith('univ4:')
        ? await uniswapV4At(archive, network, BigInt(id.slice('univ4:'.length)), block, txHistoryChain(network).wrappedNative)
        : id.startsWith('univ3:') ? await uniswapV3At(archive, network, BigInt(id.slice('univ3:'.length)), block)
        : await smartVaultAt(archive, network, BigInt(id.slice('fluid-nft-'.length)), block);
      if (!real) { log(`${network}: ${id} could not be read on chain at ${new Date(b * 1000).toISOString().slice(0, 10)}; its value there comes from transactions only`); continue; }
      const fixed = new Map([...real].map(([t, v]) => [t === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' ? txHistoryChain(network).wrappedNative : t, v]));
      const at = smartAt.get(b) ?? new Map(); at.set(id, fixed); smartAt.set(b, at);
    }
    progress({ stage: 'rebuild', network });
    results.push(rebuildNetwork({ network, events, holdings, anchorTime: options.anchorTime, boundaries, prices, anchorRates: anchor.rates, rateLinks, locations, sampledRates, nativeAt, cometBase, smartAt, rewardsApr: anchor.rewardsApr }));
    log(`${network}: rebuilt ${events.length} transactions`);
  }
  for (const r of spamRows) for (const c of r.changes) if (!tokens.has(`${r.network}:${c.token}`)) tokens.set(`${r.network}:${c.token}`, [r.network, c.token]);
  const symbols = new Map<string, string>();
  for (const [key, [n, t]] of tokens) symbols.set(key, t === 'native' ? txHistoryChain(n).nativeSymbol : (await rpcFor(n).reads.token(t)).symbol);
  const symbol = (n: NetworkId, t: string) => symbols.get(`${n}:${t}`) ?? (t === 'usd' ? 'USD' : t.slice(0, 8));
  // Protocols the wallet used: each contract identified once (verified source name or token symbol), cached between runs.
  const nameCache: NameCache = (await options.nameCache?.read().catch(() => null)) ?? {}, before = Object.keys(nameCache).length;
  const protocols = await protocolsUsed(uses, (n, a) => identifyContract(n, a, rpcFor(n).archive, rpcFor(n).reads, fetcher, nameCache), (n, token, t) => prices.price(n, token, t))
    .catch(error => { log(`protocols used: not identified (${error instanceof Error ? error.message : 'error'})`); return undefined; });
  if (options.nameCache && Object.keys(nameCache).length > before) await options.nameCache.write(nameCache).catch(error => log(`contract names not saved (${error instanceof Error ? error.message : 'error'})`));
  if (protocols) log(`protocols used: ${protocols.length} (${protocols.filter(p => p.status === 'unsupported').length} not in DeFiMon)`);
  const { pairs, unmatched } = matchBridges(results.flatMap(r => r.ledger), symbol);
  progress({ stage: 'report' });
  const output = buildReport({
    address: wallet, from: options.from, anchorTime: options.anchorTime, anchorFile: options.anchorFile ?? null, boundaries, results, pairs, unmatched, prices, locations, symbol,
    notRebuilt: anchor.notRebuilt, rewardsApr: anchor.rewardsApr, spamRemoved: perNetwork.reduce((s, p) => s + p.spam, 0), details, spamRows, ...(protocols ? { protocols } : {}),
    notes: [...failures, 'Native-token moves without a log (plain transfers inside contracts) are found by checking the balance on chain at each month start; the difference shows as Not classified.'],
  });
  closeAtOverview(output.report, overview, options.rewards ?? null);
  return output;
}
async function currentPrices(network: NetworkId, tokens: string[], fetcher: typeof fetch): Promise<Map<string, number>> {
  const chain = txHistoryChain(network).llama, out = new Map<string, number>();
  for (let i = 0; i < tokens.length; i += 60) {
    const batch = tokens.slice(i, i + 60), url = `https://coins.llama.fi/prices/current/${batch.map(t => `${chain}:${t}`).join(',')}`;
    try { const body = await (await fetcher(url, { signal: AbortSignal.timeout(30_000) })).json() as { coins: Record<string, { price: number; confidence?: number }> }; for (const [k, v] of Object.entries(body.coins ?? {})) if ((v.confidence ?? 1) >= 0.5) out.set(k.split(':')[1]!.toLowerCase(), v.price); } catch { /* unpriced */ }
  }
  return out;
}
