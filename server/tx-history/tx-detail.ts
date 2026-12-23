import { keccak256, toHex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { eventsByTopic } from './abi.js';
import type { ChainReads } from './chain-reads.js';
import { contractLabel } from './labels.js';
import type { ChainTx } from './types.js';

/**
 * What the ledger file keeps about each transaction besides its holding changes, so the transaction can be read again
 * later without downloading or decoding it: who sent it and to which contract, the function called, the gas paid, every
 * event it emitted (named where the engine knows the event), and the addresses the wallet's tokens moved to or from.
 */
export interface TxDetail { block: number; from: string; to: string | null; method: string; gasFee: number; status: 'ok' | 'failed'; events: string[]; counterparties: string[] }

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** Events the engine reads by topic (not through the shared ABI) and other common ones, for readable names. */
const extraNames = new Map(Object.entries({
  'ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)': 'Uniswap v4 ModifyLiquidity',
  'Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)': 'Uniswap v4 Swap',
  'Swap(address,address,int256,int256,uint160,uint128,int24)': 'Uniswap v3 Swap',
  'IncreaseLiquidity(uint256,uint128,uint256,uint256)': 'Uniswap v3 IncreaseLiquidity',
  'DecreaseLiquidity(uint256,uint128,uint256,uint256)': 'Uniswap v3 DecreaseLiquidity',
  'Collect(uint256,address,uint256,uint256)': 'Uniswap v3 Collect',
  'RedeemRewards(address,uint256[])': 'Pendle RedeemRewards',
  'RedeemInterest(address,uint256)': 'Pendle RedeemInterest',
  'Claimed(uint256,address,address,uint256)': 'Rewards Claimed',
  'Claimed(address,address,address,uint256)': 'Rewards Claimed',
  'RewardsClaimed(address,address,address,address,uint256)': 'RewardsClaimed',
  'Approval(address,address,uint256)': 'Approval',
  'Sync(uint112,uint112)': 'Uniswap v2 Sync',
  'Swap(address,uint256,uint256,uint256,uint256,address)': 'Uniswap v2 Swap',
}).map(([sig, name]) => [keccak256(toHex(sig)), name]));

export function eventName(topic0: string | undefined): string {
  if (!topic0) return 'Anonymous event';
  return extraNames.get(topic0 as `0x${string}`) ?? eventsByTopic.get(topic0)?.name ?? `Event ${topic0.slice(0, 10)}`;
}

/** Reads the detail of one transaction from its receipt (token symbols from the chain reads, which are cached). */
export async function txDetail(item: ChainTx, network: NetworkId, wallet: string, reads: ChainReads): Promise<TxDetail> {
  const W = wallet.toLowerCase(), short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const name = async (address: string) => {
    if (address === W) return 'wallet';
    const label = contractLabel(network, address, '');
    if (!label.startsWith(' ')) return label;
    try { const t = await reads.token(address); if (t.symbol && t.symbol !== '?') return `${t.symbol} ${short(address)}`; } catch { /* not a token */ }
    return short(address);
  };
  const counts = new Map<string, number>(), counterparties = new Set<string>();
  for (const [address, topic, n] of item.others ?? []) counts.set(`${await name(address)}: ${eventName(topic)}`, n);
  for (const l of item.receipt.logs) {
    const address = l.address.toLowerCase();
    let text = `${await name(address)}: ${eventName(l.topics[0])}`;
    if (l.topics[0] === TRANSFER && l.topics.length === 3) {
      const from = `0x${l.topics[1]!.slice(26)}`.toLowerCase(), to = `0x${l.topics[2]!.slice(26)}`.toLowerCase();
      if (from === W || to === W) {
        const other = from === W ? to : from; counterparties.add(other);
        let amount = '';
        try { const t = await reads.token(address); amount = ` ${Number((Number(BigInt(l.data === '0x' ? 0 : l.data)) / 10 ** t.decimals).toPrecision(6))}`; } catch { /* unknown decimals */ }
        text = `${await name(address)}: Transfer${amount} ${from === W ? `wallet → ${await name(to)}` : `${await name(from)} → wallet`}`;
      }
    }
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  const fee = item.tx.from.toLowerCase() === W ? Number(BigInt(item.receipt.gasUsed) * BigInt(item.receipt.effectiveGasPrice ?? item.tx.gasPrice ?? '0x0') + BigInt(item.receipt.l1Fee ?? '0x0')) / 1e18 : 0;
  return {
    block: item.block, from: item.tx.from.toLowerCase(), to: item.tx.to?.toLowerCase() ?? null, method: item.tx.input.slice(0, 10),
    gasFee: fee, status: item.receipt.status === '0x1' ? 'ok' : 'failed',
    events: [...counts].map(([t, n]) => n > 1 ? `${t} ×${n}` : t), counterparties: [...counterparties],
  };
}

/** One plain sentence for the ledger: what the wallet paid and received, and which positions changed. */
export function describe(category: string, changes: { label: string; symbol: string; amount: number; wallet: boolean }[], notes: string[]): string {
  const fmt = (c: { symbol: string; amount: number }) => { const a = Math.abs(c.amount); return `${a < 0.001 ? String(Number(a.toPrecision(3))) : Number(a.toPrecision(6)).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${c.symbol}`; };
  const wallet = changes.filter(c => c.wallet), positions = changes.filter(c => !c.wallet);
  const paid = wallet.filter(c => c.amount < 0), got = wallet.filter(c => c.amount > 0);
  const parts = category ? [category] : [], said = [...new Set(notes)];
  if (paid.length) parts.push(`paid ${paid.map(fmt).join(', ')}`);
  if (got.length) parts.push(`received ${got.map(fmt).join(', ')}`);
  const byLabel = new Map<string, typeof positions>(); for (const c of positions) byLabel.set(c.label, [...(byLabel.get(c.label) ?? []), c]);
  for (const [label, list] of byLabel) parts.push(`${label}: ${list.map(c => `${c.amount > 0 ? '+' : '−'}${fmt(c)}`).join(', ')}`);
  const text = parts.join('; ') || 'No coins moved'; return `${text[0]!.toUpperCase()}${text.slice(1)}.${said.length ? ` ${said.join(' ')}` : ''}`;
}
