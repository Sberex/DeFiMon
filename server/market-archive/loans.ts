import { parseAbi, zeroAddress, type Abi, type Address, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { readAll, type DebtCounter, type DepositCounter, type RateCounter } from '../month-rates.js';
import type { Snapshot } from '../savings-rates.js';
import { networks } from '../networks.js';
import { aavePools } from '../deployments/aave-pools.js';
import { aaveV4Deployment } from '../deployments/aave-v4.js';
import { aaveV4SpokeAbi } from '../abis/aave-v4.js';
import { readV4HubRates } from '../aave-v4-rates.js';
import { ctokenLender } from '../deployments/ctoken-lenders.js';
import { allLent, ctokenMarkets, readCTokens } from '../ctokens.js';
import { createCurveReader } from '../curve-llamalend.js';
import { fluidMarketAbi } from '../abis/fluid-markets.js';
import { morphoCoreAbi } from '../abis/morpho.js';
import { eulerRegistry, resolveEulerCap } from '../euler.js';
import { marginOf } from '../dolomite.js';
import { dolomiteAbi } from '../abis/dolomite.js';
import { curvanceReaderAbi } from '../abis/curvance.js';
import { curvanceReaders } from '../deployments/curvance.js';
import { COOLER } from '../deployments/cooler.js';
import { morphoMarkets } from './markets.js';
import { prices, mapLimit } from './yields.js';
import { settings, type Loan, type Row } from './types.js';
import { missingLoan } from './checks.js';
const year = 31536000;
const abi = parseAbi([
  'function decimals() view returns(uint8)',
  'function asset() view returns(address)',
  'function totalAssets() view returns(uint256)',
  'function totalSupply() view returns(uint256)',
  'function totalBorrow() view returns(uint256)',
  'function totalBorrows() view returns(uint256)',
  'function interestRate() view returns(uint256)',
  'function interestFee() view returns(uint16)',
  'function caps() view returns(uint16,uint16)',
  'function price() view returns(uint256)',
  'function getPriceOracle() view returns(address)',
  'function getPool() view returns(address)',
  'function getPoolDataProvider() view returns(address)',
  'function getAllReservesTokens() view returns((string symbol,address tokenAddress)[])',
  'function getReserveData(address) view returns(uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint40)',
  'function getConfiguration(address) view returns(uint256)',
  'function getAssetPrice(address) view returns(uint256)',
  'function BASE_CURRENCY_UNIT() view returns(uint256)',
  'function getAddedAssets(uint256) view returns(uint256)',
  'function getAssetTotalOwed(uint256) view returns(uint256)',
  'function borrowRateView((address,address,address,address,uint256),(uint128,uint128,uint128,uint128,uint128,uint128)) view returns(uint256)',
  'function baseToken() view returns(address)',
  'function baseTokenPriceFeed() view returns(address)',
  'function getPrice(address) view returns(uint256)',
  'function getUtilization() view returns(uint256)',
  'function getBorrowRate(uint256) view returns(uint64)',
  'function getSupplyRate(uint256) view returns(uint64)',
  'function isBorrowPaused() view returns(bool)',
  'function isSupplyPaused() view returns(bool)',
  'function total_debt() view returns(uint256)',
  'function rate() view returns(uint256)',
  'function price_oracle() view returns(uint256)',
  'function liquidation_discount() view returns(uint256)',
  'function admin_percentage() view returns(uint256)',
  'function borrow_cap() view returns(uint256)',
  'function oracle() view returns(address)',
  'function getUnderlyingPrice(address) view returns(uint256)',
  'function interestRateWad() view returns(uint96)',
  'function collateralToken() view returns(address)',
  'function debtToken() view returns(address)',
  'function globalState() view returns(uint256,uint256)',
  'function liquidationsPaused() view returns(bool)',
]);
const nativeCoin = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const str = (v: unknown) => (v == null ? null : String(v));
const scale = (v: unknown, s: number) => (v == null ? null : Number(v) / s);
export async function loans(net: NetworkId, lender: string, client: Snapshot['client'], block: Snapshot['end'], prev: Row[]) {
  const rows: Loan[] = [],
    previous = prev.filter((r): r is Loan => r.t === 'loan');
  const counters: RateCounter[] = [],
    targets: [Loan, 'deposit' | 'debt'][] = [];
  const blockNumber = block.number;
  function add(id: string, token: string, fields: Partial<Loan>, debt?: DebtCounter, deposit?: DepositCounter) {
    const r: Loan = {
      t: 'loan',
      net,
      lender,
      id: id.toLowerCase(),
      lent: token.toLowerCase(),
      collateral: null,
      lentDecimals: null,
      collateralDecimals: null,
      supplied: null,
      borrowed: null,
      borrowRate: null,
      supplyRate: null,
      debt: null,
      deposit: null,
      supplyCap: null,
      borrowCap: null,
      limit: null,
      price: null,
      priceScale: null,
      flags: [],
      ...fields,
    };
    if (r.collateral) r.collateral = r.collateral.toLowerCase();
    rows.push(r);
    if (debt) {
      counters.push(debt);
      targets.push([r, 'debt']);
    }
    if (deposit) {
      counters.push(deposit);
      targets.push([r, 'deposit']);
    }
  }
  // Dynamic lists mix call signatures. Keep failed calls at their original offsets.
  const ask = (address: Address, functionName: string, args: unknown[] = [], contract: Abi = abi) => ({
    address,
    functionName,
    args,
    abi: contract,
  });
  async function batch(calls: ReturnType<typeof ask>[], size = 120): Promise<any[]> {
    const chunks = Array.from({ length: Math.ceil(calls.length / size) }, (_, i) => calls.slice(i * size, i * size + size));
    return (
      await mapLimit(
        chunks,
        async (chunk) =>
          (await client.multicall({ contracts: chunk as never[], blockNumber, batchSize: 0, allowFailure: true })).map((x) =>
            x.status === 'success' ? x.result : null,
          ),
        3,
      )
    ).flat();
  }
  const cfg = networks[net],
    copy = aavePools.find((p) => p.network === net && p.id === lender),
    ct = ctokenLender(lender, net);
  if (lender === 'aave-v3' || copy) {
    const provider = copy?.provider ?? cfg.aaveProvider;
    const [pool, data, oracle] = await batch(['getPool', 'getPoolDataProvider', 'getPriceOracle'].map((n) => ask(provider, n)));
    const [list, unit] = await batch([ask(data, 'getAllReservesTokens'), ask(oracle, 'BASE_CURRENCY_UNIT')]);
    const tokens: Address[] = list.map((x: { tokenAddress: Address }) => x.tokenAddress);
    const result = await batch(
      tokens.flatMap((a) => [
        ask(data, 'getReserveData', [a]),
        ask(pool, 'getConfiguration', [a]),
        ask(oracle, 'getAssetPrice', [a]),
      ]),
    );
    tokens.forEach((token, i) => {
      const [r, c, p] = result.slice(3 * i, 3 * i + 3);
      if (c == null) return;
      const bits = (start: number, width = 1) => Number((c >> BigInt(start)) & ((1n << BigInt(width)) - 1n));
      // Aave writes 0 for a coin without a cap.
      const cap = (start: number) => (bits(start, 36) ? String(BigInt(bits(start, 36)) * 10n ** BigInt(bits(48, 8))) : null);
      add(
        token,
        token,
        {
          lentDecimals: bits(48, 8),
          supplied: str(r?.[2]),
          borrowed: r ? String(r[3] + r[4]) : null,
          borrowRate: scale(r?.[6], 1e27),
          supplyRate: scale(r?.[5], 1e27),
          limit: bits(16, 16) / 1e4,
          borrowCap: cap(80),
          supplyCap: cap(116),
          price: str(p),
          priceScale: unit ? Math.log10(Number(unit)) : null,
          flags: [...(bits(60) ? ['paused'] : []), ...(bits(57) ? ['frozen'] : []), ...(bits(56) ? [] : ['unlisted'])],
        },
        { kind: 'aave', pool, token },
        { kind: 'aave-lent', pool, token },
      );
    });
  } else if (['morpho', 'lido-lend', 'lista'].includes(lender)) {
    const { core, ids } = await morphoMarkets(net, lender, client, blockNumber);
    const listed = new Set(ids.map((x) => x.toLowerCase()));
    const all = [...new Set([...listed, ...previous.map((p) => p.id)])] as Hex[];
    const state = await batch(all.flatMap((id) => ['idToMarketParams', 'market'].map((n) => ask(core, n, [id], morphoCoreAbi))));
    const found = all.flatMap((id, i) => {
      const p = state[2 * i],
        m = state[2 * i + 1];
      return p?.loanToken && p.loanToken !== zeroAddress && m?.lastUpdate ? [{ p, m, id }] : [];
    });
    const quotes = await batch(
      found.flatMap(({ p, m }) => [
        lender === 'lista' ? ask(core, 'getPrice', [p], morphoCoreAbi) : ask(p.oracle, 'price'),
        ask(p.irm, 'borrowRateView', [
          [p.loanToken, p.collateralToken, p.oracle, p.irm, p.lltv],
          [m.totalSupplyAssets, m.totalSupplyShares, m.totalBorrowAssets, m.totalBorrowShares, m.lastUpdate, m.fee],
        ]),
      ]),
    );
    found.forEach(({ p, m, id }, i) => {
      const rate = scale(quotes[2 * i + 1], 1e18 / year);
      add(
        id,
        p.loanToken,
        {
          collateral: p.collateralToken === zeroAddress ? null : p.collateralToken,
          supplied: str(m.totalSupplyAssets),
          borrowed: str(m.totalBorrowAssets),
          limit: scale(p.lltv, 1e18),
          price: str(quotes[2 * i]),
          borrowRate: rate,
          supplyRate:
            rate !== null && m.totalSupplyAssets
              ? ((rate * Number(m.totalBorrowAssets)) / Number(m.totalSupplyAssets)) * (1 - Number(m.fee) / 1e18)
              : null,
          flags: listed.has(id) ? [] : ['unlisted'],
        },
        { kind: 'morpho', core, id },
        { kind: 'morpho-lent', core, id },
      );
    });
  } else if (ct) {
    const { markets } = await readCTokens(
      client,
      ct,
      [...(await ctokenMarkets(client, ct, blockNumber))],
      blockNumber,
      undefined,
      [],
    );
    const [oracle] = await batch([ask(ct.comptroller, 'oracle')]);
    const raw = oracle ? await batch(markets.map((m) => ask(oracle, 'getUnderlyingPrice', [m.market]))) : [];
    for (const [i, m] of markets.entries())
      add(
        m.market,
        m.token,
        {
          price: str(raw[i]),
          priceScale: 36 - m.decimals,
          lentDecimals: m.decimals,
          supplied: str(allLent(m)),
          borrowed: str(m.borrowed),
          borrowRate: m.borrowApr,
          supplyRate: m.supplyApr,
          limit: m.saleLimit,
          supplyCap: str(m.caps.supply),
          borrowCap: str(m.caps.borrow),
          flags: m.open.borrow && m.open.supply ? [] : ['paused'],
        },
        { kind: 'ctoken', market: m.market },
        { kind: 'ctoken-lent', market: m.market },
      );
  } else if (lender === 'compound') {
    for (const { address: market } of cfg.compoundMarkets) {
      const [token, s, b, u, feed, bp, sp] = await batch(
        [
          'baseToken',
          'totalSupply',
          'totalBorrow',
          'getUtilization',
          'baseTokenPriceFeed',
          'isBorrowPaused',
          'isSupplyPaused',
        ].map((n) => ask(market, n)),
      );
      if (!token) continue;
      const [br, sr, p] = await batch([
        ask(market, 'getBorrowRate', [u]),
        ask(market, 'getSupplyRate', [u]),
        ask(market, 'getPrice', [feed]),
      ]);
      add(
        market,
        token,
        {
          supplied: str(s),
          borrowed: str(b),
          borrowRate: u == null ? null : scale(br, 1e18 / year),
          supplyRate: u == null ? null : scale(sr, 1e18 / year),
          price: str(p),
          priceScale: 8,
          flags: bp || sp ? ['paused'] : [],
        },
        { kind: 'comet', market },
        { kind: 'comet-lent', market },
      );
    }
  } else if (lender === 'euler') {
    const { vaults, complete } = await eulerRegistry(client, net, blockNumber, () => {}, 100000);
    if (!complete) throw Error('Incomplete Euler registry');
    const data = await batch(vaults.flatMap((a) => ['asset', 'totalAssets', 'decimals'].map((n) => ask(a, n))));
    const quotes = await prices(
      net,
      data.filter((x, i) => i % 3 === 0 && x),
      Number(block.timestamp),
    );
    const keep = vaults.filter((vault, i) => {
      const [a, v, d] = data.slice(i * 3, i * 3 + 3);
      return (
        a &&
        (previous.some((r) => r.id === vault.toLowerCase()) ||
          (v != null &&
            d != null &&
            (Number(v) * Number(quotes.get(a.toLowerCase())?.price)) / 10 ** d >= settings.eulerMinimumUsd))
      );
    });
    const info = await batch(keep.flatMap((a) => ['totalBorrows', 'interestRate', 'interestFee', 'caps'].map((n) => ask(a, n))));
    keep.forEach((vault, i) => {
      const [b, r, f, c] = info.slice(4 * i, 4 * i + 4),
        idx = vaults.indexOf(vault) * 3,
        s = data[idx + 1],
        br = scale(r, 1e27 / year);
      add(
        vault,
        data[idx],
        {
          supplied: str(s),
          borrowed: str(b),
          lentDecimals: data[idx + 2],
          borrowRate: br,
          supplyRate: br !== null && s && b != null && f != null ? ((br * Number(b)) / Number(s)) * (1 - Number(f) / 1e4) : null,
          supplyCap: c ? str(resolveEulerCap(c[0])) : null,
          borrowCap: c ? str(resolveEulerCap(c[1])) : null,
        },
        { kind: 'euler', vault },
        { kind: 'shares', vault },
      );
    });
  } else if (lender === 'fluid') {
    const resolver = cfg.fluid.vault;
    const addresses = await client.readContract({
      address: resolver,
      abi: fluidMarketAbi,
      functionName: 'getAllVaultsAddresses',
      blockNumber,
    });
    const data = await batch(
      addresses.map((v) => ask(resolver, 'getVaultEntireData', [v], fluidMarketAbi)),
      8,
    );
    for (const v of data)
      if (v) {
        const { configs: c, constantVariables: a, exchangePricesAndRates: r } = v;
        add(
          v.vault,
          a.borrowToken.token0,
          {
            collateral: a.supplyToken.token0,
            supplied: str(v.totalSupplyAndBorrow?.totalSupplyVault),
            borrowed: str(v.totalSupplyAndBorrow?.totalBorrowVault),
            supplyRate: v.isSmartCol ? null : scale(r.supplyRateVault, 1e4),
            borrowRate: v.isSmartDebt ? null : scale(r.borrowRateVault, 1e4),
            price: str(c.oraclePriceLiquidate),
            limit: scale(c.liquidationThreshold, 1e4),
            flags: v.isSmartDebt || v.isSmartCol ? ['basket'] : [],
          },
          { kind: 'fluid', vault: v.vault },
          { kind: 'fluid-lent', vault: v.vault },
        );
      }
  } else if (lender === 'curve') {
    const { markets } = await createCurveReader(client, net, blockNumber).catalog();
    const data = await batch(
      markets.flatMap((m) => [
        ask(m.controller, 'total_debt'),
        ask(m.vault, 'totalAssets'),
        ask(m.amm, 'rate'),
        ask(m.amm, 'price_oracle'),
        ask(m.controller, 'liquidation_discount'),
        ask(m.controller, 'admin_percentage'),
        ask(m.controller, 'borrow_cap'),
      ]),
    );
    markets.forEach((m, i) => {
      const [b, s, r, p, l, admin, cap] = data.slice(i * 7, i * 7 + 7);
      const fee = m.version === 2 ? admin : 0n;
      add(
        m.controller,
        m.borrowed,
        {
          collateral: m.collateral,
          borrowCap: str(cap),
          supplyRate:
            fee != null && b != null && r != null && s
              ? ((((Number(r) * year) / 1e18) * Number(b)) / Number(s)) * (1 - Number(fee) / 1e18)
              : null,
          borrowed: str(b),
          supplied: str(s),
          borrowRate: scale(r, 1e18 / year),
          price: str(p),
          priceScale: 18,
          limit: l == null ? null : 1 - Number(l) / 1e18,
        },
        { kind: 'curve', amm: m.amm },
        { kind: 'shares', vault: m.vault },
      );
    });
  } else if (lender === 'aave-v4') {
    const { spokes } = aaveV4Deployment(net);
    const counts = await batch(spokes.map((s) => ask(s.address as Address, 'getReserveCount', [], aaveV4SpokeAbi)));
    const reserves = await batch(
      spokes.flatMap((s, i) =>
        Array.from({ length: Number(counts[i]) }, (_, j) => ask(s.address as Address, 'getReserve', [BigInt(j)], aaveV4SpokeAbi)),
      ),
    );
    const hubs = [...new Map(reserves.filter(Boolean).map((r) => [r.hub + ':' + r.assetId, r])).values()];
    await mapLimit(hubs, async (r) => {
      const hub = r.hub,
        assetId = BigInt(r.assetId);
      const [quote, [s, b]] = await Promise.all([
        readV4HubRates(client, hub, assetId, r.underlying, blockNumber),
        batch([ask(hub, 'getAddedAssets', [assetId]), ask(hub, 'getAssetTotalOwed', [assetId])]),
      ]);
      add(
        hub + ':' + assetId,
        r.underlying,
        {
          lentDecimals: r.decimals,
          supplied: str(s),
          borrowed: str(b),
          borrowRate: quote?.baseApr ?? null,
          supplyRate: quote?.supplyRate.apr ?? null,
        },
        { kind: 'aave-v4', hub, assetId, factor: 1 },
        { kind: 'aave-v4-lent', hub, assetId },
      );
    });
  } else if (lender === 'curvance') {
    const addr = curvanceReaders[net]!;
    const [fixed, live] = await Promise.all([
      client.readContract({
        address: addr,
        abi: curvanceReaderAbi,
        functionName: 'getStaticMarketData',
        blockNumber,
        ...{ gas: 60000000n },
      }),
      client.readContract({
        address: addr,
        abi: curvanceReaderAbi,
        functionName: 'getDynamicMarketData',
        blockNumber,
        ...{ gas: 60000000n },
      }),
    ]);
    for (const pool of fixed)
      for (const t of pool.tokens) {
        const d = live.flatMap((p) => p.tokens).find((v: { _address: string }) => v._address === t._address);
        if (d)
          add(
            t._address,
            t.asset._address,
            {
              lentDecimals: t.asset.decimals,
              supplied: str(d.totalAssets),
              borrowed: str(d.debt),
              price: str(d.assetPrice),
              priceScale: 18,
              borrowRate: scale(d.borrowRate, 1e18 / year),
              supplyRate: scale(d.supplyRate, 1e18 / year),
              supplyCap: str(t.collateralCap),
              borrowCap: str(t.debtCap),
              flags: t.borrowPaused || t.mintPaused ? ['paused'] : [],
            },
            { kind: 'curvance', market: t._address },
            { kind: 'curvance-lent', market: t._address },
          );
      }
  } else if (lender === 'dolomite') {
    const { margin, ownLimits } = marginOf(net);
    const [count, share] = await batch(['getNumMarkets', 'getEarningsRate'].map((n) => ask(margin, n, [], dolomiteAbi)));
    const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i));
    const data = await batch(
      ids.flatMap((id) =>
        [
          'getMarketTokenAddress',
          'getMarketTotalPar',
          'getMarketCurrentIndex',
          'getMarketPrice',
          'getMarketInterestRate',
          'getMarketEarningsRateOverride',
        ].map((n) => ask(margin, n, [id], dolomiteAbi)),
      ),
      48,
    );
    ids.forEach((id, i) => {
      const [token, par, index, p, rate, override] = data.slice(6 * i, 6 * i + 6);
      if (!token) return;
      const supplied = par && index ? (BigInt(par.supply) * BigInt(index.supply)) / 10n ** 18n : null,
        borrowed = par && index ? (BigInt(par.borrow) * BigInt(index.borrow) + 10n ** 18n - 1n) / 10n ** 18n : null;
      const br = scale(rate?.value, 1e18 / year),
        earned = scale(ownLimits && override?.value ? override.value : share?.value, 1e18);
      add(
        token,
        token,
        {
          supplied: str(supplied),
          borrowed: str(borrowed),
          price: str(p?.value),
          borrowRate: br,
          supplyRate:
            earned !== null && br !== null && supplied && borrowed !== null
              ? br * earned * Math.min(1, Number(borrowed) / Number(supplied))
              : null,
        },
        { kind: 'dolomite', margin, id },
        { kind: 'dolomite-lent', margin, id },
      );
    });
  } else if (lender === 'cooler') {
    const [token, collateral, state, r, p] = await batch(
      ['debtToken', 'collateralToken', 'globalState', 'interestRateWad', 'liquidationsPaused'].map((n) => ask(COOLER, n)),
    );
    add(
      COOLER,
      token,
      { collateral, borrowed: str(state?.[0]), borrowRate: scale(r, 1e18), flags: p ? ['paused'] : [] },
      { kind: 'cooler', contract: COOLER },
    );
  }
  const tokens = [
    ...new Set(rows.flatMap((r) => [r.lentDecimals === null ? r.lent : null, r.collateral]).filter((a): a is Address => !!a)),
  ];
  const found = await batch(tokens.filter((a) => a !== nativeCoin).map((a) => ask(a, 'decimals')));
  const decimals = tokens.map((a) => (a === nativeCoin ? 18 : found.shift()));
  for (const r of rows) {
    if (r.lent) r.lentDecimals ??= decimals[tokens.indexOf(r.lent as Address)] ?? null;
    if (lender === 'dolomite' && r.lentDecimals !== null) r.priceScale = 36 - r.lentDecimals;
    if (r.collateral) r.collateralDecimals = decimals[tokens.indexOf(r.collateral as Address)] ?? null;
    if (r.price && r.lentDecimals !== null && r.collateralDecimals !== null && ['morpho', 'lido-lend', 'lista'].includes(lender))
      r.priceScale = 36 + r.lentDecimals - r.collateralDecimals;
    // The price of a basket is for one share of it, not for one of its coins.
    if (lender === 'fluid' && r.price && !r.flags.includes('basket') && r.lentDecimals !== null && r.collateralDecimals !== null)
      r.priceScale = 27 + r.lentDecimals - r.collateralDecimals;
  }
  const values = await readAll(client, net, counters, block);
  values.forEach((v, i) => {
    const [r, side] = targets[i];
    if (v && Number.isFinite(v.value)) r[side] = [v.value, v.time];
  });
  if (!values.some(Boolean)) throw Error('Incomplete loan market coverage');
  const ids = new Set(rows.map((r) => r.id));
  // Repeated null rows for retired markets carry identity, never yesterday's balances.
  return [...rows, ...previous.filter((r) => !ids.has(r.id)).map(missingLoan)];
}
