import type { Asset, MerklRewards, Portfolio, Position, ProtocolResult, WalletBalances, WalletToken } from './types';
import type { UniswapPosition, UniswapResult } from './uniswap';
/**
 * Wallet history snapshots keep only what carries value, to keep analysis/wallet-history/*.json small:
 * - lending positions with a balance (dust below $0.01 on both sides is dropped), and only their non-zero assets;
 * - wallet tokens worth $0.01 or more, Uniswap positions worth $0.01 or more, Merkl rewards with a balance;
 * - explanatory text (coverage, position notes, rate notes, LLTV notes, price sources) and raw duplicates are removed;
 * - network block numbers are kept only for networks with kept data or a failed read.
 * Unknown is never zero: readers or networks that were not fully checked stay listed with their status and message,
 * and positions or tokens whose value could not be priced are kept.
 */
const DUST = 0.01;
const valuable = (usd: number | null | undefined) => usd === null || usd === undefined || Math.abs(usd) >= DUST;
const complete = (status: string, discovery?: boolean) => status === 'ok' && discovery !== false;
function compactAsset(asset: Asset): Asset {
  const { usdPriceSource: _s, lltvNote: _l, ...rest } = asset;
  const rate = <T extends { note: string } | undefined>(r: T) => { if (!r) return r; const { note: _n, ...v } = r as { note: string }; return v as unknown as T; };
  return { ...rest, supplyRate: rate(rest.supplyRate), borrowRate: rate(rest.borrowRate), intrinsicSupplyRate: rate(rest.intrinsicSupplyRate), merklSupplyRate: rate(rest.merklSupplyRate), merklBorrowRate: rate(rest.merklBorrowRate), ...(rest.v4Reserves ? { v4Reserves: rest.v4Reserves.filter(r => r.supplied !== 0 || r.borrowed !== 0) } : {}) };
}
export function positionHasValue(position: Position): boolean {
  const amounts = position.assets.some(a => a.supplied !== 0 || a.borrowed !== 0);
  return amounts && (valuable(position.suppliedUsd) && position.suppliedUsd !== 0 || valuable(position.debtUsd) && position.debtUsd !== 0 || position.suppliedUsd === null || position.debtUsd === null);
}
function compactProtocol(protocol: ProtocolResult): ProtocolResult | null {
  const positions = protocol.positions.filter(positionHasValue).map(({ notes: _n, ...p }) => ({ ...p, notes: [] as string[], assets: p.assets.filter(a => a.supplied !== 0 || a.borrowed !== 0).map(compactAsset) }));
  const checked = complete(protocol.status, protocol.balanceDiscoveryComplete);
  if (!positions.length && checked) return null;
  const { coverage: _c, ...rest } = protocol;
  return { ...rest, positions } as ProtocolResult;
}
export const tokenHasValue = (token: WalletToken) => token.valueUsd === null ? token.balance !== 0 : Math.abs(token.valueUsd) >= DUST;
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
const uniswapHasValue = (p: UniswapPosition) => valuable(p.netValueUsd) && p.netValueUsd !== 0;
function compactUniswap(result: UniswapResult): UniswapResult | null {
  const positions = result.positions.filter(uniswapHasValue);
  if (!positions.length && result.status === 'ok') return null;
  const { coverage: _c, ...rest } = result;
  return { ...rest, positions } as UniswapResult;
}
export function compactPortfolio(portfolio: Portfolio): Portfolio {
  const { walletHistory: _h, ...rest } = portfolio;
  const protocols = portfolio.protocols.map(compactProtocol).filter((p): p is ProtocolResult => !!p);
  const wallets = portfolio.wallets?.map(compactWallet).filter((w): w is WalletBalances => !!w);
  const uniswap = portfolio.uniswap?.map(compactUniswap).filter((u): u is UniswapResult => !!u);
  // Keep a network's block only where something was kept on it, or where the network read failed.
  const used = new Set<string>([...protocols.map(p => p.chain ?? ''), ...(wallets ?? []).map(w => w.chain), ...(uniswap ?? []).map(u => u.chain)]);
  return {
    ...rest,
    protocols,
    ...(wallets ? { wallets } : {}),
    ...(uniswap ? { uniswap } : {}),
    ...(portfolio.networks ? { networks: portfolio.networks.filter(n => n.status !== 'ok' || used.has(n.chain)) } : {}),
  };
}
export function compactRewards(rewards: MerklRewards | null): MerklRewards | null {
  if (!rewards) return null;
  const { opportunities: _o, ...rest } = rewards;
  return {
    ...rest,
    networks: rewards.networks.flatMap(network => {
      const list = network.rewards.filter(r => r.unclaimed !== 0 || r.pending !== 0).map(({ usdPriceSource: _s, unclaimedRaw: _u, pendingRaw: _p, ...r }) => r as typeof network.rewards[number]);
      if (!list.length && network.status === 'ok') return [];
      return [{ ...network, rewards: list }];
    }),
  };
}
