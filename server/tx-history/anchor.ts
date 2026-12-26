import { failedDeposit } from '../../src/covered-part.js';
import type { Asset, MerklRewards, NetworkId, Portfolio } from '../../src/types.js';
import { networks } from '../networks.js';
import { AAVE_HORIZON } from '../deployments/aave-horizon.js';
import { aavePoolOf } from '../deployments/aave-pools.js';
import { listaDeployments } from '../deployments/lista.js';
import type { ChainReads } from './chain-reads.js';
import { contractLabel } from './labels.js';
import { MERKL_LOCATION, holdingKey, type Location } from './types.js';
/** Current rates read from the snapshot, used where no rate was seen in a transaction. */
export interface AnchorRate { supply: number | null; borrow: number | null }
export interface Anchor { holdings: Map<string, number>; rates: Map<string, AnchorRate>; locations: Map<string, Location>; notRebuilt: { network: NetworkId; id: string; label: string; netUsd: number | null; /** Tokens in the wallet that are this position. */ receipts?: string[] }[]; nativeTracked: Set<NetworkId>;
  /** Merkl campaign APR (percent) on each position's supplied side at the anchor, value-weighted (from the snapshot's saved campaigns). */
  rewardsApr: Map<string, number> }
const lc = (s: string) => s.toLowerCase();
/** What the contracts say is held, also the part of a vault that its borrowers can't pay back. */
const held = (a: Asset) => (a.supplied ?? 0) + (a.uncovered ?? 0);
const networkOfChain = (chain: string | undefined): NetworkId | null => (Object.entries(networks).find(([, n]) => n.name === chain)?.[0] as NetworkId | undefined) ?? null;
/**
 * Turns a Wallet overview result (a saved snapshot) into the engine's holdings: one entry per position and token, in
 * token units (supply positive, debt negative). Vault and fToken deposits become the share tokens the wallet holds,
 * because their share transfers are what transactions show. Positions the engine cannot replay are listed in
 * `notRebuilt` and kept out of the rebuild (the report says so). Merkl rewards earned but not claimed yet (claimable
 * plus pending, from the check's saved Merkl result) are part of Net value, held in USD at location `merkl`.
 */
export async function anchorFromPortfolio(portfolio: Portfolio, networksWanted: NetworkId[], readsFor: (n: NetworkId) => ChainReads, rewards?: MerklRewards | null): Promise<Anchor> {
  const rewardsApr = new Map<string, number>(), holdings = new Map<string, number>(), rates = new Map<string, AnchorRate>(), locations = new Map<string, Location>(), notRebuilt: Anchor['notRebuilt'] = [], nativeTracked = new Set<NetworkId>();
  const add = (key: string, v: number) => { if (v) holdings.set(key, (holdings.get(key) ?? 0) + v); };
  const walletTokens = new Set((portfolio.wallets ?? []).flatMap(w => { const n = networkOfChain(w.chain); return n ? w.tokens.filter(t => t.balance && t.address !== 'native').map(t => `${n}|${lc(t.address)}`) : []; }));
  for (const protocol of portfolio.protocols) {
    const network = networkOfChain(protocol.chain) ?? (portfolio.chain && networkOfChain(portfolio.chain)) ?? 'ethereum';
    if (!networksWanted.includes(network)) continue;
    const reads = readsFor(network);
    for (const p of protocol.positions) {
      // A deposit that its borrowers can't pay back grows on paper only. Its claim is no income, so it is left out by name.
      if (failedDeposit(p) && !p.covered!.vault && !p.debtUsd) { notRebuilt.push({ network, id: p.id, label: p.label, netUsd: p.suppliedUsd }); continue; }
      const active = p.assets.some(a => held(a) > 0 || (a.borrowed ?? 0) > 0);
      if (!active) continue;
      let location: string | null = null, shares: string | null = null;
      const market = p.marketAddress ? lc(p.marketAddress) : null, at = aavePoolOf(network, p.id);
      // A HyperLoop position belongs to a contract of its own, whose moves are not among the wallet's.
      const copy = at && !at.account ? at.copy : undefined;
      if (protocol.id === 'aave-v3' || protocol.id === 'aave') {
        const pool = p.id.startsWith('aave-horizon') ? lc(AAVE_HORIZON.pool) : market && market !== lc(networks[network].aaveProvider) ? market : await reads.providerPool(networks[network].aaveProvider);
        if (pool) { location = `aave3:${pool}`; locations.set(location, { id: location, label: contractLabel(network, pool, 'Aave v3 pool'), protocol: 'Aave v3', kind: 'lending' }); }
      } else if (copy && market) {
        location = `aave3:${market}`; locations.set(location, { id: location, label: contractLabel(network, market, copy.name), protocol: copy.market, kind: 'lending' });
      } else if (protocol.id === 'aave-v4' && p.id.startsWith('aave-v4-0x')) {
        const spoke = lc(p.id.slice('aave-v4-'.length)); location = `aave4:${spoke}`; locations.set(location, { id: location, label: contractLabel(network, spoke, 'Aave v4 Spoke'), protocol: 'Aave v4', kind: 'lending' });
      } else if (protocol.id === 'compound' && /^0x[0-9a-fA-F]{40}$/.test(p.id)) {
        location = `comet:${lc(p.id)}`; locations.set(location, { id: location, label: contractLabel(network, p.id, 'Compound v3'), protocol: 'Compound v3', kind: 'lending' });
      } else if (/^(morpho|lido-lend|lista)-market-0x[0-9a-f]{64}$/i.test(p.id)) {
        const core = protocol.id === 'lista' ? lc(listaDeployments[network]?.core ?? '') : market ?? lc(networks[network].morphoBlue ?? ''), id = lc(p.id.slice(p.id.lastIndexOf('-') + 1));
        location = `morpho:${core}:${id}`; locations.set(location, { id: location, label: `${protocol.id === 'lido-lend' ? 'Lido Lend' : protocol.id === 'lista' ? 'Lista' : 'Morpho'} ${p.assets.filter(a => a.collateral).map(a => a.symbol).join('/') || p.label}`, protocol: protocol.name, kind: 'lending' });
      } else if (/^curve-loan-0x[0-9a-f]{40}$/i.test(p.id)) {
        location = `curve-loan:${lc(p.id.slice('curve-loan-'.length))}`; locations.set(location, { id: location, label: `Curve ${p.assets.map(a => a.symbol).join('/')}`, protocol: 'Curve LlamaLend and crvUSD', kind: 'lending' });
      } else if (protocol.id === 'euler' && /^euler-0x[0-9a-f]{40}-/i.test(p.id)) {
        // Euler v2: one position per EVC account (the wallet or a sub-account), in underlying tokens, as the rebuild books it.
        const account = lc(p.id.slice('euler-'.length, 'euler-'.length + 42)), sub = parseInt(account.slice(40), 16) ^ parseInt(lc(portfolio.address).slice(40), 16);
        location = `euler:${account}`; locations.set(location, { id: location, label: sub ? `Euler sub-account ${sub}` : 'Euler account', protocol: 'Euler', kind: 'lending' });
      } else if (/^fluid-nft-\d+$/.test(p.id)) {
        const smart = p.liquidationModel === 'oracle-ratio';
        location = p.id; locations.set(location, { id: location, label: p.label, protocol: 'Fluid', kind: smart ? 'smart-vault' : 'lending' });
      } else if (/^(morpho-vault|lido-lend-vault|spark-vault|lista-vault|fluid-lending)-0x[0-9a-f]{40}$/i.test(p.id)) shares = lc(p.id.slice(p.id.lastIndexOf('-') + 1));
      else if (/^curve-vault-/.test(p.id) && market) shares = market;
      if (shares) {
        // Deposit held as vault shares in the wallet: convert the snapshot's asset amount back to shares.
        const asset = p.assets[0]!, info = await reads.token(lc(asset.address)), vault = await reads.token(shares);
        const raw = await reads.convertToShares(shares, BigInt(Math.round(held(asset) * 10 ** info.decimals)), 'latest');
        if (raw === null) { notRebuilt.push({ network, id: p.id, label: p.label, netUsd: p.suppliedUsd }); continue; }
        add(holdingKey(network, 'wallet', shares), Number(raw) / 10 ** vault.decimals); continue;
      }
      // A position that is a token the wallet holds (Sky stUSDS, for example) is already counted with the wallet's tokens.
      const heldAs = [market, p.id.match(/0x[0-9a-fA-F]{40}$/)?.[0]].filter((x): x is string => !!x).map(lc);
      if (!location && !shares && heldAs.some(t => walletTokens.has(`${network}|${t}`))) continue;
      if (!location) { notRebuilt.push({ network, id: p.id, label: p.label, netUsd: p.suppliedUsd === null || p.debtUsd === null ? null : p.suppliedUsd - p.debtUsd, ...(p.receiptTokens?.length && !p.debtUsd ? { receipts: p.receiptTokens.map(lc) } : {}) }); continue; }
      let rewardUsd = 0, suppliedUsd = 0;
      for (const a of p.assets) {
        const v = (a.supplied ?? 0) * (a.priceUsd ?? 0); suppliedUsd += v; rewardUsd += v * (a.merklSupplyRate?.apr ?? 0);
      }
      if (rewardUsd > 0 && suppliedUsd > 0) rewardsApr.set(`${network}|${location}`, rewardUsd / suppliedUsd * 100);
      for (const a of p.assets) {
        const token = lc(a.address === 'native' ? networks[network].wrappedNative : a.address), key = holdingKey(network, location, token);
        add(key, held(a) - (a.borrowed ?? 0));
        rates.set(key, { supply: a.supplyRate?.apr ?? null, borrow: a.borrowRate?.apr ?? null });
      }
    }
  }
  // Uniswap v3 and v4 liquidity NFTs: tokens in the position plus fees not yet collected (read on chain at month starts too).
  for (const u of portfolio.uniswap ?? []) {
    const network = u.network as NetworkId;
    if ((u.version !== 3 && u.version !== 4) || !networksWanted.includes(network)) continue;
    for (const p of u.positions) {
      if (!p.tokenId) continue;
      const location = `univ${u.version}:${p.tokenId}`;
      locations.set(location, { id: location, label: `Uniswap v${u.version} ${p.tokens.map(t => t.symbol).join('/')} #${p.tokenId}`, protocol: `Uniswap v${u.version}`, kind: 'lp' });
      for (const t of p.tokens) {
        const token = /^0x0{40}$/i.test(t.address) || t.address === 'native' ? lc(networks[network].wrappedNative) : lc(t.address);
        add(holdingKey(network, location, token), (t.balance ?? 0) + (t.fees ?? 0));
      }
    }
  }
  // History does not replay the pools of other exchanges yet, except Yieldbasis: the engine takes its positions off this list once it has read them. An LP token the wallet holds stays a token there.
  for (const r of portfolio.liquidity ?? []) if (networksWanted.includes(r.network)) for (const p of r.positions) notRebuilt.push({ network: r.network, id: p.id, label: `${r.name} ${p.name ?? p.tokens.map(t => t.symbol).join('/')}`, netUsd: p.netValueUsd });
  for (const w of portfolio.wallets ?? []) {
    const network = networkOfChain(w.chain); if (!network || !networksWanted.includes(network)) continue;
    for (const t of w.tokens) {
      if (!t.balance) continue;
      if (t.address === 'native') nativeTracked.add(network);
      add(holdingKey(network, 'wallet', t.address === 'native' ? 'native' : lc(t.address)), t.balance);
    }
  }
  for (const r of rewards && rewards.address?.toLowerCase() === portfolio.address?.toLowerCase() ? rewards.networks ?? [] : []) {
    const network = networkOfChain(r.chain); if (!network || !networksWanted.includes(network) || r.status === 'error') continue;
    const usd = r.rewards.reduce((s, t) => s + (t.unclaimedUsd ?? 0) + (t.pendingUsd ?? 0), 0);
    if (usd < 0.01) continue;
    add(holdingKey(network, MERKL_LOCATION, 'usd'), usd);
    locations.set(MERKL_LOCATION, { id: MERKL_LOCATION, label: 'Merkl rewards not claimed yet', protocol: 'Merkl', kind: 'rewards' });
  }
  return { holdings, rates, locations, notRebuilt, nativeTracked, rewardsApr };
}
