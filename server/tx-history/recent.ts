import parameters from '../../config/config.json' with { type: 'json' };
import { alchemyFetch } from '../nodes.js';
import { isNetworkId } from '../../src/networks.js';
import type { NetworkId } from '../../src/types.js';
import type { LedgerFileRow, WalletMonthsReport } from '../../src/wallet-months.js';
import { checkTransaction, checkTransferToken, markUnsolicitedTokens, type HistoryTransfer, type TokenVerdict } from '../spam-tokens.js';
import { alchemyWalletTransactions } from './alchemy.js';
import { createChainReads } from './chain-reads.js';
import { txHistoryChain } from './chains.js';
import { interpretTransaction } from './interpret.js';
import { pastClient } from './own-borrowing.js';
import { createRpc, type Rpc } from './rpc.js';
import { blockAtTime, loadTransactions, walletLogs } from './scan.js';
import { describe, txDetail } from './tx-detail.js';
import { splitKey, type Location } from './types.js';
import { yieldbasisIn } from './yieldbasis.js';

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export interface RecentTransactions {
  address: string; since: string; checkedAt: string; rows: LedgerFileRow[]; failedNetworks: NetworkId[];
  /** Why each failed network could not be read (plain words; never contains a provider URL or key). */
  failures?: { network: NetworkId; reason: string }[];
}
/** Networks whose public nodes cannot list a wallet's transactions: read only through the Alchemy key. */
const ALCHEMY_ONLY = new Set<NetworkId>(['base']);
/** An error message without URLs or keys, short enough to show. */
export const safeReason = (error: unknown) => (error instanceof Error ? error.message : 'error').replace(/https?:\/\/\S+/g, 'the provider').replace(/[A-Za-z0-9_-]{24,}/g, '…').slice(0, 160);

/**
 * Transactions after the daily rebuild (History): when a person checks a wallet, the blocks after the rebuild's
 * starting point (`report.to`, usually less than 24 hours) are read on each rebuilt network, decoded the same way as
 * the rebuild, and returned as ledger rows (spam included and labelled). Values use current prices; these
 * transactions join the month figures at the next daily rebuild. A network that cannot be read is listed in
 * `failedNetworks` rather than shown as having no transactions.
 */
export async function recentTransactions(report: Pick<WalletMonthsReport, 'address' | 'to' | 'networks' | 'holdings'>, options: { fetcher?: typeof fetch; now?: number } = {}): Promise<RecentTransactions> {
  const fetcher = options.fetcher ?? alchemyFetch, wallet = report.address.toLowerCase(), since = Math.floor(Date.parse(report.to) / 1000);
  const rows: LedgerFileRow[] = [], failedNetworks: NetworkId[] = [], failures: { network: NetworkId; reason: string }[] = [];
  const known = new Set(report.holdings.map(h => `${h.network}:${h.token}`));
  for (const network of report.networks.filter(isNetworkId)) {
    try {
      const chain = txHistoryChain(network);
      if (ALCHEMY_ONLY.has(network) && !chain.alchemy && !process.env.BASE_LOGS_RPC_URL) throw new Error(`the server has no Alchemy key (BASE_ALCHEMY_URL), and public ${network} nodes cannot list a wallet's transactions`);
      const logsRpc: Rpc = createRpc(chain.logsRpc, { fetcher }), archive = createRpc(chain.archiveRpc, { fetcher }), reads = createChainReads(archive);
      const latest = parseInt(await logsRpc.call<string>('eth_blockNumber', []), 16);
      const fromBlock = (await blockAtTime(logsRpc, since)) + 1;
      if (fromBlock > latest) continue;
      const found = chain.alchemy ? await alchemyWalletTransactions(logsRpc, network, wallet, fromBlock, latest) : await walletLogs(logsRpc, wallet, fromBlock, latest, chain.maxLogRange);
      const hashes = [...new Set(found.map(l => l.transactionHash))];
      if (!hashes.length) continue;
      const receipts: Rpc = { ...logsRpc, call: async <T,>(method: string, params: unknown[]) => { try { return await logsRpc.call<T>(method, params); } catch { return archive.call<T>(method, params); } } } as Rpc;
      const txs = (await loadTransactions(receipts, network, hashes, wallet)).filter(t => t.timestamp > since);
      const moved = new Set<string>();
      for (const t of txs) for (const l of t.receipt.logs) if (l.topics[0] === TRANSFER && l.topics.length === 3 && [l.topics[1], l.topics[2]].some(x => x?.toLowerCase().endsWith(wallet.slice(2)))) moved.add(l.address.toLowerCase());
      const yieldbasis = network === 'ethereum' ? await yieldbasisIn(pastClient(network, archive), wallet, latest, new Set(txs.flatMap(t => t.receipt.logs.map(l => l.address)))).catch(() => null) : null;
      const prices = await currentPrices(chain.llama, [...moved, chain.wrappedNative], fetcher);
      const verdicts = new Map<string, TokenVerdict>();
      for (const token of moved) { const info = await reads.token(token); verdicts.set(`${network}:${token}`, checkTransferToken({ network, address: token, symbol: info.symbol, name: info.name ?? null }, prices.get(token) ?? null, new Set([...[...known].filter(k => k.startsWith(`${network}:`)), ...[...yieldbasis?.receipts ?? []].map(t => `${network}:${t}`)])).verdict); }
      const transfersOf = (t: (typeof txs)[number]): HistoryTransfer[] => t.receipt.logs.filter(l => l.topics[0] === TRANSFER && l.topics.length === 3).map(l => ({ token: { network, address: l.address }, from: `0x${l.topics[1]!.slice(26)}`, to: `0x${l.topics[2]!.slice(26)}`, amount: BigInt(l.data === '0x' ? 0 : l.data) }));
      markUnsolicitedTokens(wallet, txs.map(t => ({ sender: t.tx.from, transfers: transfersOf(t) })), verdicts);
      const locations = new Map<string, Location>(report.holdings.map(h => [h.location, { id: h.location, label: h.label, protocol: '', kind: 'lending' as const }]));
      const symbol = async (t: string) => t === 'native' ? chain.nativeSymbol : (await reads.token(t)).symbol;
      const price = (t: string) => t === 'native' ? prices.get(chain.wrappedNative) ?? null : prices.get(t) ?? null;
      for (const t of txs) {
        const transfers = transfersOf(t);
        const check = checkTransaction(wallet, t.tx.from, transfers, verdicts);
        const detail = await txDetail(t, network, wallet, reads);
        const e = check.spam ? null : await interpretTransaction(t, { wallet, network, reads, wrappedNative: chain.wrappedNative, isSpam: x => verdicts.get(`${network}:${x}`) === 'spam', locations, rateLinks: new Map(), yieldbasis });
        const category = !e ? 'Spam' : e.category, notes = !e ? [check.reason ?? 'Spam'] : e.spam ? [e.spam] : e.notes;
        const changes = e ? [...e.deltas].map(([k, amount]) => ({ ...splitKey(k), amount })) : [];
        const tokens = [];
        let valueUsd = 0;
        for (const c of changes) {
          if (Math.abs(c.amount) < 1e-12) continue;
          const p = price(c.token); if (p !== null && category !== 'Spam') valueUsd += c.amount * p;
          tokens.push({ location: c.location, label: c.location === 'wallet' ? 'Wallet' : locations.get(c.location)?.label ?? c.location, token: c.token, symbol: await symbol(c.token), amount: c.amount });
        }
        const said = tokens.map(c => ({ label: c.label, symbol: c.symbol, wallet: c.location === 'wallet', amount: c.location === 'wallet' && c.token === 'native' ? c.amount + detail.gasFee : c.amount })).filter(c => Math.abs(c.amount) > 1e-12);
        rows.push({
          time: new Date(t.timestamp * 1000).toISOString(), network, hash: t.hash, category, valueUsd: Math.round(valueUsd * 100) / 100,
          changes: tokens.map(c => `${c.label}: ${c.symbol} ${c.amount > 0 ? '+' : ''}${Number(c.amount.toPrecision(6))}`).join('; '), notes: notes.join('; '),
          description: describe(category, said, notes), tokens, ...(e?.bridgeGuid ? { bridgeGuid: e.bridgeGuid } : {}),
          block: detail.block, from: detail.from, to: detail.to, method: detail.method, gasFee: detail.gasFee, status: detail.status, events: detail.events, counterparties: detail.counterparties,
        });
      }
    } catch (error) { failedNetworks.push(network); failures.push({ network, reason: safeReason(error) }); console.warn(`recent transactions: ${network} not read (${safeReason(error)})`); }
  }
  rows.sort((a, b) => b.time.localeCompare(a.time));
  return { address: wallet, since: report.to, checkedAt: new Date(options.now ?? Date.now()).toISOString(), rows, failedNetworks, failures };
}

async function currentPrices(llama: string, tokens: string[], fetcher: typeof fetch): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < tokens.length; i += 60) {
    const batch = tokens.slice(i, i + 60), url = `https://coins.llama.fi/prices/current/${batch.map(t => `${llama}:${t}`).join(',')}`;
    try { const body = await (await fetcher(url, { signal: AbortSignal.timeout(30_000) })).json() as { coins: Record<string, { price: number; confidence?: number }> }; for (const [k, v] of Object.entries(body.coins ?? {})) if ((v.confidence ?? 1) * 100 >= parameters.prices.historyMinimumConfidencePercent) out.set(k.split(':')[1]!.toLowerCase(), v.price); } catch { /* unpriced */ }
  }
  return out;
}
