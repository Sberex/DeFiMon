import settings from '../config/config.json' with { type: 'json' };
import { parseAbi, type Address } from 'viem';
import type { MerklProgramme, RewardSide } from '../src/merkl-programmes.js';
import type { NetworkId, Portfolio } from '../src/types.js';
import { pickProgrammes, type WalletMerkl } from '../src/merkl-wallet.js';
import { networkNames, networkOrder } from '../src/networks.js';
import { networks } from './networks.js';
import type { ChainClient } from './rpc.js';

/**
 * Every live Merkl programme of the networks DeFiMon reads, in one form (docs/rewards/merkl-rewards-specification.md).
 * The whole list is loaded at once, kept for some minutes and shared by the wallet overview, searches, pools and plugins.
 */
type Obj = Record<string, any>;
const address = (v: unknown): string => { if (typeof v !== 'string' || !/^0x[\da-f]{40}$/i.test(v) || /^0x0{40}$/i.test(v)) throw Error('address'); return v.toLowerCase(); };
const long = (v: unknown): string => { if (typeof v !== 'string' || !/^0x([\da-f]{64}|[\da-f]{40})$/i.test(v)) throw Error('id'); return v.toLowerCase(); };
const whole = (v: unknown): string => { if (!/^\d{1,20}$/.test(String(v))) throw Error('number'); return String(v); };
const list = (v: unknown): any[] => { if (v === undefined || v === null) return []; if (!Array.isArray(v) || v.length > 5000) throw Error('list'); return v; };
const part = (v: unknown): number => { const n = Number(v) / 10_000; if (!(n >= 0 && n <= 1)) throw Error('weight'); return n; };
const token = (chain: number, v: unknown, side: RewardSide) => `token:${chain}:${address(v)}|${side}`;
type Rule = (p: Obj, chain: number) => { places: string[]; netOf?: string[]; pool?: MerklProgramme['pool'] };
const hold: Rule = (p, c) => ({ places: [token(c, p.targetToken, 'supply')] });
const morpho = (role: string, side: RewardSide): Rule => (p, c) => ({ places: [`morpho:${c}:${long(p.market)}:${role}|${side}`] });
const hubAssets = (p: Obj, c: number, field: string, side: RewardSide) => list(p.hubs).flatMap(h => list(h[field]).map(id => `aave4-hub:${c}:${address(h.hubAddress)}:${whole(id)}|${side}`));
const hub = (side: RewardSide): Rule => (p, c) => ({ places: [`aave4-hub:${c}:${address(p.hubAddress)}:${whole(p.assetId)}|${side}`] });
const spoke = (side: RewardSide): Rule => (p, c) => ({ places: [`aave4-spoke:${c}:${address(p.spokeAddress)}:${address(p.hubAddress)}:${whole(p.hubAssetId)}|${side}`] });
const spokeAssets = (p: Obj, c: number, field: string, side: RewardSide) => list(p.spokes).flatMap(s => list(s[field]).map(t => `aave4-spoke:${c}:${address(s.spokeAddress)}:${address(t.hubAddress)}:${whole(t.hubAssetId)}|${side}`));
const weights = (p: Obj) => ({ fees: part(p.weightFees), token0: part(p.weightToken0), token1: part(p.weightToken1), outOfRange: p.isOutOfRangeIncentivized === true });
const pool: Rule = (p, c) => ({ places: [`pool:${c}:${long(p.poolId ?? p.poolAddress)}|supply`], pool: weights(p) });
const fluid = (side: RewardSide): Rule => (p, c) => ({ places: [`fluid:${c}:${address(p.vault)}|${side}`] });
/** One line for each kind of campaign: the place it pays for. A new kind needs a new line here and nothing else. */
const rules: Record<string, Rule> = {
  ERC20LOGPROCESSOR: hold, ERC20REBASELOGPROCESSOR: hold, MORPHOVAULT: hold, AAVE_SUPPLY: hold,
  CONVEX: (p, c) => ({ places: [`convex:${c}:${whole(p.poolId)}|supply`] }),
  AAVE_NET_LENDING: (p, c) => ({ places: [token(c, p.lendingToken, 'supply')], netOf: list(p.borrowTokens).map(t => token(c, t, 'borrow')) }),
  AAVE_NET_BORROWING: (p, c) => ({ places: [token(c, p.borrowingToken, 'borrow')], netOf: list(p.supplyTokens).map(t => token(c, t, 'supply')) }),
  DOLOMITE_NET_LENDING: (p, c) => ({ places: [`dolomite:${c}:${address(p.lendingToken)}|supply`], netOf: list(p.borrowTokens).map(t => `dolomite:${c}:${address(t)}|borrow`) }),
  AAVE_V4_HUB_SUPPLY: hub('supply'), AAVE_V4_HUB_BORROW: hub('borrow'), AAVE_V4_SPOKE_SUPPLY: spoke('supply'), AAVE_V4_SPOKE_BORROW: spoke('borrow'),
  AAVE_V4_HUB_NET_LENDING: (p, c) => ({ places: hubAssets(p, c, 'lendingAssetIds', 'supply'), netOf: hubAssets(p, c, 'borrowAssetIds', 'borrow') }),
  AAVE_V4_HUB_NET_BORROWING: (p, c) => ({ places: hubAssets(p, c, 'borrowAssetIds', 'borrow'), netOf: hubAssets(p, c, 'supplyAssetIds', 'supply') }),
  AAVE_V4_SPOKE_NET_BORROWING: (p, c) => ({ places: spokeAssets(p, c, 'borrowTokens', 'borrow'), netOf: spokeAssets(p, c, 'supplyTokens', 'supply') }),
  MORPHOSUPPLY: morpho('loan', 'supply'), MORPHOCOLLATERAL: morpho('collateral', 'supply'), MORPHOBORROW: morpho('debt', 'borrow'),
  MORPHOSUPPLY_SINGLETOKEN: (p, c) => ({ places: [`morpho:${c}:any:${address(p.targetToken)}:loan|supply`] }),
  EULER: (p, c) => { if (![0, 1].includes(p.subCampaignType)) throw Error('Euler kind'); return { places: [`euler:${c}:${address(p.evkAddress)}|${p.subCampaignType ? 'borrow' : 'supply'}`] }; },
  FLUIDVAULT_BORROW: fluid('borrow'), FLUIDVAULT_COLLATERAL: fluid('supply'),
  COMPOUND_V3_BORROW_FROM_COLLATERAL: (p, c) => ({ places: [`compound:${c}:${address(p.targetToken)}:${address(p.collateralToken)}|borrow`] }),
  ERC20_MULTI_TOKEN_CROSS_CHAIN: p => ({ places: list(p.tokens).map(t => token(Number(whole(t.chainId ?? t.computeChainId)), t.tokenAddress ?? t.address ?? t.targetToken, 'supply')) }),
  UNISWAP_V3: pool, UNISWAP_V4: pool, PANCAKESWAP: pool, SUSHI_SWAP: pool, QUICKSWAP_ALGEBRA_12: pool, HYPERSWAP: pool, EKUBO_V3: pool,
  UNISWAP_V4_SUBSCRIPTION: (p, c) => ({ places: [`subscribed:${c}:${address(p.subscriptionContract)}:${long(p.poolId)}|supply`], pool: weights(p) }),
};
/** Where one campaign pays, for campaigns that have ended too. Empty for a kind that has no line above. */
export function campaignPlaces(campaign: unknown): string[] {
  const c = campaign as Obj;
  try { return rules[c.type]?.(c.params ?? {}, Number(c.computeChainId)).places ?? []; } catch { return []; }
}
/** Payments that don't depend on one place: for sending coins, for lists kept elsewhere, or for contracts that pass rewards on. */
const elsewhere = new Set(['ENCOMPASSING', 'TRANSFER', 'UNCLAIMED_DISTRIBUTOR', 'MORPHO_IDLE_LIQUIDITY', 'BALANCER_SINGLETON_FORWARDING', 'ERC20_MAPPING', 'FRONTIER_VAULT_FORWARDING']);
/** Conditions that leave the reward open to an ordinary wallet: sanctions, excluded addresses and an extra for invited friends. */
const harmless = new Set([4, 27, 28, 33]), invites = new Set([9, 30, 32]);
const onlySome: Record<number, string> = { 10: 'Only for wallets with a World ID', 16: 'Only for wallets with a Coinbase check', 18: 'Only for wallets that joined another programme', 20: 'Only for wallets with a Self check', 22: 'Only for a list of wallets', 26: 'Only for a list of wallets' };
/** Rates that stay the same when more money joins, as long as the budget lasts. */
const steady = (m: Obj) => ['FIX_APR', 'ERC4626_APR'].includes(m.distributionMethod) && m.distributionSettings?.mode !== 'MAX_APR' || m.distributionSettings?.mode === 'FIX_APR' || m.distributionSettings?.targetDistributionMethod === 'FIX_APR';

export interface MerklReading {
  programmes: MerklProgramme[];
  /** Kinds that no line above covers, with the dollars they pay a day. For the daily check. */
  unplaced: { id: string; type: string; name: string; url: string; chainId: number; dailyUsd: number }[];
  /** Aave v3 receipts and debt tokens that the programmes name. */
  aaveTokens: string[];
  /** Dollars a day of every programme that pays a coin with a price, with money shown at two levels counted once. */
  dailyUsd: number;
}
export function readProgrammes(opportunities: unknown[], now: number): MerklReading {
  const out: MerklProgramme[] = [], unplaced: MerklReading['unplaced'] = [];
  let dailyUsd = 0;
  const aaveTokens = new Set<string>();
  const parents = new Map<string, string>(), pageOf = new Map<string, string>();
  for (const o of opportunities as Obj[]) for (const c of list(o?.campaigns)) if (c?.id) { pageOf.set(String(c.id), String(o.id)); if (c.parentCampaignId) parents.set(String(c.id), String(c.parentCampaignId)); }
  const above = (id: string) => { const seen: string[] = []; for (let up = parents.get(id); up && !seen.includes(up); up = parents.get(up)) seen.push(up); return seen; };
  for (const o of opportunities as Obj[]) for (const c of list(o?.campaigns)) {
    if (!(Number(c?.startTimestamp) <= now && Number(c?.endTimestamp) > now)) continue;
    const chainId = Number(c.computeChainId), p: Obj = c.params ?? {}, method: Obj = p.distributionMethodParameters ?? {}, reward: Obj = c.rewardToken ?? {};
    // Points, coins that are not launched and test coins have no value in money, even when Merkl shows a rate for them.
    if (reward.type !== 'TOKEN' || reward.isTest === true || !(Number(reward.price) > 0) || typeof c.id !== 'string' || typeof o.id !== 'string') continue;
    const daily = Number(c.dailyRewards), shared = Number(o.tvl), url = `https://app.merkl.xyz/opportunities/${encodeURIComponent(o.id)}`, name = String(o.name ?? c.type).slice(0, 200);
    if (!(daily > 0)) continue;
    const parentsOf = above(c.id);
    if (!parentsOf.length) dailyUsd += daily;
    const x: MerklProgramme = { id: c.id, opportunity: o.id, name, url, chainId, access: 'open', places: [], netOf: [], apr: shared > 0 ? daily * 365 / shared : null, dailyUsd: daily, sharedUsd: shared > 0 ? shared : 0, steady: steady(method), startsAt: new Date(Number(c.startTimestamp) * 1000).toISOString(), endsAt: new Date(Number(c.endTimestamp) * 1000).toISOString(), above: parentsOf, aboveOpportunities: parentsOf.flatMap(id => pageOf.get(id) ?? []), noDebtIn: [], excludedWallets: [] };
    const limit = (access: 'some' | 'unknown', why: string) => { if (x.access !== 'unknown') { x.access = access; x.why = why; } };
    if (elsewhere.has(c.type)) continue;
    try {
      const rule = rules[c.type]; if (!rule) throw Error('kind');
      const read = rule(p, chainId); if (!read.places.length) throw Error('places');
      Object.assign(x, { places: read.places, netOf: read.netOf ?? [], ...(read.pool ? { pool: read.pool } : {}) });
    } catch {
      if (!parentsOf.length) unplaced.push({ id: c.id, type: String(c.type), name, url, chainId, dailyUsd: daily });
      // The addresses it names still lead to it, but the plain coin of the market would lead to every holder of that coin.
      const coins = new Set(list(o.tokens).map(t => String(t?.address).toLowerCase()));
      const named = Object.entries(p).filter(([k, v]) => !/reward|creator|list|underlying/i.test(k) && typeof v === 'string' && /^0x[\da-f]{40}$/i.test(v)).map(([, v]) => String(v).toLowerCase()).filter(v => !coins.has(v));
      x.places = named.flatMap(v => [`token:${chainId}:${v}|supply`]);
      if (!x.places.length) continue;
      limit('unknown', 'DeFiMon does not know this kind of programme yet');
    }
    try {
      if (c.isPrivate === true) limit('some', 'A private programme');
      if (list(p.whitelist).length) limit('some', 'Only for a list of wallets');
      x.excludedWallets = list(p.blacklist).map(v => String(v).toLowerCase());
      const score = p.computeScoreParameters?.computeMethod ?? 'genericTimeWeighted';
      if (score !== 'genericTimeWeighted') limit('some', score === 'newDepositsOnly' ? 'Only for new deposits' : 'The reward depends on the wallet');
      if (Number(p.maxLTV) > 0) limit('some', `Only while the loan is at most ${Math.round(Number(p.maxLTV) * 100)}% of the collateral`);
      let nobody = false;
      for (const hook of list(p.hooks)) {
        const kind = Number(hook?.hookType);
        if (kind === 17) {
          const most = Number(hook.healthFactorThreshold); if (!(most > 0)) throw Error('health factor');
          x.health = [...(x.health ?? []), { at: address(hook.targetBytesLike), most }];
        } else if (kind === 14) x.noDebtIn.push(...list(hook.borrowBytesLike).map(t => token(chainId, t, 'borrow')));
        else if (kind === 29) nobody = true;
        else if (invites.has(kind)) { if (hook.defaultBoost === 'zero') limit('some', 'Only for invited wallets'); }
        else if (!harmless.has(kind)) onlySome[kind] ? limit('some', onlySome[kind]) : limit('unknown', 'It has a condition that DeFiMon does not know yet');
      }
      // The whole reward goes to one address, so the owner of a position gets nothing.
      if (nobody) continue;
    } catch { limit('unknown', 'Its conditions could not be read'); }
    if (/^AAVE_(?!V4)/.test(c.type)) for (const place of [...x.places, ...x.netOf, ...x.noDebtIn]) aaveTokens.add(place.split(/[:|]/)[2]);
    out.push(x);
  }
  return { programmes: out, unplaced, aaveTokens: [...aaveTokens], dailyUsd };
}

const receiptAbi = parseAbi(['function POOL() view returns (address)', 'function UNDERLYING_ASSET_ADDRESS() view returns (address)']);
const S = settings.merkl;
export interface MerklLookup {
  /** `old`: Merkl did not answer now and an earlier list is used. `missing`: rewards of this network are not known. */
  status: 'ok' | 'old' | 'missing'; readAt: string | null;
  at: (place: string) => MerklProgramme[];
}
export interface MerklListOptions { fetcher?: typeof fetch; now?: () => number }
export function createMerklList(options: MerklListOptions = {}) {
  const fetcher = options.fetcher ?? fetch, now = options.now ?? Date.now;
  type Kept = { readAt: number; reading: MerklReading; index?: Map<string, MerklProgramme[]> };
  const kept = new Map<NetworkId, Kept>(), running = new Map<NetworkId, Promise<void>>(), tried = new Map<NetworkId, number>();
  /** Aave's receipts and debt tokens never change their pool or coin, so each is asked once. */
  const receipts = new Map<string, { pool: string; coin: string }>();
  async function read(network: NetworkId): Promise<MerklReading> {
    const all: unknown[] = [];
    for (let page = 0; page < 20; page++) {
      const response = await fetcher(`https://api.merkl.xyz/v4/opportunities?chainId=${networks[network].id}&status=LIVE&items=100&page=${page}&campaigns=true`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(S.timeoutSeconds * 1000), redirect: 'error', cache: 'no-store' });
      if (!response.ok) throw Error('Merkl did not answer');
      const text = await response.text(); if (text.length > 20_000_000) throw Error('Merkl answer too large');
      const rows = JSON.parse(text); if (!Array.isArray(rows)) throw Error('Merkl answer');
      all.push(...rows.filter(o => o && typeof o === 'object' && o.chainId === networks[network].id && o.status === 'LIVE'));
      if (rows.length < 100) return readProgrammes(all, now() / 1000);
    }
    throw Error('Merkl list too long');
  }
  function refresh(network: NetworkId): Promise<void> {
    const existing = running.get(network); if (existing) return existing;
    const last = kept.get(network);
    if (last && now() - last.readAt < S.listMinutes * 60_000) return Promise.resolve();
    // A list that failed a moment ago is not asked for again by every reader.
    if (now() - (tried.get(network) ?? -Infinity) < 60_000) return Promise.resolve();
    const job = read(network).then(reading => { kept.set(network, { readAt: now(), reading }); tried.delete(network); }, () => { tried.set(network, now()); }).finally(() => running.delete(network));
    running.set(network, job); return job;
  }
  /** Aave markets are found by pool and coin, which every reader knows. Merkl names the receipt or debt token instead. */
  async function named(network: NetworkId, client: ChainClient, tokens: string[]): Promise<boolean> {
    const chain = networks[network].id, ask = tokens.filter(a => !receipts.has(`${chain}:${a}`));
    if (!ask.length) return true;
    try {
      const rows = await client.multicall({ allowFailure: true, contracts: ask.flatMap(a => (['POOL', 'UNDERLYING_ASSET_ADDRESS'] as const).map(functionName => ({ address: a as Address, abi: receiptAbi, functionName }))) });
      ask.forEach((a, i) => { const [pool, coin] = [rows[i * 2], rows[i * 2 + 1]]; if (pool?.status === 'success' && coin?.status === 'success') receipts.set(`${chain}:${a}`, { pool: pool.result.toLowerCase(), coin: coin.result.toLowerCase() }); });
      return true;
    } catch { return false; }
  }
  const alias = (place: string): string[] => {
    const [kind, chain, rest] = place.split(':'); if (kind !== 'token') return [place];
    const [a, side] = rest.split('|'), known = receipts.get(`${chain}:${a}`);
    return known ? [place, `aave3:${chain}:${known.pool}:${known.coin}|${side}`] : [place];
  };
  return {
    /** The programmes of one network, by place. Never throws: when Merkl can't be read the status says so. */
    async lookup(network: NetworkId, client: ChainClient): Promise<MerklLookup> {
      await refresh(network);
      const entry = kept.get(network);
      if (!entry || now() - entry.readAt > S.oldListHours * 3_600_000) return { status: 'missing', readAt: null, at: () => [] };
      let index = entry.index;
      if (!index) {
        const complete = await named(network, client, entry.reading.aaveTokens), aave = new Set(entry.reading.aaveTokens);
        index = new Map<string, MerklProgramme[]>();
        for (const p of entry.reading.programmes) {
          const x = { ...p, places: p.places.flatMap(alias), netOf: p.netOf.flatMap(alias), noDebtIn: p.noDebtIn.flatMap(alias) };
          // A condition about a token that could not be read can't be checked.
          if ([...p.netOf, ...p.noDebtIn].some(k => { const t = k.split(/[:|]/)[2]; return aave.has(t) && !receipts.has(`${networks[network].id}:${t}`); })) { x.access = 'unknown'; x.why = 'Its conditions could not be read'; }
          for (const place of x.places) index.set(place, [...(index.get(place) ?? []), x]);
        }
        if (complete) entry.index = index;
      }
      const found = index, live = (p: MerklProgramme) => Date.parse(p.endsAt) > now();
      return { status: now() - entry.readAt < S.listMinutes * 60_000 ? 'ok' : 'old', readAt: new Date(entry.readAt).toISOString(), at: place => (found.get(place) ?? []).filter(live) };
    },
    /**
     * The list as it is in memory, for shares of exchanges, which are read beside the networks. Conditions about loans are
     * matched only after `lookup` has read the Aave markets, so without that such a programme is left out.
     */
    remembered(network: NetworkId): MerklLookup['at'] {
      const entry = kept.get(network); if (!entry || now() - entry.readAt > S.oldListHours * 3_600_000) return () => [];
      const live = (p: MerklProgramme) => Date.parse(p.endsAt) > now();
      return place => (entry.index?.get(place) ?? entry.reading.programmes.filter(p => p.places.includes(place) && !p.netOf.length && !p.noDebtIn.length)).filter(live);
    },
    /** Everything that was read, for the daily check. */
    async all(): Promise<Partial<Record<NetworkId, MerklReading>>> {
      await Promise.all(networkOrder.map(refresh));
      return Object.fromEntries([...kept].map(([network, k]) => [network, k.reading]));
    },
  };
}
export type MerklList = ReturnType<typeof createMerklList>;
export const merklList = createMerklList();
/** One network's wallet check with the programmes at its places. The rates are added where they are shown (src/merkl-rates.ts). */
export const withMerkl = (portfolio: Portfolio, network: NetworkId, list: MerklLookup, paid: WalletMerkl['paid'] = []): Portfolio => ({ ...portfolio, merkl: { networks: [{ chain: networkNames[network], status: list.status, readAt: list.readAt }], programmes: pickProgrammes(portfolio, list.at), ...(paid.length ? { paid } : {}) } });
/** Adds the programmes at the wallet's shares of exchanges to a check of all networks. */
export function withShareProgrammes(portfolio: Portfolio, remembered: MerklList['remembered'] = merklList.remembered): Portfolio {
  if (!portfolio.merkl) return portfolio;
  const { address, chain, blockNumber, updatedAt, exchanges, hyperliquid } = portfolio, known = new Map(portfolio.merkl.programmes.map(p => [p.id, p]));
  const lists = new Map(networkOrder.map(n => [String(networks[n].id), remembered(n)]));
  for (const p of pickProgrammes({ address, chain, blockNumber, updatedAt, protocols: [], exchanges, hyperliquid }, place => lists.get(place.split(':')[1]!)?.(place) ?? [])) {
    const before = known.get(p.id); known.set(p.id, before ? { ...before, places: [...new Set([...before.places, ...p.places])] } : p);
  }
  return { ...portfolio, merkl: { ...portfolio.merkl, programmes: [...known.values()] } };
}
