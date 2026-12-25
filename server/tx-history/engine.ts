import { hyperliquidTotals, type HyperliquidAccount } from '../../src/hyperliquid.js';
import { exchangeNames } from '../../src/exchanges.js';
import { isNetworkId, networkNames, placeNames, type HistoryPlace } from '../../src/networks.js';
import { overviewProtocols } from '../../src/risk-assessment.js';
import { closeAtOverview } from './closing.js';
import type { MerklRewards, NetworkId, Portfolio } from '../../src/types.js';
import { applyMerklApr } from '../../src/merkl-rates.js';
import type { LedgerFileRow, SavedExchange, SavedExchangeParts, SavedExchangeValue, TradingAccounts, WalletMonthsReport } from '../../src/wallet-months.js';
import { checkTransaction, checkTransferToken, keepExchangedTokens, markUnsolicitedTokens, type HistoryTransfer, type TokenVerdict } from '../spam-tokens.js';
import { anchorFromPortfolio } from './anchor.js';
import { onwardNetwork } from './bridge-messages.js';
import { matchBridges, principal } from './bridges.js';
import { partyOf } from './unseen.js';
import { createExchangeTags, type TagStore } from '../exchange-tags.js';
import type { WalletAnswers } from '../address-answers.js';
import type { QuestionsFile } from '../../src/address-questions.js';
import { findDepositAddresses } from './deposit-addresses.js';
import { moneyRows, questionLimit, sortMoney } from './questions.js';
import { createChainReads, type ChainReads } from './chain-reads.js';
import { txHistoryChain } from './chains.js';
import { interpretTransaction } from './interpret.js';
import { createKeptReads } from './kept-reads.js';
import { createMonthBlocks } from './month-blocks.js';
import { filePriceStore, type PriceStore } from './price-cache.js';
import { fixedYield, pendleTerm } from './fixed-yield.js';
import { loadPrices, type Exchanged, type PriceBook, type PricePoint, type OwnTrades, type TokenUse } from './prices.js';
import { alchemyFetch } from '../nodes.js';
import { alchemyUrl, alchemyWalletTransactions } from './alchemy.js';
import { blockscoutNativeMoves, type NativeMoves } from './blockscout.js';
import { smartVaultAt } from './fluid-smart.js';
import { presentAddresses } from './labels.js';
import { nativeTransactionIn, tokenTransactionsIn, stakeTransactionsIn, unexplainedBlocks, type Mark } from './missing.js';
import { peggedTo } from '../../src/losses.js';
import { checkSwap } from './attacks.js';
import { MONAD_STAKING } from './monad-staking.js';
import { createOnchainReader, type MeasuredAmount, type OnchainReader } from './onchain.js';
import { uniswapV3At, uniswapV4At } from './uniswap-v4.js';
import { txDetail, type TxDetail } from './tx-detail.js';
import { contractUses, displayName, identifyContract, protocolsUsed, type ContractUse, type NameCache } from './protocols.js';
import { createInfo, type Info } from '../hyperliquid/client.js';
import { createAsk } from '../exchanges/client.js';
import { exchangeOf, followedIds, isFollowed, namedPayments, polymarketPayments, PUSD, receiptsOn, type NamedPayment, type WithExchange } from '../exchanges/payments.js';
import { placePast, recordReaders, type RecordReaders } from '../exchanges/records.js';
import { readTrades } from '../hyperliquid/parts.js';
import { readExchangePast } from '../hyperliquid/past.js';
import { followOwnReadings, markPayment, type SeenPayment } from './own-readings.js';
import { keepReadings, monthsToSplit, readPlaces, rebuildExchange, splitMonths, timesBeforeLeaders, unsavedTimes } from './exchange.js';
import type { LedgerRow } from './rebuild.js';
import { networks } from '../networks.js';
import { ownBorrowing, pastClient, pastPools } from './own-borrowing.js';
import { isYieldbasis, openYieldbasis, type YieldbasisBook, type YieldbasisReadings } from './yieldbasis.js';
import { rebuildNetwork, type RebuildInput, type RebuildResult } from './rebuild.js';
import { buildReport } from './report.js';
import { createRpc, withEarlyNode, type Rpc } from './rpc.js';
import { blockAtTime, createBlockClock, loadTransactions, walletLogs } from './scan.js';
import { SCAN_STATE_VERSION, planScan, type ScanStore } from './scan-state.js';
import { followTrading, type FollowInput } from './trading.js';
import { EXCHANGE, EXCHANGE_ACCOUNT, exchangeAccount, holdingKey, splitKey, type ChainTx, type InterpretedTx, type Location, type RawLog } from './types.js';
import config from '../../config/config.json' with { type: 'json' };
/** Circle's USDC on Arbitrum, for its price. */
const USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const WITHDRAWAL = '0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65';
/** One step of a rebuild, for the live tracker on History. `done`/`total` count windows, receipts or transactions. */
export interface RebuildProgressEvent { stage: 'scan' | 'receipts' | 'decode' | 'prices' | 'rebuild' | 'report'; network?: HistoryPlace; done?: number; total?: number }
export interface RebuildOptions {
  address: string; portfolio: Portfolio; /** The snapshot's saved Merkl result: its campaigns give Rewards APR per position for the latest month. */ rewards?: MerklRewards | null; anchorTime: number; anchorFile?: string | null; networks: NetworkId[];
  /** First day rebuilt (UTC midnight of the 1st of a month). */
  from: number; cacheDir?: string;
  /** Where the scanned wallet logs are kept between runs (Google Drive in the daily job, a local folder otherwise). */
  scanStore?: ScanStore;
  priceStore?: PriceStore;
  /** Month starts of Hyperliquid's exchange saved by earlier rebuilds, and how it is asked (the public service when left out). */
  exchangeSaved?: SavedExchangeValue[]; exchangePartsSaved?: SavedExchangeParts[]; hyperliquid?: Info;
  /** The other trading exchanges as earlier rebuilds saved them, and who reads their past (those whose switch is on when left out). */
  exchangesSaved?: SavedExchange[]; /** What earlier rebuilds saw on the exchanges, to explain the profit since. */ tradingSaved?: TradingAccounts[]; exchangeRecords?: RecordReaders;
  /** Places the saved report was rebuilt from. When one of them can't be read now the rebuild stops, so that the last good History stays. */
  networksSaved?: HistoryPlace[];
  /** Names of contracts identified in earlier runs (`network:address` → identity), read and written back so each contract is looked up once. */
  nameCache?: { read(): Promise<NameCache | null>; write(cache: NameCache): Promise<void> };
  /** The owner's saved answers about addresses. When they can't be read the rebuild stops, so that the last good History stays. */
  answers?: () => Promise<WalletAnswers | null>;
  /** Public name tags of addresses looked up in earlier runs. */ tagStore?: TagStore;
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
/** Blocks a public log server is asked to search at most, about two months of Ethereum. */
const LONG_SCAN = 500_000;
/** A stake that changed by more than this share of itself, beyond its known moves, changed in a transaction and not by its rewards. */
const STAKE_JUMP = config.manifest.stakeJumpPercent / 100;
/** First day of the month `months` months before the anchor's month (owner's rule: 3 months back from the 1st). */
export const defaultFrom = (anchorTime: number, months = 3) => { const d = new Date(anchorTime * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months, 1) / 1000; };
/**
 * Rebuilds a wallet's history from its transactions: downloads every transaction since `from` on each network,
 * reads what each one did, undoes them newest first starting from the snapshot, and reports month by month.
 */
export async function rebuildWalletHistory(options: RebuildOptions): Promise<{ report: WalletMonthsReport; ledger: LedgerFileRow[]; questions: QuestionsFile }> {
  const log = options.log ?? (() => {}), progress = options.progress ?? (() => {}), wallet = options.address.toLowerCase(), fetcher = options.fetcher ?? alchemyFetch;
  const boundaries = monthStarts(options.from, options.anchorTime);
  const rpcs = new Map<NetworkId, { logs: Rpc; archive: Rpc; reads: ChainReads }>();
  const kept = options.cacheDir ? createKeptReads(options.cacheDir, wallet) : null;
  const rpcFor = (n: NetworkId) => { if (!rpcs.has(n)) { const c = txHistoryChain(n), usual = createRpc(c.archiveRpc, { fetcher }), asked = c.early ? withEarlyNode(usual, { block: c.early.block, rpc: createRpc(c.early.rpc, { fetcher }) }) : usual, archive = kept ? kept.wrap(n, asked) : asked; rpcs.set(n, { logs: createRpc(c.logsRpc, { fetcher }), archive, reads: createChainReads(archive) }); } return rpcs.get(n)!; };
  // Block numbers for past times, within half an hour: enough for daily rate samples and as a first guess for month starts.
  const clocks = new Map<NetworkId, (t: number) => Promise<number>>();
  const blockAt = (n: NetworkId, t: number) => { if (!clocks.has(n)) clocks.set(n, createBlockClock(rpcFor(n).archive)); return clocks.get(n)!(t); };
  const monthBlocks = createMonthBlocks(n => ({ rpc: rpcFor(n).archive, blockTime: txHistoryChain(n).blockTime, near: t => blockAt(n, t) }), options.cacheDir ? filePriceStore(options.cacheDir) : undefined);
  const enriched = applyMerklApr(options.portfolio, options.rewards ?? null).portfolio;
  const overview = { ...enriched, protocols: overviewProtocols(enriched.protocols) };
  const wanted = [...new Set(options.networks)].filter(n => !overview.networks?.length || overview.networks.some(r => r.chain === networkNames[n] && r.status === 'ok'));
  const anchor = await anchorFromPortfolio(overview, wanted, n => rpcFor(n).reads, options.rewards ?? null);
  const tags = createExchangeTags({ fetcher, ...(options.tagStore ? { store: options.tagStore } : {}) });
  const locations = new Map<string, Location>(anchor.locations), rateLinks = new Map<string, string>();
  const eulerVaults = new Map<string, Set<string>>();
  interface MonthMark { time: number; block: number; wallet: Map<string, MeasuredAmount>; native: number | null }
  const perNetwork: { network: NetworkId; events: InterpretedTx[]; spam: number; marks: MonthMark[]; reader: OnchainReader; yieldbasis: { book: YieldbasisBook; readings: YieldbasisReadings } | null }[] = [];
  // Transactions the wallet indexes left out, found because a balance did not add up.
  let recovered = 0;
  const unidentified: NonNullable<WalletMonthsReport['coverage']['unidentifiedMoves']> = [];
  // Tokens the wallet exchanged for each other in its own transactions, and the rate it got when only those two moved: a
  // share token's value is read only for these.
  const exchanged: Exchanged = new Map(), trades: OwnTrades = new Map();
  // Kept for the ledger file: each transaction's detail, and spam transactions (left out of the rebuild) with their reason.
  const details = new Map<string, TxDetail>(), spamRows: LedgerRow[] = [];
  // Money moved to and from exchanges without records: the transactions with each, and the payments that its contracts name.
  const withExchange = new Map<string, WithExchange>(), named: SeenPayment[] = [];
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
    // Years of old blocks: public log servers need hours for them, so Alchemy lists the transactions there on every network.
    const listUrl = alchemyUrl(network), lister = (a: number, b: number) => chain.alchemy ? logs : listUrl && b - a > LONG_SCAN ? createRpc(listUrl, { fetcher }) : null;
    for (const [i, [a, b]] of gaps.entries()) fresh.push(...(lister(a, b) ? await alchemyWalletTransactions(lister(a, b)!, network, wallet, a, b).finally(() => progress({ stage: 'scan', network, done: i + 1, total: gaps.length }))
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
  /** Hyperliquid allows one address 1,200 points a minute. */
  const pause = (weight: number) => new Promise<void>(done => setTimeout(done, weight * 55));
  /** Hyperliquid's own exchange, which keeps its records apart from every network. Null when the wallet never used it. */
  async function readExchange() {
    const now = overview.hyperliquid, totals = hyperliquidTotals(now); if (!now) return null;
    if (!totals.hasKnown) throw new Error('not read at the closing check');
    progress({ stage: 'scan', network: 'hyperliquid', done: 0, total: 1 });
    const found = await readExchangePast(options.hyperliquid ?? createInfo(fetcher), { wallet, accounts: now.accounts.map(a => a.address), times: unsavedTimes(boundaries, options.exchangeSaved), leaderTimes: timesBeforeLeaders(boundaries, options.exchangeSaved),
      vaults: now.accounts.flatMap(a => a.vaults.flatMap(v => v.leaderPartUsdc !== null && v.leaderFee && !v.leads && v.paidUsdc !== null ? [{ account: a.address, address: v.address, fee: v.leaderFee, equity: v.equityUsdc + v.leaderPartUsdc, paid: v.paidUsdc }] : [])), from: options.from, end: options.anchorTime,
      ...(options.hyperliquid ? {} : { pause }) });
    progress({ stage: 'scan', network: 'hyperliquid', done: 1, total: 1 });
    if (found) log(`hyperliquid: ${found.values.length} new month starts, ${found.moves.length} transfers`);
    return found && { found, now, closingUsd: totals.valueUsd, latest: now.usdcUsd };
  }
  /** Funding, closed trades, fees and open trades there by month. A failure only leaves the months unsplit. */
  async function splitHyperliquid(accounts: HyperliquidAccount[]) {
    const saved = options.exchangePartsSaved ?? [], months = monthsToSplit(boundaries, options.anchorTime, saved), from = Math.min(...months.map(m => m.saved?.openAtStart === undefined ? m.from : Date.parse(m.saved.until) / 1000));
    const last = Date.parse(options.tradingSaved?.find(t => t.place === 'hyperliquid')?.reading.time ?? '') / 1000 || Infinity;
    const records = readTrades(options.hyperliquid ?? createInfo(fetcher), accounts, Math.min(from, last), options.anchorTime, options.hyperliquid ? undefined : pause);
    return { records, parts: !months.length ? saved : await splitMonths(records, months, saved, m => log(`hyperliquid: ${m}`)) };
  }
  async function collect(network: NetworkId) {
    const chain = txHistoryChain(network), { logs, archive, reads } = rpcFor(network);
    // One block at a time: public log servers take seconds for each block that is years old.
    const blockRpc = alchemyUrl(network) ? archive : logs;
    const [fromBlock, toBlock] = await Promise.all([blockAtTime(blockRpc, options.from - 3600), Promise.all([blockAtTime(blockRpc, options.anchorTime), logs.call<string>('eth_blockNumber', [])]).then(([b, seen]) => Math.min(b, parseInt(seen, 16)))]);
    const found = await scanWithState(network, fromBlock, toBlock);
    // The Ethereum scan sees logs only: plain ETH transfers and ETH paid inside a contract leave none, so Blockscout lists them.
    let native: NativeMoves | null = null;
    const indexUrl = network === 'ethereum' && !chain.alchemy ? alchemyUrl(network) : null;
    if (indexUrl) {
      const index = createRpc(indexUrl, { fetcher });
      const amounts = new Map<string, number>();
      const listed = await Promise.all([alchemyWalletTransactions(index, network, wallet, fromBlock, toBlock, ['external']), alchemyWalletTransactions(index, network, wallet, fromBlock, toBlock, ['internal'], amounts)]).catch(error => { log(`${network}: native-coin transactions not listed by Alchemy (${error instanceof Error ? error.message : 'error'})`); return null; });
      if (listed) native = { hashes: listed[0]!.map(l => l.transactionHash), internal: listed[1]!.map(l => l.transactionHash), amounts };
    }
    if (network === 'ethereum' && !chain.alchemy && !native) {
      native = await blockscoutNativeMoves(fetcher, wallet, fromBlock, toBlock).catch(error => { log(`${network}: native-coin transactions not listed (${error instanceof Error ? error.message : 'error'}); the month-start balance check shows any difference`); return null; });
      if (native) log(`${network}: Blockscout lists ${native.hashes.length} wallet transactions, ${native.internal.length} with internal native transfers`);
    }
    const hashes = [...new Set([...found.map(l => l.transactionHash.toLowerCase()), ...(native?.hashes ?? []), ...(native?.internal ?? [])])];
    log(`${network}: ${hashes.length} transactions`);
    // Receipts from the logs provider; a provider that cannot serve one (arb1 fails to decode some old receipts) falls
    // back to the archive provider. On Ethereum it is the other way round: the public log server often leaves a
    // single-receipt request hanging until it times out.
    const [first, second] = network === 'ethereum' ? [archive, logs] : [logs, archive];
    const receipts: Rpc = { url: first.url, call: async <T,>(method: string, params: unknown[]) => { try { return await first.call<T>(method, params); } catch { return second.call<T>(method, params); } } } as Rpc;
    const txs = (await loadTransactions(receipts, network, hashes, wallet, options.cacheDir ? `${options.cacheDir}/${network}` : undefined, (done, total) => progress({ stage: 'receipts', network, done, total }))).map(t => presentAddresses(network, t));
    // Spam: tokens moved to or from the wallet that are neither known nor priced, and look-alike tokens (server/spam-tokens.ts).
    const moved = new Set<string>();
    for (const t of txs) for (const l of t.receipt.logs) if (l.topics[0] === TRANSFER && l.topics.length === 3 && [l.topics[1], l.topics[2]].some(x => x?.toLowerCase().endsWith(wallet.slice(2)))) moved.add(l.address);
    const current = await currentPrices(network, [...moved], fetcher);
    await reads.primeTokens(txs.flatMap(t => t.receipt.logs.map(l => l.address)));
    const known = new Set([...anchor.holdings.keys()].map(k => splitKey(k)).filter(k => k.network === network).map(k => `${network}:${k.token}`));
    const closingBlock = Math.min(toBlock, await monthBlocks.before(network, options.anchorTime + 1));
    // Yieldbasis is followed by reading its contracts. Without an answer its positions stay out of the replay, and the report says so.
    const yieldbasis = await openBook(network, archive, closingBlock);
    for (const token of yieldbasis ? [...yieldbasis.book.receipts, ...yieldbasis.book.coins] : []) known.add(`${network}:${token}`);
    // Shares and receipts that an exchange's own figure counts are no coins of the wallet as well.
    const receiptsThere = new Set(receiptsOn(network));
    for (const token of [...yieldbasis?.book.receipts ?? [], ...receiptsThere]) anchor.holdings.delete(holdingKey(network, 'wallet', token));
    const verdicts = new Map<string, TokenVerdict>();
    for (const token of moved) { const info = await reads.token(token); verdicts.set(`${network}:${token}`, checkTransferToken({ network, address: token, symbol: info.symbol, name: info.name ?? null }, current.get(token) ?? null, known).verdict); }
    const transfersOf = (t: (typeof txs)[number]): HistoryTransfer[] => t.receipt.logs.filter(l => l.topics[0] === TRANSFER && l.topics.length === 3).map(l => ({ token: { network, address: l.address }, from: `0x${l.topics[1]!.slice(26)}`, to: `0x${l.topics[2]!.slice(26)}`, amount: BigInt(l.data === '0x' ? 0 : l.data) }));
    const moves = txs.map(t => ({ sender: t.tx.from, value: BigInt(t.tx.value), transfers: transfersOf(t) }));
    const bought = keepExchangedTokens(wallet, moves, verdicts);
    if (bought.length) log(`${network}: ${bought.length} tokens with a well-known ticker kept, because the wallet paid for them itself`);
    const airdrops = markUnsolicitedTokens(wallet, moves, verdicts);
    if (airdrops.length) log(`${network}: ${airdrops.length} unpriced tokens only ever pushed to the wallet by others, treated as spam`);
    const isSpam = (t: string) => verdicts.get(`${network}:${t}`) === 'spam';
    const events: InterpretedTx[] = [], queued = new Map<string, number[]>(), calls = new Map<string, ChainTx>(); let spam = 0;
    /** Reads one transaction into the ledger. Null when it is spam. */
    const ingest = async (t: ChainTx): Promise<InterpretedTx | null> => {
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
      if (check.spam) { spam++; await spamRow(check.reason ?? 'Spam'); return null; }
      const e = await interpretTransaction(t, { wallet, network, reads, wrappedNative: chain.wrappedNative, isSpam, locations, rateLinks, eulerVaults, queued, yieldbasis: yieldbasis?.book });
      for (const key of [...e.deltas.keys()]) if (receiptsThere.has(splitKey(key).token)) e.deltas.delete(key);
      calls.set(t.hash, t);
      const exchange = exchangeOf(t, wallet); if (exchange) withExchange.set(`${network}:${t.hash}`, exchange);
      named.push(...namedPayments(network, t.receipt.logs, wallet).map(p => ({ ...p, hash: t.hash, time: t.timestamp })));
      if (e.category === 'Spam') { spam++; await spamRow(e.spam ?? 'Only spam tokens moved.'); return null; }
      if (t.timestamp >= options.from && t.timestamp <= options.anchorTime) {
        const handled = [...e.deltas.keys()].some(k => { const l = splitKey(k).location; return l !== 'wallet' && l !== 'pending'; }) || !!exchange;
        uses.push(...(await contractUses(t, network, wallet, reads, isSpam)).filter(u => u.address !== chain.wrappedNative).map(u => ({ ...u, handled })));
      }
      if (!anchor.nativeTracked.has(network)) e.gasNative = 0;
      if (!anchor.nativeTracked.has(network)) for (const k of [...e.deltas.keys()]) if (splitKey(k).token === 'native') e.deltas.delete(k);
      if (t.tx.from === wallet) {
        const flows = [...e.deltas].map(([k, v]) => ({ ...splitKey(k), v })).filter(f => f.location === 'wallet' && f.token.startsWith('0x'));
        for (const f of flows) for (const g of flows) if (f.v * g.v < 0) {
          const id = `${network}:${f.token}`, counters = exchanged.get(id) ?? new Map<string, PricePoint[]>(), points = counters.get(g.token) ?? [];
          if (flows.length === 2) points.push({ t: t.timestamp, p: Math.abs(g.v / f.v) });
          counters.set(g.token, points); exchanged.set(id, counters);
        }
      }
      events.push(e);
      return e;
    };
    let decoded = 0;
    for (const t of txs.sort((a, b) => a.block - b.block || a.index - b.index)) {
      if (++decoded % 20 === 0 || decoded === txs.length) progress({ stage: 'decode', network, done: decoded, total: txs.length });
      await ingest(t);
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
          const known = list.reduce((s, e) => s + (e.deltas.get(nativeKey) ?? 0), 0), inside = (Number(after - before) / 1e18) - known;
          // Several in one block (an order filled in parts): each gets what the index lists for it, the first one the rest.
          const others = list.filter(e => e !== target && native?.amounts?.has(e.hash.toLowerCase())).map(e => ({ e, amount: native!.amounts!.get(e.hash.toLowerCase())! }));
          for (const { e, amount } of [{ e: target, amount: inside - others.reduce((s, o) => s + o.amount, 0) }, ...others]) if (Math.abs(amount) > 1e-9) {
            e.deltas.set(nativeKey, (e.deltas.get(nativeKey) ?? 0) + amount);
            e.notes.push(`Native token ${amount > 0 ? 'received' : 'sent'} inside the transaction (internal transfer), from the on-chain balance.`);
            e.category = recategorize(e.category, amount);
          }
        } catch { /* archive read unavailable: the month-start balance check shows the difference */ }
      }
    }
    // Coins must add up: every wallet coin's balance is read on chain at each month start, and a transaction the
    // indexes left out is looked for where a balance does not follow from the known ones.
    const reader = createOnchainReader({ network, wallet, archive, reads, wrappedNative: chain.wrappedNative, eulerVaults });
    const receiptTokens = anchor.notRebuilt.filter(p => p.network === network).flatMap(p => p.receipts ?? []);
    const walletTokens = [...new Set([...[...anchor.holdings.keys(), ...events.flatMap(e => [...e.deltas.keys()])].map(k => splitKey(k)).filter(k => k.network === network && k.location === 'wallet' && k.token.startsWith('0x')).map(k => k.token), ...receiptTokens])].filter(t => !isSpam(t) && !yieldbasis?.book.receipts.has(t) && !receiptsThere.has(t));
    const markTimes = [...boundaries.filter(b => b < options.anchorTime), options.anchorTime + 1];
    // Read together (the RPC client limits how many run at once): a history of nine years has more than a hundred month starts.
    const marks: MonthMark[] = !events.length && !walletTokens.length && !yieldbasis?.today ? [] : await Promise.all(markTimes.map(async time => {
      const block = Math.min(toBlock, await monthBlocks.before(network, time));
      const held = await reader.at(block, walletTokens.map(token => ({ location: 'wallet', token })));
      const coin = !anchor.nativeTracked.has(network) ? null : block <= 1 ? 0 : await reads.balance(wallet, block).then(v => Number(v) / 1e18).catch(() => null);
      return { time, block, wallet: held.get('wallet') ?? new Map(), native: coin };
    }));
    await monthBlocks.save().catch(() => log('Month-start blocks were not kept for the next run'));
    // The replay starts from what the wallet holds on chain at the closing time. Wallet overview shows some coins as
    // positions (sUSD3 at 3Jane) and leaves unlisted coins out; every one of them is a wallet coin here.
    for (const [token, { amount }] of marks.at(-1)?.wallet ?? []) if (amount !== null) { const key = holdingKey(network, 'wallet', token); if (amount) anchor.holdings.set(key, amount); else anchor.holdings.delete(key); }
    const worth = await currentPrices(network, [...walletTokens, chain.wrappedNative], fetcher), minimumUsd = config.manifest.minimumGapUsd;
    const load = async (hash: string) => presentAddresses(network, (await loadTransactions(receipts, network, [hash], wallet, options.cacheDir ? `${options.cacheDir}/${network}` : undefined))[0]!);
    const movesOf = (key: string) => events.flatMap(e => { const amount = e.deltas.get(key); return amount ? [{ block: e.block, amount }] : []; });
    for (const token of walletTokens) {
      const usd = worth.get(token), series = marks.map(m => ({ block: m.block, amount: m.wallet.get(token)?.amount ?? null }));
      if (series.some(m => m.amount === null)) continue;
      // A coin DefiLlama does not price (a staked or vault share) is searched for differences above 0.01% of its balance.
      const smallest = usd ? minimumUsd / usd : 1e-4 * Math.max(...series.map(m => m.amount!), 0); if (!(smallest > 0)) continue;
      const decimals = (await reads.token(token)).decimals, key = holdingKey(network, 'wallet', token);
      try {
        const blocks = await unexplainedBlocks(series as Mark[], movesOf(key), async block => { const v = await reads.tokenBalance(token, wallet, block); return v === null ? null : Number(v) / 10 ** decimals; }, smallest);
        for (const { block, amount } of blocks) {
          const missing = (await tokenTransactionsIn(blockRpc, token, wallet, block, TRANSFER)).filter(h => !events.some(e => e.hash === h)); let found = 0;
          for (const hash of missing) if (await ingest(await load(hash))) { found++; recovered++; log(`${network}: found a missing transaction in block ${block} (${hash})`); }
          if (!found) unidentified.push({ network, block, token, symbol: (await reads.token(token)).symbol, amount, usd: usd ? Math.round(amount * usd * 100) / 100 : null });
        }
        if (blocks.length) log(`${network}: ${(await reads.token(token)).symbol} did not add up in ${blocks.length} blocks`);
      } catch (error) { log(`${network}: ${token} balances not checked between month starts (${error instanceof Error ? error.message : 'error'})`); }
    }
    // A stake can be paid back by a transaction somebody else sent for the wallet, which moves no token and is in no index.
    // It grows by its rewards between transactions, so only a jump is looked for.
    for (const location of new Set(events.flatMap(e => [...e.deltas.keys()].map(k => splitKey(k).location)).filter(l => l.startsWith('monad-stake:')))) {
      const stakeAt = async (block: number) => (await reader.at(block, [{ location, token: chain.wrappedNative }])).get(location)?.get(chain.wrappedNative)?.amount ?? null;
      try {
        // Months before the staking contract existed cannot be read and are left out.
        const series = (await Promise.all(marks.map(async m => ({ block: m.block, amount: await stakeAt(m.block) })))).filter((m): m is Mark => m.amount !== null);
        for (const { block } of await unexplainedBlocks(series, movesOf(holdingKey(network, location, chain.wrappedNative)), stakeAt, STAKE_JUMP * Math.max(...series.map(m => m.amount), 1)))
          for (const hash of (await stakeTransactionsIn(blockRpc, MONAD_STAKING, wallet, block)).filter(h => !events.some(e => e.hash === h))) if (await ingest(await load(hash))) { recovered++; log(`${network}: found a missing staking transaction in block ${block} (${hash})`); }
      } catch (error) { log(`${network}: ${location} not checked between month starts (${error instanceof Error ? error.message : 'error'})`); }
    }
    const coinUsd = worth.get(chain.wrappedNative);
    if (coinUsd && network !== 'arc' && marks.length && marks.every(m => m.native !== null)) {
      const key = holdingKey(network, 'wallet', 'native');
      try {
        const blocks = await unexplainedBlocks(marks.map(m => ({ block: m.block, amount: m.native! })), movesOf(key), async block => Number(await reads.balance(wallet, block)) / 1e18, minimumUsd / coinUsd, 60);
        for (const { block, amount } of blocks) {
          const source = await nativeTransactionIn(blockRpc, wallet, block);
          let e = source ? events.find(x => x.hash === source.hash) ?? null : null, shown = 0;
          if (source && !e) { e = await ingest(await load(source.hash)); shown = e?.deltas.get(key) ?? 0; if (e) { recovered++; log(`${network}: found a missing native-coin transaction in block ${block} (${source.hash})`); } }
          if (!e) { unidentified.push({ network, block, token: 'native', symbol: chain.nativeSymbol, amount, usd: Math.round(amount * coinUsd * 100) / 100 }); continue; }
          // What the transaction itself does not show (paid inside a contract) is the rest of the balance change.
          const inside = amount - shown;
          if (Math.abs(inside) <= 1e-9) continue;
          e.deltas.set(key, (e.deltas.get(key) ?? 0) + inside);
          e.notes.push(`Native token ${inside > 0 ? 'received' : 'sent'} inside the transaction (internal transfer), from the on-chain balance.`);
          e.category = recategorize(e.category, inside);
        }
      } catch (error) { log(`${network}: native balance not checked between month starts (${error instanceof Error ? error.message : 'error'})`); }
    }
    // Money that only came in or only went out: a person or an exchange on the other side, or a contract.
    const single = events.filter(e => e.timestamp >= options.from);
    await Promise.all(Array.from({ length: 4 }, async () => { for (let e = single.shift(); e; e = single.shift()) { const party = await partyOf(e, calls.get(e.hash)!.tx, wallet, reads.isContract); if (party) e.party = party; } }));
    // Some exchanges pay from contracts. Their public name tag tells them apart from an app's contract.
    const viaContract = events.filter(e => e.party?.contract); await tags.find(viaContract.map(e => e.party!.address));
    for (const e of viaContract) if (tags.of(e.party!.address)) e.party!.contract = false;
    // Swaps: did a bot trade around it, and how much worse could it have ended (rule 26)?
    const swaps = events.filter(e => e.timestamp >= options.from && (e.category === 'Swap' || e.category === 'Position') && !e.option), looked = { swaps: 0, pools: 0, failed: 0 };
    const pegged = (a: string, b: string) => { const [x, y] = [a, b].map(token => peggedTo(networkNames[network], token)); return x !== null && x === y; };
    await Promise.all(Array.from({ length: 6 }, async () => { for (let e = swaps.shift(); e; e = swaps.shift()) try {
      const nets = new Map<string, number>(); for (const [k, v] of e.deltas) { const { token } = splitKey(k); nets.set(token, (nets.get(token) ?? 0) + (token === 'native' ? v + (e.gasNative ?? 0) : v)); }
      const found = await checkSwap(calls.get(e.hash)!, [...nets].filter(([, v]) => Math.abs(v) > 1e-9).map(([token, amount]) => ({ token, amount })), { network, wallet, rpc: archive, wrappedNative: chain.wrappedNative, callData: reads.callData, units: async (token, raw) => Number(raw) / 10 ** (await reads.token(token)).decimals, pegged });
      if (!found) continue; e.looked = found.looked; looked.swaps++; if (found.looked) looked.pools++; if (found.attack) e.attack = found.attack; if (found.allowed !== undefined) e.allowed = found.allowed;
    } catch { looked.failed++; } }));
    if (looked.swaps) log(`${network}: ${looked.pools} of ${looked.swaps} swaps checked for attacks${looked.failed ? `, ${looked.failed} could not be read` : ''}`);
    // What one token cost or paid, for tokens nobody quotes: exchanges the wallet made itself, in all coins on the other side.
    for (const e of [...events].sort((a, b) => a.timestamp - b.timestamp)) {
      if (calls.get(e.hash)?.tx.from !== wallet) continue;
      const nets = new Map<string, number>(); let elsewhere = false;
      for (const [k, v] of e.deltas) { const { location, token } = splitKey(k); if (location !== 'wallet') elsewhere = true; else { const net = token === 'native' ? v + (e.gasNative ?? 0) : v; if (Math.abs(net) > 1e-12) nets.set(token, net); } }
      if (elsewhere) continue;
      for (const [token, v] of nets) {
        const others = [...nets].filter(([t]) => t !== token); if (!token.startsWith('0x') || !others.length || others.some(([, o]) => o * v > 0)) continue;
        const id = `${network}:${token}`, list = trades.get(id) ?? []; list.push({ t: e.timestamp, bought: v > 0, amount: Math.abs(v), per: new Map(others.map(([t, o]) => [t, Math.abs(o / v)])) }); trades.set(id, list);
      }
    }
    // Moves of Yieldbasis are only complete with what was there at each month start and after each of them.
    const there = yieldbasis && (yieldbasis.today || events.some(e => [...e.deltas.keys()].some(k => isYieldbasis(splitKey(k).location))));
    const readings = there ? await yieldbasis.book.readings(events, marks) : null;
    for (const [location, amounts] of yieldbasis?.today ?? []) { const place = yieldbasis!.book.place(location); if (!locations.has(location)) locations.set(location, place); for (const [token, amount] of amounts) anchor.holdings.set(holdingKey(network, location, token), amount); }
    if (yieldbasis) anchor.notRebuilt = anchor.notRebuilt.filter(p => p.network !== network || !yieldbasis.book.follows(p.id));
    perNetwork.push({ network, events, spam, marks, reader, yieldbasis: readings && { book: yieldbasis!.book, readings } });
  }
  /** The markets of Yieldbasis with what the wallet has there at the closing time. */
  async function openBook(network: NetworkId, archive: Rpc, block: number) {
    if (network !== 'ethereum') return null;
    try { const book = await openYieldbasis(pastClient(network, archive), wallet, block); return { book, today: await book.today(block) }; }
    catch (error) { log(`${network}: Yieldbasis not read (${error instanceof Error ? error.message.split('\n')[0] : 'error'})`); return null; }
  }
  const failures: string[] = [];
  const onExchange = await readExchange().catch(error => {
    log(`hyperliquid: past not read (${error instanceof Error ? error.message : 'error'})`);
    // Without it, months already saved would lose that money. The saved report is better than one with a hole.
    if (options.exchangeSaved?.length) throw new Error('Hyperliquid did not answer. Previous report retained.');
    failures.push('Hyperliquid did not give its earlier records, so only its closing balance is included.');
    return null;
  });
  const others = await readPlaces({ wallet, now: overview.exchanges ?? [], saved: options.exchangesSaved, readers: options.exchangeRecords ?? recordReaders(createAsk(fetcher)), from: options.from, end: options.anchorTime, log }); failures.push(...others.failures);
  for (const network of wanted) {
    const spamStart = spamRows.length, useStart = uses.length;
    try { await collect(network); }
    catch (error) {
      spamRows.length = spamStart;
      uses.length = useStart;
      for (const key of anchor.holdings.keys()) if (splitKey(key).network === network) anchor.holdings.delete(key);
      failures.push(networkNames[network] + ': transaction replay unavailable. Only checked closing balances are included.');
      log(network + ': replay failed (' + (error instanceof Error ? error.name : 'provider error') + ')');
      // Without it, months already saved would lose that network's money, payments and questions.
      if (options.networksSaved?.includes(network)) throw new Error(`${networkNames[network]} could not be read. Previous report retained.`);
    }
  }
  if (!perNetwork.length) throw new Error('No network could be replayed. Previous report retained.');
  // Prices for every token held or moved.
  const tokens = new Map<string, [NetworkId, string]>();
  for (const k of anchor.holdings.keys()) { const s = splitKey(k); if (s.token !== 'usd' && isNetworkId(s.network)) tokens.set(`${s.network}:${s.token}`, [s.network, s.token]); }
  for (const p of perNetwork) for (const e of p.events) for (const k of e.deltas.keys()) { const { token } = splitKey(k); tokens.set(`${p.network}:${token}`, [p.network, token]); }
  // What a Pendle token pays at maturity is counted in its accounting asset, so that asset's price is needed too.
  for (const [n, t] of [...tokens.values()]) { const unit = pendleTerm(n, t)?.unit; if (unit && wanted.includes(unit.network)) tokens.set(`${unit.network}:${unit.token}`, [unit.network, unit.token]); }
  if (onExchange) tokens.set(`arbitrum:${USDC}`, ['arbitrum', USDC]);
  for (const { reader: { priced } } of others.places) tokens.set(priced.join(':'), priced);
  const listed = await searchPayments(); named.push(...listed?.payments ?? []);
  for (const p of named) tokens.set(`${p.network}:${p.token}`, [p.network, p.token]);
  // When the wallet had each token. A stock that the replay cannot explain was there from the start.
  const use: TokenUse = new Map(), stock = new Map<string, number>(), wrap = (n: NetworkId, t: string) => t === 'native' ? txHistoryChain(n).wrappedNative : t;
  for (const [k, v] of anchor.holdings) { const s = splitKey(k); if (isNetworkId(s.network)) { const id = `${s.network}:${wrap(s.network, s.token)}`; stock.set(id, (stock.get(id) ?? 0) + v); } }
  const moves = new Map<string, { t: number; v: number }[]>();
  for (const p of perNetwork) for (const e of p.events) for (const [k, v] of e.deltas) { const id = `${p.network}:${wrap(p.network, splitKey(k).token)}`, list = moves.get(id) ?? []; list.push({ t: e.timestamp, v }); moves.set(id, list); }
  for (const [id, list] of moves) {
    const times = list.map(m => m.t), now = stock.get(id) ?? 0, opening = now - list.reduce((sum, m) => sum + m.v, 0), dust = 0.05 * list.reduce((sum, m) => sum + Math.abs(m.v), 0);
    use.set(id, { times, first: Math.abs(opening) > dust ? options.from : Math.min(...times), last: stock.has(id) ? options.anchorTime : Math.max(...times) });
  }
  // An exchange counts in its coin at every moment, whenever the wallet itself held that coin.
  for (const id of [`arbitrum:${USDC}`, ...others.places.map(p => p.reader.priced.join(':'))]) use.delete(id);
  log(`prices for ${tokens.size} tokens`);
  progress({ stage: 'prices' });
  const prices = await loadPrices([...tokens.values()], options.from, options.anchorTime, { wrappedNative: n => txHistoryChain(n).wrappedNative, readsFor: n => rpcFor(n).reads, blockAt, fetcher, log, exchanged, use, trades,
    priceStore: options.priceStore ?? (options.cacheDir ? filePriceStore(options.cacheDir) : undefined) });
  // A position that is a wallet coin with a price is now part of the replay.
  const replayed = (p: (typeof anchor.notRebuilt)[number]) => !!p.receipts?.length && p.receipts.every(t => anchor.holdings.has(holdingKey(p.network, 'wallet', t)) && prices.price(p.network, t, options.anchorTime) !== null);
  anchor.notRebuilt = anchor.notRebuilt.filter(p => !replayed(p));
  // Money paid to such an exchange or by it did not come in or go out, and was not swapped.
  for (const p of perNetwork) for (const e of p.events) { const exchange = withExchange.get(`${p.network}:${e.hash}`); if (exchange) markPayment(e, exchange, token => prices.price(p.network, token, e.timestamp)); }
  const results: RebuildResult[] = [];
  for (const { network, events, marks, reader, yieldbasis } of perNetwork) {
    const reads = rpcFor(network).reads;
    const holdings = new Map([...anchor.holdings].filter(([k]) => splitKey(k).network === network));
    const pools = yieldbasis?.book.past(yieldbasis.readings, events, holdings, options.anchorTime, (token, time) => prices.price(network, token, time));
    // Tokens still inside a farm, a lock or a crvUSD loan today: Wallet overview does not list them, so they are read on chain.
    const heldKeys = [...new Set(events.flatMap(e => [...e.deltas.keys()]))].map(splitKey).filter(k => /^(held|monad-stake|curve-loan|fraxlend-loan|maker|aave1|synthetix|redeem|rysk):/.test(k.location));
    const today = marks.at(-1);
    if (heldKeys.length && today) for (const [location, amounts] of await reader.at(today.block, heldKeys)) for (const [token, { amount }] of amounts) if (amount) holdings.set(holdingKey(network, location, token), amount);
    // Compound v3 rates are not in its logs: read them on chain once a week.
    const sampledRates = new Map<string, { t: number; supply: number | null; borrow: number | null }[]>(), cometBase = new Map<string, string>();
    for (const id of new Set([...holdings.keys(), ...events.flatMap(e => [...e.deltas.keys()])].map(k => splitKey(k).location).filter(l => l.startsWith('comet:')))) {
      const comet = id.slice(6), base = await reads.cometBase(comet); if (base) cometBase.set(id, base);
      const points = [];
      for (let t = options.from; t <= options.anchorTime; t += 7 * 86_400) { const r = await reads.cometRates(comet, await blockAt(network, t)); if (r) points.push({ t, ...r }); }
      sampledRates.set(`${id}|*`, points);
    }
    const nativeAt = new Map<number, number>();
    if (anchor.nativeTracked.has(network)) for (const m of marks) if (m.native !== null && m.time <= options.anchorTime) nativeAt.set(m.time, m.native);
    // When each position lived: it is read on chain only between its opening and its last transaction (or today).
    const lives = new Map<string, { opened: number; last: number; tokens: Set<string> }>();
    const life = (location: string) => { let l = lives.get(location); if (!l) lives.set(location, l = { opened: -Infinity, last: -Infinity, tokens: new Set() }); return l; };
    for (const k of holdings.keys()) { const s = splitKey(k), l = life(s.location); l.last = Infinity; l.tokens.add(s.token); }
    for (const e of events) { for (const k of e.deltas.keys()) { const s = splitKey(k), l = life(s.location); l.last = Math.max(l.last, e.timestamp); l.tokens.add(s.token); } for (const id of e.opened) life(id).opened = Math.max(life(id).opened, e.timestamp); }
    const openAt = (location: string, b: number) => { const l = lives.get(location)!; return l.opened < b && l.last >= b; };
    const isPool = (l: string) => (locations.get(l)?.kind === 'smart-vault' && /^fluid-nft-\d+$/.test(l)) || /^univ[34]:\d+$/.test(l);
    const measuredAt = new Map<number, Map<string, Map<string, MeasuredAmount>>>();
    for (const m of marks) {
      if (m.time > options.anchorTime) continue;
      const wanted = [...lives].filter(([l]) => l !== 'wallet' && !isPool(l) && !isYieldbasis(l) && openAt(l, m.time)).flatMap(([location, l]) => [...l.tokens].map(token => ({ location, token })));
      const read = await reader.at(m.block, wanted); if (m.wallet.size) read.set('wallet', m.wallet);
      for (const [location, amounts] of pools?.measured.get(m.time) ?? []) read.set(location, amounts);
      // Nothing exists before it was opened.
      for (const [location, l] of lives) if (l.opened >= m.time && !isPool(location)) read.set(location, new Map([...l.tokens].map(token => [token, { amount: 0, accrues: true }])));
      measuredAt.set(m.time, read);
    }
    // Fluid smart (DEX) vaults and Uniswap v4 liquidity: read each position on chain at every month start (pool shares
    // and liquidity change value with trades and fees).
    const smartAt = new Map<number, Map<string, Map<string, number>>>();
    for (const id of [...lives.keys()].filter(isPool)) for (const { time: b, block } of marks) {
      if (b > options.anchorTime || !openAt(id, b)) continue;
      const archive = txHistoryChain(network).archiveRpc;
      const real = id.startsWith('univ4:')
        ? await uniswapV4At(archive, network, BigInt(id.slice('univ4:'.length)), block, txHistoryChain(network).wrappedNative)
        : id.startsWith('univ3:') ? await uniswapV3At(archive, network, BigInt(id.slice('univ3:'.length)), block)
        : await smartVaultAt(archive, network, BigInt(id.slice('fluid-nft-'.length)), block, wallet);
      if (!real) { log(`${network}: ${id} could not be read on chain at ${new Date(b * 1000).toISOString().slice(0, 10)}; its value there comes from transactions only`); continue; }
      const fixed = new Map([...real].map(([t, v]) => [t === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' ? txHistoryChain(network).wrappedNative : t, v]));
      const at = smartAt.get(b) ?? new Map(); at.set(id, fixed); smartAt.set(b, at);
    }
    progress({ stage: 'rebuild', network });
    results.push(rebuildNetwork({ network, events, holdings, anchorTime: options.anchorTime, boundaries, prices, anchorRates: anchor.rates, rateLinks, locations, sampledRates, nativeAt, cometBase, smartAt, measuredAt, rewardsApr: anchor.rewardsApr, resets: pools?.resets, growth: pools?.growth, fixedYields: fixedYieldsOf(network, events, holdings, prices, options.from) }));
    log(`${network}: rebuilt ${events.length} transactions`);
  }
  for (const r of spamRows) for (const c of r.changes) if (isNetworkId(r.network) && !tokens.has(`${r.network}:${c.token}`)) tokens.set(`${r.network}:${c.token}`, [r.network, c.token]);
  const symbols = new Map<string, string>();
  for (const [key, [n, t]] of tokens) symbols.set(key, t === 'native' ? txHistoryChain(n).nativeSymbol : (await rpcFor(n).reads.token(t)).symbol);
  const symbol = (n: HistoryPlace, t: string) => symbols.get(`${n}:${t}`) ?? (t === 'usd' ? 'USD' : !isNetworkId(n) ? t.toUpperCase() : t.slice(0, 8));
  // Protocols the wallet used: each contract identified once (verified source name or token symbol), cached between runs.
  const nameCache: NameCache = (await options.nameCache?.read().catch(() => null)) ?? {}, before = Object.keys(nameCache).length;
  const protocols = await protocolsUsed(uses, (n, a) => identifyContract(n, a, rpcFor(n).archive, rpcFor(n).reads, fetcher, nameCache), (n, token, t) => prices.price(n, token, t))
    .catch(error => { log(`protocols used: not identified (${error instanceof Error ? error.message : 'error'})`); return undefined; });
  if (options.nameCache && Object.keys(nameCache).length > before) await options.nameCache.write(nameCache).catch(error => log(`contract names not saved (${error instanceof Error ? error.message : 'error'})`));
  if (protocols) log(`protocols used: ${protocols.length} (${protocols.filter(p => p.status === 'unsupported').length} not in DeFiMon)`);
  // Hyperliquid counts in USDC, valued like the USDC on the networks its transfers come from.
  const usdc = (t: number) => { const p = prices.price('arbitrum', USDC, t) ?? onExchange?.latest; if (!p) throw new Error('No USDC price for Hyperliquid. Previous report retained.'); return p; };
  const split = onExchange && await splitHyperliquid(onExchange.now.accounts), parts = split?.parts ?? [], past: FollowInput['past'] = new Map(), made = (r: RebuildResult) => Object.values(r.months).reduce((s, m) => s + m.market, 0);
  const exchange = onExchange && rebuildExchange(onExchange.found, { boundaries, anchorTime: options.anchorTime, closingUsd: onExchange.closingUsd, saved: options.exchangeSaved, usdc, parts });
  if (exchange) { results.push(exchange.result); locations.set(EXCHANGE, EXCHANGE_ACCOUNT); past.set('hyperliquid', { records: { ...onExchange!.found, ...split!.records }, price: usdc, resultUsd: made(exchange.result) }); }
  const exchanges: SavedExchange[] = [];
  for (const { place, reader, accounts, records: read, saved, closingUsd } of others.places) {
    const name = exchangeNames[place], coin = (t: number) => { const p = prices.price(...reader.priced, t); if (!p) throw new Error(`No ${reader.coin} price for ${name}. Previous report retained.`); return p; };
    // What was saved must not go missing. An exchange that is new here only waits for the next rebuild.
    try {
      const records = placePast(reader.coin, read, unsavedTimes(boundaries, saved?.values), options.from, options.anchorTime, closingUsd / coin(options.anchorTime)), split = await splitMonths(records, monthsToSplit(boundaries, options.anchorTime, saved?.split), saved?.split, m => log(`${place}: ${m}`));
      const { result, values } = rebuildExchange(records, { place, boundaries, anchorTime: options.anchorTime, closingUsd, saved: saved?.values, usdc: coin, parts: split }), account = exchangeAccount(place);
      results.push(result); locations.set(account.id, account); exchanges.push({ place, accounts, values, ...(split.length ? { split } : {}) }); past.set(place, { records, price: coin, resultUsd: made(result) });
    } catch (error) { if (saved) throw error; log(`${place}: ${error instanceof Error ? error.message : 'error'}`); failures.push(`${name}’s earlier records could not be used, so only its closing balance is included.`); }
  }
  const own = await followOwnReadings({ exchanges: overview.exchanges, saved: options.exchangesSaved, trading: options.tradingSaved, boundaries, from: options.from, end: options.anchorTime, replayed: new Set(perNetwork.map(p => p.network)), withExchange, rows: results.flatMap(r => r.ledger), named, listed,
    usdOf: async p => { const price = prices.price(p.network, p.token, p.time); return price === null ? null : Number(p.units) / 10 ** (p.token === 'native' ? 18 : (await rpcFor(p.network).reads.token(p.token)).decimals) * price; }, log });
  for (const x of own) { exchanges.push(x.saved); if (!x.followed) continue; const account = exchangeAccount(x.saved.place); results.push(x.followed.result); locations.set(account.id, account); past.set(x.saved.place, { ...x.followed.past, resultUsd: made(x.followed.result) }); }
  exchanges.push(...keepReadings(overview.exchanges ?? [], options.exchangesSaved?.filter(s => !isFollowed(s.place)), new Set([...exchanges.map(x => x.place), ...followedIds]), options.anchorTime));
  const trading = await followTrading({ hyperliquid: overview.hyperliquid, exchanges: overview.exchanges, saved: options.tradingSaved, from: options.from, end: options.anchorTime, past, log });
  const { pairs, unmatched } = matchBridges(results.flatMap(r => r.ledger), symbol);
  // Sent to a network DeFiMon reads and never seen there: the order may have gone on to another one.
  await Promise.all(unmatched.filter(r => r.valueUsd < 0 && isNetworkId(r.otherNetwork)).map(async r => { if (!isNetworkId(r.network)) return; const call = await rpcFor(r.network).reads.callData(r.hash), next = call && onwardNetwork(call, r.otherNetwork!, r.network); if (next) r.otherNetwork = next; }));
  // Loans that grew or shrank: how much of the rate's move came from that. A failure leaves it "not known" and never stops a rebuild.
  const ownRates = await ownBorrowing({
    results, boundaries, anchorTime: options.anchorTime, prices, link: key => { const of = eulerVaults.get(key); return of && of.size > 1 ? undefined : rateLinks.get(key); },
    blockAt: (n, time) => perNetwork.find(p => p.network === n)?.marks.find(m => m.time >= time)?.block,
    pools: async (n, block, loans) => pastPools(pastClient(n, rpcFor(n).archive), n, block, loans, loans.some(l => l.location.startsWith('aave3:')) ? await rpcFor(n).reads.providerPool(networks[n].aaveProvider).catch(() => null) : null),
  }).catch(error => { log(`own effect on loan rates: not known (${error instanceof Error ? error.message : 'error'})`); return undefined; });
  if (ownRates?.size) log(`own effect on loan rates: ${[...ownRates.values()].filter(v => v !== null).length} of ${ownRates.size} loan months`);
  const contractName = (n: HistoryPlace, a: string) => { const id = nameCache[`${n}:${a}`]; return id && (id.name || id.symbol) ? displayName(id, a) : tags.bridgeOf(a); };
  progress({ stage: 'report' });
  const money = await whoPaid();
  const output = buildReport({ payments: money.lines, questions: { ...money.summary, changed: [] },
    address: wallet, from: options.from, anchorTime: options.anchorTime, anchorFile: options.anchorFile ?? null, boundaries, results, pairs, unmatched, prices, locations, symbol,
    notRebuilt: anchor.notRebuilt.map(({ receipts: _, ...p }) => p), recovered, unidentified, rewardsApr: anchor.rewardsApr, ...(ownRates ? { ownRates } : {}), spamRemoved: perNetwork.reduce((s, p) => s + p.spam, 0), details, spamRows, ...(protocols ? { protocols } : {}), contractName, ...(exchange ? { exchange: exchange.values, exchangeParts: parts } : {}), exchanges, trading,
    notes: [...failures, 'Native-token moves without a log (plain transfers inside contracts) are found by checking the balance on chain at each month start; the difference shows as Not classified.'],
  });
  closeAtOverview(output.report, overview, options.rewards ?? null);
  money.file.generatedAt = output.report.generatedAt;
  // What was read about past blocks serves the next rebuild. Two days are more than any network needs to make a block final.
  if (kept) await Promise.all([...rpcs.keys()].map(async n => kept.save(n, await blockAt(n, options.anchorTime - 2 * 86_400)))).catch(() => log('Reads of past blocks were not kept for the next run'));
  return { ...output, questions: money.file };
  /** Payments of Polymarket Perps, whose contract has to be searched. Null when nobody needs them or the search failed. */
  async function searchPayments(): Promise<{ block: number; payments: SeenPayment[] } | null> {
    const had = options.exchangesSaved?.find(s => s.place === 'polymarket'), since = had?.readings?.find(r => r.sharesUsd !== undefined); if (!since || !perNetwork.some(p => p.network === 'polygon') || !had?.readings?.some(r => r.usd) && !overview.exchanges?.some(r => r.exchange === 'polymarket' && r.accounts.length)) return null;
    // Alchemy reads ten blocks at a time here. The public node reads thousands.
    const { logsRpc, maxLogRange } = txHistoryChain('polygon', {}), rpc = createRpc(logsRpc, { fetcher }), listed = had?.listed;
    try {
      const from = listed ? listed.block + 1 : await blockAt('polygon', Date.parse(since.time) / 1000 - 3_600), block = await blockAtTime(rpc, options.anchorTime), found: NamedPayment[] = from > block ? [] : await polymarketPayments(rpc, wallet, from, block, maxLogRange);
      const times = new Map(await Promise.all([...new Set(found.map(p => p.block))].map(async b => [b, parseInt((await rpc.call<{ timestamp: string }>('eth_getBlockByNumber', [`0x${b.toString(16)}`, false])).timestamp, 16)] as const)));
      log(`polymarket: ${found.length} new payments found in blocks ${from} to ${block}`);
      return { block, payments: [...(listed?.payments ?? []).map((p): SeenPayment => ({ place: 'polymarket', network: 'polygon', hash: p.hash, block: 0, token: PUSD, units: BigInt(Math.round(p.amount * 1e6)), time: p.time })), ...found.map(p => ({ ...p, time: times.get(p.block)! }))] };
    } catch (error) { log(`polymarket: payments not read (${error instanceof Error ? error.message.split('\n')[0] : 'error'})`); return null; }
  }
  /** Who is behind every payment from and to people and exchanges: public name tags first, then the owner's saved answers. */
  async function whoPaid() {
    const rows = results.flatMap(r => r.ledger).filter(r => r.time >= options.from), paid = moneyRows(rows, pairs), sent = new Map<string, { network: NetworkId; usd: number }>();
    const netValue = Math.max(0, ...[...boundaries, options.anchorTime].map(t => results.reduce((s, r) => s + (r.snapshots.find(x => x.time === t)?.valueUsd ?? 0), 0))), limit = questionLimit(netValue);
    await tags.find(paid.filter(r => r.party && Math.abs(principal(r)) >= 1).map(r => r.party!.address));
    // A bridge's own wallet pays out what was sent on another network, and money can come from a network this rebuild did not read.
    // DeFiMon can't see from where either came, so it doesn't ask.
    const read = new Set<string>(results.map(r => r.network)), bridged = paid.filter(r => r.party ? tags.bridgeOf(r.party.address) : r.otherNetwork && !read.has(r.otherNetwork)); for (const r of bridged) r.line = 'unseen';
    for (const r of paid) if (r.party && r.line !== 'unseen' && isNetworkId(r.network) && principal(r) < 0) { const a = r.party.address.toLowerCase(), s = sent.get(a) ?? { network: r.network, usd: 0 }; s.usd -= principal(r); sent.set(a, s); }
    const large = [...sent].filter(([a, s]) => s.usd >= limit && !tags.of(a)).sort((a, b) => b[1].usd - a[1].usd).map(([address, s]) => ({ address, network: s.network }));
    await findDepositAddresses(large, tags, n => { const url = alchemyUrl(n); return url ? createRpc(url, { fetcher }) : null; });
    await tags.save().catch(() => log('public name tags were not kept for the next run'));
    const answers = options.answers ? await options.answers() : null, sorted = sortMoney({ rows, pairs, answers, netValue, exchangeOf: tags.of, symbol, address: wallet, generatedAt: new Date().toISOString(),
      kindOf: (n, token) => isNetworkId(n) ? peggedTo(networkNames[n], token) : /usd|btc|eth/i.exec(token)?.[0].toUpperCase() ?? null, placeName: n => placeNames[n as HistoryPlace] ?? n });
    for (const [row, line] of sorted.lines) if (line === 'copied-address') row.line = line;
    for (const r of bridged) sorted.lines.set(r, 'unseen');
    return sorted;
  }
}
/** The rate each Pendle token held or moved here locked in, from what the wallet bought and sold in all its places together. */
function fixedYieldsOf(network: NetworkId, events: InterpretedTx[], holdings: Map<string, number>, prices: PriceBook, from: number): NonNullable<RebuildInput['fixedYields']> {
  const now = new Map<string, number>(), moves = new Map<string, { t: number; amount: number }[]>(), out: NonNullable<RebuildInput['fixedYields']> = new Map();
  for (const [k, v] of holdings) { const { token } = splitKey(k); now.set(token, (now.get(token) ?? 0) + v); }
  for (const e of events) { const net = new Map<string, number>(); for (const [k, v] of e.deltas) { const { token } = splitKey(k); net.set(token, (net.get(token) ?? 0) + v); } for (const [token, amount] of net) if (Math.abs(amount) > 1e-12 && e.timestamp >= from) moves.set(token, [...moves.get(token) ?? [], { t: e.timestamp, amount }]); }
  for (const token of new Set([...now.keys(), ...moves.keys()])) {
    const term = pendleTerm(network, token); if (!term) continue;
    const list = moves.get(token) ?? [], opening = (now.get(token) ?? 0) - list.reduce((s, m) => s + m.amount, 0);
    out.set(token, { line: term.kind === 'PT' ? 'fixed-yield' : 'bought-yield', usd: fixedYield({ term, opening, from, moves: list, price: t => prices.price(network, token, t), unitPrice: t => prices.price(term.unit.network, term.unit.token, t) }) });
  }
  return out;
}
async function currentPrices(network: NetworkId, tokens: string[], fetcher: typeof fetch): Promise<Map<string, number>> {
  const chain = txHistoryChain(network).llama, out = new Map<string, number>();
  for (let i = 0; i < tokens.length; i += 60) {
    const batch = tokens.slice(i, i + 60), url = `https://coins.llama.fi/prices/current/${batch.map(t => `${chain}:${t}`).join(',')}`;
    try { const body = await (await fetcher(url, { signal: AbortSignal.timeout(30_000) })).json() as { coins: Record<string, { price: number; confidence?: number }> }; for (const [k, v] of Object.entries(body.coins ?? {})) if ((v.confidence ?? 1) * 100 >= config.prices.historyMinimumConfidencePercent) out.set(k.split(':')[1]!.toLowerCase(), v.price); } catch { /* unpriced */ }
  }
  return out;
}
