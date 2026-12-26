import type { Asset, MerklRewards, Portfolio, Position, ProtocolResult, WalletBalances, WalletToken } from './types';
import type { PoolPosition, PoolResult } from './pools';
import type { UniswapResult } from './uniswap';
/**
 * Wallet history snapshots keep only what has a balance, to keep analysis/wallet-history/*.json small:
 * - lending positions with any non-zero asset balance (dust included), and only their non-zero assets;
 * - wallet tokens with a non-zero balance (dust and balances without a USD price included),
 *   liquidity positions with liquidity or value, Merkl rewards with a balance;
 * - explanatory text (coverage, position notes, rate notes, LLTV notes, price sources), the state of lending pools, what past and market prices say about a loan, the readings behind Fluid's trading income and raw duplicates are removed;
 * - network block numbers are kept only for networks with kept data or a failed read.
 * Unknown is never zero: readers or networks that were not fully checked stay listed with their status and message,
 * and positions or tokens whose value could not be priced are kept.
 */
const complete = (status: string, discovery?: boolean) => status === 'ok' && discovery !== false;
function compactAsset(asset: Asset): Asset {
  const { usdPriceSource: _s, lltvNote: _l, loanRate: _r, poolFree: _f, poolLoss: _p, borrowRate30d: _m, ...rest } = asset;
  const rate = <T extends { note: string } | undefined>(r: T) => { if (!r) return r; const { note: _n, ...v } = r as { note: string }; return v as unknown as T; };
  return { ...rest, supplyRate: rate(rest.supplyRate), borrowRate: rate(rest.borrowRate), intrinsicSupplyRate: rate(rest.intrinsicSupplyRate), merklSupplyRate: rate(rest.merklSupplyRate), merklBorrowRate: rate(rest.merklBorrowRate), ...(rest.v4Reserves ? { v4Reserves: rest.v4Reserves.filter(r => r.supplied !== 0 || r.borrowed !== 0) } : {}) };
}
export const positionHasValue = (position: Position) => position.assets.some(a => a.supplied !== 0 || a.borrowed !== 0);
function compactProtocol(protocol: ProtocolResult): ProtocolResult | null {
  const positions = protocol.positions.filter(positionHasValue).map(({ notes: _n, riskOutlook: _r, marketHealth: _m, poolShares: _p, ...p }) => ({ ...p, notes: [] as string[], assets: p.assets.filter(a => a.supplied !== 0 || a.borrowed !== 0).map(compactAsset) }));
  const checked = complete(protocol.status, protocol.balanceDiscoveryComplete);
  const { coverage: _c, rewards, ...rest } = protocol, waiting = rewards?.filter(r => r.owed > 0);
  if (!positions.length && checked && !waiting?.length) return null;
  return { ...rest, ...(rewards === null ? { rewards } : waiting?.length ? { rewards: waiting } : {}), positions } as ProtocolResult;
}
/** Unknown balances (null) are kept: unknown is never zero. */
export const tokenHasValue = (token: WalletToken) => token.balance !== 0 || (token.valueUsd !== null && token.valueUsd !== 0);
function compactToken(token: WalletToken): WalletToken {
  const { usdPriceSource: _s, pendleReference: _r, ...rest } = token;
  if (rest.intrinsicSupplyRate) { const { note: _n, ...rate } = rest.intrinsicSupplyRate; rest.intrinsicSupplyRate = rate as typeof rest.intrinsicSupplyRate; }
  return rest;
}
function compactWallet(wallet: WalletBalances): WalletBalances | null {
  const tokens = wallet.tokens.filter(tokenHasValue).map(compactToken);
  const pendleChecked = !wallet.pendle || complete(wallet.pendle.status, wallet.pendle.balanceDiscoveryComplete);
  if (!tokens.length && complete(wallet.status) && pendleChecked) return null;
  const { coverage: _c, pendle, ...rest } = wallet;
  const { coverage: _pc, ...pendleRest } = pendle ?? { coverage: '' };
  return { ...rest, tokens, ...(pendle && !pendleChecked ? { pendle: pendleRest } : {}) } as WalletBalances;
}
const poolHasValue = (p: PoolPosition) => p.liquidity !== '0' || p.netValueUsd !== 0;
function compactPools<T extends UniswapResult | PoolResult>(result: T): T | null {
  const positions = result.positions.filter(poolHasValue);
  if (!positions.length && result.status === 'ok') return null;
  const { coverage: _c, ...rest } = result;
  return { ...rest, positions } as T;
}
export function compactPortfolio(portfolio: Portfolio): Portfolio {
  const { walletHistory: _h, ...rest } = portfolio;
  const protocols = portfolio.protocols.map(compactProtocol).filter((p): p is ProtocolResult => !!p);
  const wallets = portfolio.wallets?.map(compactWallet).filter((w): w is WalletBalances => !!w);
  const uniswap = portfolio.uniswap?.map(compactPools).filter((u): u is UniswapResult => !!u);
  const liquidity = portfolio.liquidity?.map(compactPools).filter((u): u is PoolResult => !!u);
  // Keep a network's block only where something was kept on it, or where the network read failed.
  const used = new Set<string>([...protocols.map(p => p.chain ?? ''), ...(wallets ?? []).map(w => w.chain), ...(portfolio.rysk ?? []).map(r => r.chain), ...[...(uniswap ?? []), ...(liquidity ?? [])].map(u => u.chain)]);
  return {
    ...rest,
    protocols,
    ...(wallets ? { wallets } : {}),
    ...(uniswap ? { uniswap } : {}),
    ...(liquidity ? { liquidity } : {}),
    ...(portfolio.networks ? { networks: portfolio.networks.filter(n => n.status !== 'ok' || used.has(n.chain)) } : {}),
  };
}
export function compactRewards(rewards: MerklRewards | null): MerklRewards | null {
  if (!rewards) return null;
  // Merkl opportunities are kept: they are the wallet's matched reward campaigns, needed to recompute Merkl APR
  // (and so Monthly NPL and APR) from a saved snapshot. They are listed per wallet and small.
  return {
    ...rewards,
    networks: rewards.networks.flatMap(network => {
      const list = network.rewards.filter(r => r.unclaimed !== 0 || r.pending !== 0).map(({ usdPriceSource: _s, unclaimedRaw: _u, pendingRaw: _p, ...r }) => r as typeof network.rewards[number]);
      if (!list.length && network.status === 'ok') return [];
      return [{ ...network, rewards: list }];
    }),
  };
}
/**
 * Snapshots are stored as compact JSON (no indentation), like cookbook.json: indentation made files ~40–60% larger.
 * `compactSnapshot` applies the compact content rules and is safe to run again on an already compact snapshot.
 */
export const serializeSnapshot = (snapshot: unknown) => `${JSON.stringify(snapshot)}\n`;
export function compactSnapshot<T extends { version?: number; address?: string; portfolio: Portfolio; rewards?: MerklRewards | null }>(data: T): T {
  return { ...data, version: (data.version ?? 0) >= 3 || data.rewards?.opportunities ? 3 : 2, ...(data.address ? { address: data.address.toLowerCase() } : {}), portfolio: compactPortfolio(data.portfolio), rewards: compactRewards(data.rewards ?? null) };
}
/** Drive app property set on snapshot files stored in this format, so the monitor rewrites each older file only once. */
export const SNAPSHOT_FORMAT = { key: 'format', value: 'compact-json' } as const;
