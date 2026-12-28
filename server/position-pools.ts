import parameters from '../config/config.json' with { type: 'json' };
import { parseAbi, type Address, type Hex } from 'viem';
import type { Asset, NetworkId, Position, ProtocolResult } from '../src/types.js';
import { loanRates as settings } from '../src/app-config.js';
import type { LoanRateModel } from '../src/loan-rate.js';
import { curvanceTokenAbi } from './abis/curvance.js';
import { vaultResolverAbi } from './abis/fluid.js';
import { aavePoolOf } from './deployments/aave-pools.js';
import { LIDO_LEND } from './deployments/lido-lend.js';
import { listaDeployments } from './deployments/lista.js';
import { lostShare, readCTokens } from './ctokens.js';
import { COOLER } from './deployments/cooler.js';
import { ctokenLender, ctokenProtocols } from './deployments/ctoken-lenders.js';
import { dolomiteDeployments } from './deployments/dolomite.js';
import { dolomiteMarkets, dolomiteToday } from './dolomite.js';
import { readV4HubRates } from './aave-v4-rates.js';
import { createCurveReader } from './curve-llamalend.js';
import { createEulerReader } from './euler.js';
import { aaveLoanRate, compoundLoanRate, ctokenLoanRate, curvanceLoanRate, createFluidLoanRates, curveLoanRates, dolomiteLoanRate, eulerLoanRates, lidoLoanRate, listaLoanRate, morphoLoanRate, v4LoanRate } from './loan-rate-models.js';
import { tokenMetadata } from './market-liquidity.js';
import { fluidTrading, type ReadShareMonth, type SharePool } from './fluid-trading.js';
import { monthRates, type RateCounter } from './month-rates.js';
import { accruedMorphoMarket, createMorphoRates } from './morpho-rates.js';
import { networks } from './networks.js';
import { countPoolLosses } from '../src/pool-loss.js';
import { perSecondApr, rayApr } from './rates.js';
import type { ChainClient } from './rpc.js';
/**
 * The pools behind a wallet's positions (DeFiMon Manifest, rules 35 to 39): how the rate of each loan moves with its pool,
 * what it and each deposit were on average over the last 30 days, and how many coins the pool of a deposit could pay out now. The wallet's balances are read first, by the protocols'
 * own readers; this adds these facts to their assets and changes nothing else. What can't be read is null, never a guess.
 */
type Model = LoanRateModel | null;
type PositionFacts = Pick<Position, 'poolShares'>;
interface Facts extends Pick<Asset, 'paperInterest'> { loanRate?: Model; poolFree?: number | null; poolLoss?: number | null; borrowRate30d?: number | null; supplyRate30d?: number | null }
/** `about`: what belongs to the whole position and not to one of its coins. */
type Read = (positions: Position[], add: (position: Position, asset: Asset, facts: Facts) => void, about: (position: Position, facts: PositionFacts) => void) => Promise<void>;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const abi = parseAbi([
  'function getPoolDataProvider() view returns (address)', 'function getReserveTokensAddresses(address) view returns (address,address,address)', 'function getVirtualUnderlyingBalance(address) view returns (uint128)', 'function balanceOf(address) view returns (uint256)',
  'function getUtilization() view returns (uint256)', 'function getBorrowRate(uint256 utilization) view returns (uint64)', 'function getReserveDeficit(address) view returns (uint256)', 'function getReserves() view returns (int256)', 'function totalSupply() view returns (uint256)',
  'function getReserveData(address asset) view returns (uint256 unbacked, uint256 accruedToTreasuryScaled, uint256 totalAToken, uint256 totalStableDebt, uint256 totalVariableDebt, uint256 liquidityRate, uint256 variableBorrowRate, uint256 stableBorrowRate, uint256 averageStableBorrowRate, uint256 liquidityIndex, uint256 variableBorrowIndex, uint40 lastUpdateTimestamp)',
]);
/** The wallet pays what the pool charges, or terms of its own (an old fixed rate, a broker): then the pool's curve says nothing about them. */
const chargedByPool = (asset: Asset, pool: number | null | undefined) => { const own = asset.borrowRate?.apr; return own != null && pool != null && Math.abs(own - pool) <= Math.max(settings.toleranceShare * Math.abs(pool), settings.tolerancePoints / 100); };
const lent = (a: Asset) => a.supplied > 0, owed = (a: Asset) => a.borrowed > 0;

type Average = (network: NetworkId, counter: RateCounter) => Promise<number | null>;
/** The first question about a network looks for its block of 30 days ago. A wallet check doesn't wait longer than this for it. */
const AVERAGE_MS = parameters.loanRates.averageWaitWalletSeconds * 1000;

/** Without `average` no wallet is read: the loans stand for their pools, at the rate each pool charges at this block. */
function readers(client: ChainClient, network: NetworkId, block: bigint, average: Average | null, trading: ReadShareMonth): Record<string, Read> {
  const charged = (asset: Asset, pool: number | null | undefined) => average ? chargedByPool(asset, pool) : pool != null;
  const inTime = async <T,>(work: Promise<T | null>): Promise<T | null> => {
    let timer: NodeJS.Timeout | undefined;
    try { return await Promise.race([work.catch(() => null), new Promise<null>(done => { timer = setTimeout(() => done(null), AVERAGE_MS); })]); } finally { clearTimeout(timer); }
  };
  const averageOf = (counter: RateCounter) => inTime(average!(network, counter));
  const month = async (counter: RateCounter): Promise<Facts> => average ? { borrowRate30d: await averageOf(counter) } : {};
  /** The same for a deposit. One coin can lie in several places, and then each counts by its size. Without all of their counters it is not known. */
  const lentMonth = async (places: { amount: number; counter: RateCounter | null }[]): Promise<Facts> => {
    if (!average) return {};
    const own = places.filter(p => p.amount > 0), rates = await Promise.all(own.map(p => p.counter ? averageOf(p.counter) : null)), all = own.reduce((s, p) => s + p.amount, 0);
    return { supplyRate30d: all > 0 && rates.every(r => r !== null) ? rates.reduce<number>((s, r, i) => s + r! * own[i]!.amount / all, 0) : null };
  };
  /** A share of a vault: its growth is what the deposit earned, after the vault's fees. */
  const inVault = (asset: Asset, vault: string | undefined) => lentMonth([{ amount: asset.supplied, counter: vault ? { kind: 'shares', vault: vault as Address } : null }]);
  const coins = (raw: bigint, decimals: number) => Number(raw) / 10 ** decimals, part = (lost: bigint, all: bigint) => lost > 0n && all > 0n ? Math.min(1, Number(lost) / Number(all)) : 0;
  /** Morpho and the protocols built like it: one pool for each market. Collateral stays where it is; only a deposit of the loan coin is lent out. */
  const markets = (core: Address | undefined): Read => async (positions, add) => {
    await Promise.all(positions.map(async p => {
      const vault = p.vault?.address, only = p.assets.find(lent); if (vault && only) { add(p, only, await inVault(only, vault)); return; }
      const id = /-market-(0x[0-9a-f]{64})$/i.exec(p.id)?.[1] as Hex | undefined; if (!id || !core) return;
      const kind = p.id.startsWith('lista-') ? 'lista' : p.id.startsWith('lido-lend-') ? 'lido' : 'morpho', { params, state } = await accruedMorphoMarket(client, core, id, block);
      const asset = p.assets.find(a => same(a.address, params.loanToken)); if (!asset) return;
      const { decimals } = await tokenMetadata(client, params.loanToken, block), own = asset.borrowRate?.apr ?? null, facts: Facts = {};
      if (owed(asset)) {
        const pool = kind === 'lista' || !average ? (await createMorphoRates(client, block, core, kind === 'lista' ? 'MOOLAH' : 'MORPHO').marketQuote(id)).borrowApr : own, rate = average ? own : pool;
        facts.loanRate = rate === null || !charged(asset, pool) ? null : kind === 'lista' ? await listaLoanRate(client, network, core, id, params.irm, state, decimals, rate, block)
          : kind === 'lido' ? await lidoLoanRate(client, state, rate, block) : morphoLoanRate(network, core, id, params.irm, state, decimals, rate);
        if (charged(asset, pool)) add(p, asset, await month({ kind: 'morpho', core, id }));
      }
      if (lent(asset) && !asset.collateral) { facts.poolFree = coins(state.totalSupplyAssets - state.totalBorrowAssets, decimals); add(p, asset, await lentMonth([{ amount: asset.supplied, counter: { kind: 'morpho-lent', core, id } }])); }
      add(p, asset, facts);
    }));
  };
  const aave: Read = async (positions, add) => {
    await Promise.all(positions.map(async p => {
      const at = aavePoolOf(network, p.id), pool = p.marketAddress as Address | undefined; if (!pool || !at) return;
      const provider = at.provider, older = !!at.copy?.legacyEMode;
      const data = await client.readContract({ address: provider, abi, functionName: 'getPoolDataProvider', blockNumber: block });
      await Promise.all(p.assets.map(async asset => {
        const token = asset.address as Address, facts: Facts = {};
        const [{ decimals }, reserve] = await Promise.all([tokenMetadata(client, token, block), client.readContract({ address: data, abi, functionName: 'getReserveData', args: [token], blockNumber: block })]);
        if (owed(asset)) { const usual = charged(asset, rayApr(reserve[6])); facts.loanRate = usual ? await aaveLoanRate(client, network, { data, pool, token, decimals, ownCount: !older }, reserve[3] + reserve[4], rayApr(reserve[6]), block) : null; if (usual) add(p, asset, await month({ kind: 'aave', pool, token })); }
        if (lent(asset)) facts.poolFree = coins(older
          ? await client.readContract({ address: data, abi, functionName: 'getReserveTokensAddresses', args: [token], blockNumber: block }).then(([receipt]) => client.readContract({ address: token, abi, functionName: 'balanceOf', args: [receipt], blockNumber: block }))
          : await client.readContract({ address: pool, abi, functionName: 'getVirtualUnderlyingBalance', args: [token], blockNumber: block }), decimals);
        // SparkLend runs an older version of the code, which keeps no count of its losses.
        if (lent(asset) && !older) facts.poolLoss = await client.readContract({ address: pool, abi, functionName: 'getReserveDeficit', args: [token], blockNumber: block }).then(lost => part(lost, reserve[2]), () => null);
        add(p, asset, facts);
        if (lent(asset)) add(p, asset, await lentMonth([{ amount: asset.supplied, counter: { kind: 'aave-lent', pool, token } }]));
      }).map(work => work.catch(() => {})));
    }));
  };
  const aaveV4: Read = async (positions, add) => {
    const hubs = new Map<string, ReturnType<typeof readV4HubRates>>();
    const hub = (address: string, id: string, token: string) => { const key = `${address}/${id}`.toLowerCase(); if (!hubs.has(key)) hubs.set(key, readV4HubRates(client, address as Address, BigInt(id), token as Address, block)); return hubs.get(key)!; };
    await Promise.all(positions.flatMap(p => p.assets.map(async asset => {
      const reserves = asset.v4Reserves ?? [], read = await Promise.all(reserves.map(r => hub(r.hub, r.assetId, asset.address))), facts: Facts = {};
      if (owed(asset)) {
        // The same coin borrowed from two hubs pays two rates that move apart, and the position shows only their average.
        const from = reserves.flatMap((r, i) => r.borrowed > 0 ? [{ r, h: read[i] }] : []), one = from.length === 1 ? from[0]! : null, rate = (average ? asset.borrowRate?.apr : one?.h?.baseApr) ?? null;
        const model = one?.h && rate !== null ? await v4LoanRate(client, network, one.r.hub as Address, Number(one.r.assetId), one.h.pool, one.h.baseApr, block) : null;
        facts.loanRate = model && one?.h && rate !== null ? { ...model, today: rate, factor: one.h.baseApr > 0 ? rate / one.h.baseApr : 1 } : null;
        if (one?.h && one.h.baseApr > 0 && rate !== null) add(p, asset, await month({ kind: 'aave-v4', hub: one.r.hub as Address, assetId: BigInt(one.r.assetId), factor: rate / one.h.baseApr }));
      }
      if (lent(asset)) facts.poolFree = reserves.some((r, i) => r.supplied > 0 && !read[i]) || !reserves.length ? null : reserves.reduce((s, r, i) => s + (r.supplied > 0 ? Math.min(r.supplied, coins(read[i]!.pool.free, read[i]!.pool.decimals)) : 0), 0);
      if (lent(asset)) facts.poolLoss = facts.poolFree === null ? null : reserves.reduce((s, r, i) => s + (r.supplied > 0 ? r.supplied * read[i]!.pool.loss : 0), 0) / reserves.reduce((s, r) => s + r.supplied, 0);
      add(p, asset, facts);
      if (lent(asset)) add(p, asset, await lentMonth(reserves.map(r => ({ amount: r.supplied, counter: { kind: 'aave-v4-lent', hub: r.hub as Address, assetId: BigInt(r.assetId) } }))));
    })));
  };
  /** Collateral stays in the market. Only its own coin is lent out. */
  const compound: Read = async (positions, add) => {
    await Promise.all(positions.map(async p => {
      const market = p.marketAddress as Address, asset = p.assets.find(a => !a.collateral); if (!asset) return;
      const rate = average ? asset.borrowRate?.apr ?? null : perSecondApr(await client.readContract({ address: market, abi, functionName: 'getBorrowRate', args: [await client.readContract({ address: market, abi, functionName: 'getUtilization', blockNumber: block })], blockNumber: block })), facts: Facts = {};
      if (owed(asset)) { facts.loanRate = rate === null ? null : await compoundLoanRate(client, network, market, rate, block); add(p, asset, await month({ kind: 'comet', market })); }
      if (lent(asset)) { const { decimals } = await tokenMetadata(client, asset.address as Address, block); facts.poolFree = coins(await client.readContract({ address: asset.address as Address, abi, functionName: 'balanceOf', args: [market], blockNumber: block }), decimals); add(p, asset, await lentMonth([{ amount: asset.supplied, counter: { kind: 'comet-lent', market } }])); }
      // Reserves below zero are what the market is short of.
      if (lent(asset)) facts.poolLoss = await Promise.all((['getReserves', 'totalSupply'] as const).map(functionName => client.readContract({ address: market, abi, functionName, blockNumber: block }))).then(([reserves, all]) => part(reserves! < 0n ? -reserves! : 0n, all!), () => null);
      add(p, asset, facts);
    }));
  };
  /** Lenders with Compound v2's code: every coin is lent out, also the ones that back a loan. */
  const ctokens = (protocol: string): Read => async (positions, add) => {
    const lender = ctokenLender(protocol, network); if (!lender) return;
    const { markets } = await readCTokens(client, lender, [...new Set(positions.flatMap(p => p.assets.flatMap(a => (a.ctokens ?? []).map(c => c.market as Address))))], block);
    await Promise.all(positions.flatMap(p => p.assets.map(async asset => {
      const places = (asset.ctokens ?? []).flatMap(c => { const m = markets.find(x => same(x.market, c.market)); return m ? [{ ...c, m }] : []; }), from = places.filter(c => c.borrowed > 0), facts: Facts = {}; if (!places.length) return;
      // The same coin borrowed from two markets pays two rates that move apart.
      const one = from.length === 1 ? from[0]!.m : null;
      if (owed(asset) && one) { facts.loanRate = charged(asset, one.borrowApr) ? await ctokenLoanRate(client, network, protocol, one, block) : null; add(p, asset, await month({ kind: 'ctoken', market: one.market })); }
      const lentTo = places.filter(c => c.supplied > 0), sum = lentTo.reduce((s, c) => s + c.supplied, 0);
      if (lent(asset) && sum > 0) {
        facts.poolFree = lentTo.reduce((s, c) => s + (lentTo.length > 1 ? Math.min(c.supplied, coins(c.m.cash, c.m.decimals)) : coins(c.m.cash, c.m.decimals)), 0);
        const lost = lentTo.map(c => lostShare(lender, c.m));
        if (lost.some(x => x !== undefined)) facts.poolLoss = lentTo.reduce((s, c, i) => s + c.supplied * (lost[i] ?? 0), 0) / sum;
        if (lender.losses) facts.paperInterest = true;
        add(p, asset, facts); add(p, asset, await lentMonth(lentTo.map(c => ({ amount: c.supplied, counter: { kind: 'ctoken-lent', market: c.m.market } }))));
      } else add(p, asset, facts);
    }).map(work => work.catch(() => {}))));
  };
  const euler: Read = async (positions, add) => {
    const reader = createEulerReader(client, network, block);
    const seen = await Promise.all(positions.map(async p => {
      const vaults = await Promise.all((p.receiptTokens ?? []).map(async address => { const [info, state] = await Promise.all([reader.vault(address as Address), reader.interest(address as Address)]); return { address: address as Address, info, state }; }));
      return { p, vaults, loan: vaults.find(v => p.marketAddress && same(v.address, p.marketAddress) && p.assets.some(a => owed(a) && same(a.address, v.info.asset))) };
    }).map(work => work.catch(() => null)));
    const loans = seen.flatMap(s => s?.loan && s.loan.state.cash !== null && s.loan.state.borrowRate.apr !== null ? [{ address: s.loan.address, decimals: s.loan.info.decimals, cash: s.loan.state.cash, borrowed: s.loan.state.borrowed, rateNow: s.loan.state.borrowRate.apr }] : []);
    const models = new Map((await eulerLoanRates(client, network, loans, block)).map((model, i) => [loans[i]!.address.toLowerCase(), model]));
    for (const s of seen) if (s) for (const asset of s.p.assets) {
      const holds = s.vaults.filter(v => same(v.info.asset, asset.address)), only = holds.length === 1 ? holds[0]! : null, facts: Facts = {};
      if (owed(asset)) { const from = s.loan && same(s.loan.info.asset, asset.address) ? s.loan : null; facts.loanRate = from ? models.get(from.address.toLowerCase()) ?? null : null; if (from) add(s.p, asset, await month({ kind: 'euler', vault: from.address })); }
      // Two vaults of one coin: which of them holds how much is not known here.
      if (lent(asset)) { facts.poolFree = only && only.state.cash !== null ? coins(only.state.cash, only.info.decimals) : null; add(s.p, asset, await lentMonth((asset.eulerVaults ?? []).map(v => ({ amount: v.supplied, counter: { kind: 'shares', vault: v.address as Address } })))); }
      add(s.p, asset, facts);
    }
  };
  const fluid: Read = async (positions, add, about) => {
    const rates = createFluidLoanRates(client, network, block), free = async (token: string) => { const pool = await rates.pool(token as Address); return pool && Math.max(0, pool.supplied - pool.borrowed); };
    await Promise.all(positions.map(async p => {
      const nft = /^fluid-nft-(\d+)$/.exec(p.id)?.[1], vault = nft && (average || p.assets.some(owed)) ? (await client.readContract({ address: networks[network].fluid.vault, abi: vaultResolverAbi, functionName: 'positionByNftId', args: [BigInt(nft)], blockNumber: block }))[1] : null;
      if (average && vault && (vault.isSmartCol || vault.isSmartDebt)) {
        const c = vault.constantVariables, month = async (side: SharePool['side'], pool: Address, pair: { token0: Address; token1: Address }) => {
          // The vault's own counter stands still but for what the vault adds or takes itself.
          const [share, vaultApr] = await Promise.all([inTime(trading(network, { side, pool, vault: vault.vault, coins: [pair.token0, pair.token1] })), averageOf({ kind: side === 'loan' ? 'fluid' : 'fluid-lent', vault: vault.vault })]);
          return share && { ...share, vaultApr };
        };
        const [collateral, loan] = await Promise.all([vault.isSmartCol && p.assets.some(lent) ? month('collateral', c.supply, c.supplyToken) : undefined, vault.isSmartDebt && p.assets.some(owed) ? month('loan', c.borrow, c.borrowToken) : undefined]);
        about(p, { poolShares: { ...(collateral === undefined ? {} : { collateral }), ...(loan === undefined ? {} : { loan }) } });
      }
      await Promise.all(p.assets.map(async asset => {
        const rate = average ? asset.borrowRate?.apr ?? null : vault && !vault.isSmartDebt ? Number(vault.exchangePricesAndRates.borrowRateVault) / 1e4 : null, facts: Facts = {};
        if (owed(asset)) facts.loanRate = !vault || rate === null ? null : await rates(asset.address as Address, rate, { pair: vault.isSmartDebt, magnifier: vault.configs.borrowRateMagnifier, withoutInterest: vault.isSmartDebt && Math.abs(rate - Number(vault.exchangePricesAndRates.borrowRateVault) / 1e4) < 1e-9 });
        // A vault that lends a pair counts its debt in shares of the pair, so its counter says nothing about one coin.
        if (owed(asset) && vault && !vault.isSmartDebt) add(p, asset, await month({ kind: 'fluid', vault: vault.vault }));
        if (lent(asset)) facts.poolFree = await free(asset.address);
        add(p, asset, facts);
        // A vault that holds a pair counts in shares of the pair, so no counter says what one coin earned. Its trading income stands on its own (`poolShares`).
        if (lent(asset)) add(p, asset, await (nft ? lentMonth([{ amount: asset.supplied, counter: vault && !vault.isSmartCol ? { kind: 'fluid-lent', vault: vault.vault } : null }]) : inVault(asset, p.marketAddress)));
      }).map(work => work.catch(() => {})));
    }));
  };
  const curve: Read = async (positions, add) => {
    const reader = createCurveReader(client, network, block), { markets } = await reader.catalog();
    const found = (await Promise.all(positions.map(async p => {
      const market = markets.find(m => p.id.toLowerCase().endsWith(m.controller.toLowerCase())), asset = market && p.assets.find(a => same(a.address, market.borrowed)); if (!market || !asset) return null;
      return { p, market, asset, quote: await reader.quote(market) };
    }).map(work => work.catch(() => null)))).filter(f => f !== null);
    const loans = found.filter(f => owed(f.asset) && f.quote.borrowRate.apr !== null), models = await curveLoanRates(client, network, loans.map(({ market, quote }) => ({ controller: market.controller, version: market.version, decimals: quote.loan.decimals, borrowed: quote.debt, supplied: quote.total, rateNow: quote.borrowRate.apr! })), block);
    // Coins of the loan inside a loan are collateral that was swapped. They stay in the market, so only a deposit is held back.
    await Promise.all(loans.map(async f => add(f.p, f.asset, await month({ kind: 'curve', amm: f.market.amm }))));
    await Promise.all(found.map(async f => { if (lent(f.asset) && f.p.depositOnly) add(f.p, f.asset, await inVault(f.asset, f.market.vault)); }));
    for (const f of found) add(f.p, f.asset, { ...(owed(f.asset) ? { loanRate: models[loans.indexOf(f)]?.model ?? null } : {}), ...(f.p.depositOnly ? { poolFree: f.quote.liquidity.amount } : {}) });
  };
  /** Savings vaults: the coin is held as a share that grows. */
  const savings: Read = async (positions, add) => { await Promise.all(positions.map(async p => { const [asset, ...more] = p.assets.filter(lent), share = p.marketAddress; if (asset && !more.length && p.depositOnly && share && !same(share, asset.address)) add(p, asset, await inVault(asset, share)); })); };
  /** One loan, one rate for everybody. The reader has filled in the rest. */
  const cooler: Read = async (positions, add) => { await Promise.all(positions.flatMap(p => p.assets.filter(owed).map(async asset => add(p, asset, await month({ kind: 'cooler', contract: COOLER }))))); };
  /** Both coins of a market are lent out, each from a vault of its own. */
  const curvance: Read = async (positions, add) => {
    await Promise.all(positions.flatMap(p => p.assets.flatMap(asset => (asset.ctokens ?? []).map(async ({ market }) => {
      const { decimals } = await tokenMetadata(client, asset.address as Address, block), address = market as Address, own = asset.borrowRate?.apr;
      if (owed(asset) && own != null) add(p, asset, { loanRate: await curvanceLoanRate(client, network, address, decimals, own, block), ...await month({ kind: 'curvance', market: address }) });
      if (lent(asset)) add(p, asset, { poolFree: coins(await client.readContract({ address, abi: curvanceTokenAbi, functionName: 'assetsHeld', blockNumber: block }), decimals), ...await lentMonth([{ amount: asset.supplied, counter: { kind: 'curvance-lent', market: address } }]) });
    })).map(work => work.catch(() => {}))));
  };
  /** One pool for each coin. Coins in a wallet's own vault are lent to nobody, and so are coins that no one may borrow. */
  const dolomite: Read = async (positions, add) => {
    const margin = dolomiteDeployments[network]?.margin; if (!margin) return;
    const used = positions.flatMap(p => p.assets.flatMap(asset => (asset.ctokens ?? []).map(place => ({ p, asset, place })))), list = await dolomiteMarkets(client, network, block);
    await Promise.all((await dolomiteToday(client, network, list.filter(m => used.some(u => same(u.place.market, m.token))), block)).map(async m => {
      const here = used.filter(u => same(u.place.market, m.token)), loans = here.filter(u => u.place.borrowed > 0), deposits = here.filter(u => u.place.supplied > 0);
      const [loanRate, cost, paid] = await Promise.all([loans.length ? dolomiteLoanRate(client, network, margin, m, block) : null, loans.length ? month({ kind: 'dolomite', margin, id: m.id }) : {}, deposits.length && m.borrowed > 0 ? lentMonth([{ amount: 1, counter: { kind: 'dolomite-lent', margin, id: m.id } }]) : {}]);
      for (const { p, asset } of loans) add(p, asset, { loanRate, ...cost });
      if (!m.vault && m.borrowed > 0) for (const { p, asset } of deposits) add(p, asset, { poolFree: m.free, ...paid });
    }));
  };
  const morpho = markets(networks[network].morphoBlue);
  return {
    morpho, lista: markets(listaDeployments[network]?.core), 'lido-lend': markets(LIDO_LEND.core), spark: async (positions, add, about) => { await Promise.all([aave(positions.filter(p => p.id === 'spark-main'), add, about), morpho(positions.filter(p => p.morphoMarket), add, about), savings(positions.filter(p => p.depositOnly && !p.morphoMarket && p.id !== 'spark-main'), add, about)]); },
    sky: savings, ethena: savings, 're-protocol': savings, axis: savings, '3jane': savings,
    ...Object.fromEntries(ctokenProtocols.map(id => [id, ctokens(id)])),
    'aave-v3': aave, hyperlend: aave, 'aave-v4': aaveV4, compound, euler, fluid, 'curve-llamalend': curve, cooler, curvance, dolomite,
  };
}

const factsKey = (protocol: string, position: string, asset: string) => `${protocol}:${position}:${asset}`.toLowerCase();
export type PoolFacts = ReadonlyMap<string, Facts & PositionFacts>;
/** One reading for all positions of a network at one block. It never fails: what is missing stays unknown. */
export async function readPools(client: ChainClient, network: NetworkId, block: bigint, protocols: ProtocolResult[], average: Average | null = monthRates, trading: ReadShareMonth = fluidTrading): Promise<PoolFacts> {
  const facts = new Map<string, Facts & PositionFacts>(), all = readers(client, network, block, average, trading);
  await Promise.all(protocols.map(async ({ id, positions }) => {
    const read = all[id], open = positions.filter(p => p.assets.some(a => lent(a) || owed(a))); if (!read || !open.length) return;
    // A loan counts as unknown until its pool was read.
    for (const p of open) for (const a of p.assets) if (owed(a)) facts.set(factsKey(id, p.id, a.address), { loanRate: null, borrowRate30d: null });
    await read(open, (p, a, f) => facts.set(factsKey(id, p.id, a.address), { ...facts.get(factsKey(id, p.id, a.address)), ...f }), (p, f) => facts.set(factsKey(id, p.id, ''), f)).catch(() => {});
  }));
  return facts;
}
export const withPools = (protocol: ProtocolResult, facts: PoolFacts): ProtocolResult => facts.size ? { ...protocol, positions: protocol.positions.map(p => countPoolLosses({ ...p, ...facts.get(factsKey(protocol.id, p.id, '')), assets: p.assets.map(a => ({ ...a, ...facts.get(factsKey(protocol.id, p.id, a.address)) })) })) } : protocol;
