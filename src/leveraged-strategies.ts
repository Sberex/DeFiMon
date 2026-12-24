import parameters from '../config/config.json' with { type: 'json' };
import { activePendlePtAssets, type PendlePtStrategyAsset } from './pendle-strategy-assets';
import config from '../config/token-matches.json';
import { networkOrder } from './networks';
import { loanUnknown } from './market-discovery';
import type {
  DiscoveryMarket,
  DiscoveryQuery,
  DiscoveryResult,
} from './market-discovery';
export const STRATEGY_HEALTH_FACTOR = parameters.strategies.healthFactor;
const tokens = Object.entries(config) as [string, Record<string, unknown>][];
export const strategySupplyChoices = tokens
  .filter(
    ([, token]) =>
      token._category === 'Stablecoin' ||
      (token._category === 'Savings stablecoin' &&
      Array.isArray(token._intrinsicOracles) &&
      token._intrinsicOracles.length > 0),
  )
  .map(([id, token]) => ({ id, category: String(token._category) }))
  .sort((a, b) => a.id.localeCompare(b.id));
export const strategyBorrowChoices = tokens
  .filter(([, token]) => token._category === 'Stablecoin')
  .map(([id]) => ({ id, category: 'Stablecoin' }))
  .sort((a, b) => a.id.localeCompare(b.id));
const supplyIds = new Set(strategySupplyChoices.map((t) => t.id));
const borrowIds = new Set(strategyBorrowChoices.map((t) => t.id));
export function validateStrategyQuery(query: DiscoveryQuery, pendleAssets: PendlePtStrategyAsset[] = [], now = Date.now()): DiscoveryQuery {
  if (
    (query.supply !== null && !supplyIds.has(query.supply) && !activePendlePtAssets(pendleAssets,now).some(a=>a.id===query.supply)) ||
    (query.borrow !== null && !borrowIds.has(query.borrow))
  )
    throw Error(
      'Choose a Stablecoin, a Savings stablecoin with a configured intrinsic oracle, or an active registry Pendle PT for Supply asset and a Stablecoin for Borrow asset, or Any asset.',
    );
  return query;
}
const supplyContracts = new Set(
  tokens
    .filter(([id]) => supplyIds.has(id))
    .flatMap(([, t]) =>
      networkOrder.flatMap((n) =>
        typeof t[n] === 'string'
          ? [`${n}:${(t[n] as string).toLowerCase()}`]
          : [],
      ),
    ),
);
const borrowContracts = new Set(
  tokens
    .filter(([id]) => borrowIds.has(id))
    .flatMap(([, t]) =>
      networkOrder.flatMap((n) =>
        typeof t[n] === 'string'
          ? [`${n}:${(t[n] as string).toLowerCase()}`]
          : [],
      ),
    ),
);
const finite = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
export function leveragedMarkets(markets: DiscoveryMarket[], pendleAssets: PendlePtStrategyAsset[] = [], now = Date.now()) {
  const activePts = new Map(activePendlePtAssets(pendleAssets,now).map(a=>[`${a.network}:${a.address}`,a]));
  return markets.flatMap((m) => {
    const intrinsic = m.supplyAsset.intrinsicApr, pt = activePts.get(`${m.network}:${m.supplyAsset.address.toLowerCase()}`);
    if(m.supplyAsset.pendlePt && (!pt || pt.id !== m.supplyAsset.pendlePt.id || pt.expiry !== m.supplyAsset.pendlePt.expiry || pt.chainId !== m.supplyAsset.pendlePt.chainId || !finite(intrinsic)))return [];
    if (
      !m.borrowAsset ||
      (!pt && !supplyContracts.has(
        `${m.network}:${m.supplyAsset.address.toLowerCase()}`,
      )) || (pt && (!m.supplyAsset.pendlePt || !finite(intrinsic))) ||
      !borrowContracts.has(
        `${m.network}:${m.borrowAsset.address.toLowerCase()}`,
      ) ||
      (m.supplyAsset.category === 'Savings stablecoin' && !finite(intrinsic)) ||
      !finite(m.borrowApr) ||
      (m.borrowApr < 0 &&
        !(
          finite(m.merklBorrowApr) &&
          m.merklBorrowApr > 0 &&
          finite(m.protocolBorrowApr) &&
          m.protocolBorrowApr >= 0 &&
          Math.abs(m.borrowApr - (m.protocolBorrowApr - m.merklBorrowApr)) <
            1e-10
        )) ||
      !finite(m.totalSupplyApr) ||
      m.totalSupplyApr <= m.borrowApr ||
      (!m.borrowingModes &&
        !m.borrowingMode &&
        (!finite(m.lltv) || m.lltv <= 0 || m.lltv > 1))
    )
      return [];
    // A single collateral/debt model cannot account for compulsory additional assets.
    if (
      m.requiredSupplyAssets?.some(
        (a) => a.address.toLowerCase() !== m.supplyAsset.address.toLowerCase(),
      ) ||
      m.requiredBorrowAssets?.some(
        (a) => a.address.toLowerCase() !== m.borrowAsset!.address.toLowerCase(),
      )
    )
      return [];
    const modes = m.borrowingMode
      ? [m.borrowingMode]
      : (m.borrowingModes ?? [
          {
            id: 0,
            label: 'Standard collateral',
            ltv: m.collateralLtv ?? m.lltv!,
            lltv: m.lltv!,
          },
        ]);
    const candidates = modes.flatMap((mode) => {
      if (
        !finite(mode.ltv) ||
        !finite(mode.lltv) ||
        mode.ltv <= 0 ||
        mode.ltv > mode.lltv ||
        mode.lltv > 1
      )
        return [];
      const debtRatio = Math.min(mode.lltv / STRATEGY_HEALTH_FACTOR, mode.ltv);
      const modelledApr =
        (m.totalSupplyApr! - m.borrowApr! * debtRatio) / (1 - debtRatio);
      if (!finite(modelledApr) || m.merklPrograms?.some(p => p.maximumHealthFactor !== undefined && mode.lltv / debtRatio > p.maximumHealthFactor)) return [];
      return [
        {
          ...m,
          lltv: mode.lltv,
          modelledApr,
          modelledDebtRatio: debtRatio,
          modelledHealthFactor: mode.lltv / debtRatio,
          modelledMode: mode,
          modelledEntryLtv:
            m.borrowingModes !== undefined || finite(m.collateralLtv)
              ? mode.ltv
              : undefined,
          modelledLtvLimited: mode.ltv < mode.lltv / STRATEGY_HEALTH_FACTOR,
        },
      ];
    });
    candidates.sort(
      (a, b) =>
        b.modelledApr - a.modelledApr || a.modelledMode.id - b.modelledMode.id,
    );
    return candidates.slice(0, 1);
  });
}
export function strategyDiscovery(result: DiscoveryResult, pendleAssets: PendlePtStrategyAsset[] = [], now = Date.now()): DiscoveryResult {
  return {
    ...result,
    markets: leveragedMarkets(result.markets, pendleAssets, now),
    messages: [
      ...result.messages,
      'Only configured Stablecoin or Savings stablecoin collateral, or active registry Pendle PT collateral, paired with Stablecoin borrowing with verified total supply APR above effective borrow APR and a usable LLTV are included. Deposit-only markets and pools requiring additional assets are excluded.',
    ],
  };
}
export function groupedStrategyMarkets(markets: DiscoveryMarket[], pendleAssets: PendlePtStrategyAsset[] = [], now = Date.now()) {
  const eligible = leveragedMarkets(markets,pendleAssets,now);
  return networkOrder
    .map((network) => ({
      network,
      markets: eligible
        .filter((m) => m.network === network)
        .sort(
          (a, b) =>
            // An APR that leaves the loan out must not beat one that has it in.
            Number(loanUnknown(a)) - Number(loanUnknown(b)) ||
            b.modelledApr - a.modelledApr ||
            (b.liquidityUsd ?? -1) - (a.liquidityUsd ?? -1) ||
            a.market.localeCompare(b.market),
        ),
    }))
    .filter((g) => g.markets.length);
}
