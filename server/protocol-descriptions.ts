import { readdirSync, readFileSync } from 'node:fs';
import type { NetworkId } from '../src/types.js';
/**
 * Protocol descriptions (config/protocols/*.json): how each protocol is put together from the DeFiMon Manifest's
 * building blocks, and where on chain its numbers are read. The accounting comes with the block, so a new protocol
 * needs a description and no new accounting.
 */
export const BLOCKS = ['cash', 'deposit', 'debt', 'fixed-claim', 'bought-yield', 'pool-share', 'option', 'reward', 'in-transit'] as const;
export type Block = typeof BLOCKS[number];
export const LABELS = ['locked', 'shared'] as const;
export type BlockLabel = typeof LABELS[number];
type ByNetwork<T> = Partial<Record<NetworkId, T>>;
export interface Instrument {
  id: string; block: Block; labels?: BlockLabel[];
  /** Tokens that are this instrument (a receipt or share token the wallet holds). */
  tokens?: ByNetwork<string[]>;
  /** Contracts that keep the wallet's tokens without giving a receipt token (farms, stakes, locks). */
  heldIn?: ByNetwork<string[]>;
  /** For `heldIn`: the tokens such a contract keeps. */
  holds?: ByNetwork<string[]>;
  /** For `heldIn`: the read that returns the wallet's amount, taking the wallet address. */
  balance?: string;
  /** For `tokens` with no market price: what one share is worth, in the underlying token. */
  shareOf?: { underlying: ByNetwork<string>; perShare: string };
  /** Where the addresses and reads above were checked. */
  evidence: string;
}
export interface ProtocolDescription { protocol: string; name: string; version: number; instruments: Instrument[] }
const NETWORKS = new Set<string>(['ethereum', 'plasma', 'arbitrum', 'base', 'bsc', 'arc', 'monad', 'avalanche', 'hyperevm']);
const ADDRESS = /^0x[0-9a-f]{40}$/, SIGNATURE = /^[a-zA-Z_]\w*\([a-z0-9,]*\)$/;
/** One address in, one amount out: the reads a description may name. */
export const SHARE_READS = ['convertToAssets(uint256)', 'previewRedeem(uint256)', 'toAssetAmount(uint256,bool)'] as const;
/** Every problem in a description, in words (empty when it is valid). */
export function descriptionProblems(value: unknown): string[] {
  const d = value as ProtocolDescription, problems: string[] = [];
  if (!d || typeof d !== 'object') return ['not an object'];
  if (typeof d.protocol !== 'string' || !/^[a-z0-9-]+$/.test(d.protocol)) problems.push('protocol must be a lower-case id');
  if (typeof d.name !== 'string' || !d.name) problems.push('name is missing');
  if (!Number.isInteger(d.version) || d.version < 1) problems.push('version must be a whole number from 1');
  if (!Array.isArray(d.instruments) || !d.instruments.length) return [...problems, 'instruments are missing'];
  const ids = new Set<string>();
  for (const i of d.instruments) {
    const at = `instrument ${i.id ?? '?'}`;
    if (typeof i.id !== 'string' || !i.id || ids.has(i.id)) problems.push(`${at}: id is missing or repeated`);
    ids.add(i.id);
    if (!BLOCKS.includes(i.block)) problems.push(`${at}: unknown block ${String(i.block)}`);
    if (i.labels?.some(l => !LABELS.includes(l))) problems.push(`${at}: unknown label`);
    for (const field of ['tokens', 'heldIn', 'holds'] as const) for (const [n, list] of Object.entries(i[field] ?? {})) {
      if (!NETWORKS.has(n)) problems.push(`${at}: unknown network ${n}`);
      if (!Array.isArray(list) || !list.length || list.some(a => !ADDRESS.test(a))) problems.push(`${at}: ${field} needs lower-case addresses`);
    }
    if (!i.tokens && !i.heldIn) problems.push(`${at}: needs tokens or heldIn`);
    if (i.heldIn && (!i.holds || Object.keys(i.heldIn).some(n => !i.holds?.[n as NetworkId]))) problems.push(`${at}: heldIn needs holds on the same networks`);
    if (i.balance !== undefined && !(SIGNATURE.test(i.balance) && i.balance.endsWith('(address)'))) problems.push(`${at}: balance must be a read that takes one address`);
    if (i.shareOf) {
      if (!(SHARE_READS as readonly string[]).includes(i.shareOf.perShare)) problems.push(`${at}: unknown perShare read`);
      for (const n of Object.keys(i.tokens ?? {})) if (!ADDRESS.test(i.shareOf.underlying?.[n as NetworkId] ?? '')) problems.push(`${at}: shareOf needs an underlying token on ${n}`);
    }
    if (typeof i.evidence !== 'string' || !i.evidence.startsWith('https://')) problems.push(`${at}: evidence must be a link`);
  }
  return problems;
}
export function readDescriptions(directory = new URL('../config/protocols/', import.meta.url)): ProtocolDescription[] {
  const files = readdirSync(directory).filter(f => f.endsWith('.json')).sort(), out: ProtocolDescription[] = [];
  for (const file of files) {
    const value = JSON.parse(readFileSync(new URL(file, directory), 'utf8')) as ProtocolDescription, problems = descriptionProblems(value);
    if (problems.length) throw new Error(`config/protocols/${file}: ${problems.join('; ')}`);
    if (file !== `${value.protocol}.json`) throw new Error(`config/protocols/${file}: the file must be named ${value.protocol}.json`);
    out.push(value);
  }
  return out;
}
export const protocolDescriptions = readDescriptions();
