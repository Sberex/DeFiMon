import { isNetworkId, networkNames, portfolioNetwork } from './networks';
import { overviewProtocols } from './risk-assessment';
import type { Portfolio, Position, ProtocolResult } from './types';
export interface PercentageAlert { enabled: boolean; thresholdPercent: number | null }
export interface AlertRules {
  rysk?: { enabled: boolean; proximityPercent?: number; overdueHours?: number };
  borrowAprAboveSupplyApr: boolean;
  newLiquidityAdded: boolean;
  liquidityWithdrawn: boolean;
  /** Since 31 December 2026. Rules saved before have no such field. */ borrowMore?: boolean;
  utilizationAbove: PercentageAlert;
  healthFactorBelow: { enabled: boolean; threshold: number };
  positionAprBelow: PercentageAlert;
}
export interface PositionAlertInput { network: keyof typeof networkNames; protocol: string; positionId: string; rules: AlertRules }
export interface PositionAlerts extends PositionAlertInput { updatedAt: string }
/** What a position is watched for now. */
export interface PresentRules { forcedSale: boolean; /** "A loan costs more than it earns": the yearly percent under which the average of 24 hours is told, 0 or your own. Null when it is off. */ costsBelowPercent: number | null; freeMoney: boolean; /** "You can borrow more". */ borrowMore: boolean }
/**
 * Until 31 December 2026 there were two switches for what a loan costs and three for the free money of its market. The saved format stayed,
 * so every saved choice counts on: "borrow APR above supply APR" is a level of 0, and any of the three market switches means free money.
 * "New liquidity added" also asked for what "You can borrow more" says now.
 */
export function presentRules(r: AlertRules): PresentRules {
  const own = r.positionAprBelow.enabled ? r.positionAprBelow.thresholdPercent : null;
  return { forcedSale: r.healthFactorBelow.enabled, costsBelowPercent: r.borrowAprAboveSupplyApr ? Math.max(0, own ?? 0) : own, freeMoney: r.newLiquidityAdded || r.liquidityWithdrawn || r.utilizationAbove.enabled, borrowMore: r.borrowMore ?? r.newLiquidityAdded };
}
/** The saved format of the present rules. `percent` is kept when the switch is off. */
export const rulesToSave = (r: { forcedSale: boolean; costs: { enabled: boolean; percent: number | null }; freeMoney: boolean; borrowMore: boolean }): AlertRules => ({ ...defaultAlertRules(), healthFactorBelow: { enabled: r.forcedSale, threshold: SAVED_THRESHOLD }, positionAprBelow: { enabled: r.costs.enabled, thresholdPercent: r.costs.percent }, newLiquidityAdded: r.freeMoney, liquidityWithdrawn: r.freeMoney, borrowMore: r.borrowMore });
/** Saved rules still carry the one health factor of the older alert. Each loan's own High risk limit counts now (server/position-alert-tracker.ts). */
const SAVED_THRESHOLD = 1.01;
export const alertScopeKey = (v: Pick<PositionAlertInput, 'network' | 'protocol' | 'positionId'>) => JSON.stringify([v.network, v.protocol, v.positionId.toLowerCase()]);
/** One position of one wallet, the same in every alert file. */
export const watchKey = (w: Pick<PositionAlertInput, 'network' | 'protocol' | 'positionId'> & { address: string }) => `${w.address.toLowerCase()}:${alertScopeKey(w)}`;
export const defaultAlertRules = (): AlertRules => ({ borrowAprAboveSupplyApr: false, newLiquidityAdded: false, liquidityWithdrawn: false, utilizationAbove: { enabled: false, thresholdPercent: null }, healthFactorBelow: { enabled: false, threshold: SAVED_THRESHOLD }, positionAprBelow: { enabled: false, thresholdPercent: null } });
const threshold = (v: unknown) => typeof v === 'number' && v > 1 && v < 2;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(k => allowed.includes(k));
export function parsePositionAlertInput(value: unknown): PositionAlertInput {
  const fail = () => { throw new Error('Choose valid alert rules. Utilization must be 0–100%; enabled percentage rules need a finite threshold.'); };
  if (!object(value) || !keys(value, ['network', 'protocol', 'positionId', 'rules']) || !isNetworkId(value.network) || typeof value.protocol !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(value.protocol) || typeof value.positionId !== 'string' || !value.positionId.trim() || value.positionId.length > 512 || /[\x00-\x1f]/.test(value.positionId) || !object(value.rules)) return fail();
  const r = value.rules;
  if (value.protocol === 'rysk') {
    if (!/^(ethereum|hyperevm):0x[a-f0-9]{40}:[1-9][0-9]{0,76}:0x[a-f0-9]{40}$/.test(value.positionId) ||
        !value.positionId.startsWith(value.network + ':') || !object(r.rysk) || !keys(r.rysk, ['enabled','proximityPercent','overdueHours']) || typeof r.rysk.enabled !== 'boolean') return fail();
    const { proximityPercent, overdueHours } = r.rysk;
    if (proximityPercent !== undefined && (typeof proximityPercent !== 'number' || !Number.isFinite(proximityPercent) || proximityPercent < 0 || proximityPercent > 100)) return fail();
    if (overdueHours !== undefined && (typeof overdueHours !== 'number' || !Number.isInteger(overdueHours) || overdueHours < 1 || overdueHours > 720)) return fail();
    const disabled = defaultAlertRules();
    if (!keys(r, ['rysk', ...Object.keys(disabled)]) || Object.entries(disabled).some(([k,v]) => k in r && (k === 'healthFactorBelow' ? !object(r[k]) || !keys(r[k], ['enabled', 'threshold']) || r[k].enabled !== false || !threshold(r[k].threshold) : JSON.stringify(r[k]) !== JSON.stringify(v)))) return fail();
    return { network: value.network, protocol: 'rysk', positionId: value.positionId, rules: { ...disabled, rysk: { enabled: r.rysk.enabled, proximityPercent, overdueHours } } };
  }
  if (!keys(r, ['borrowAprAboveSupplyApr', 'newLiquidityAdded', 'liquidityWithdrawn', 'borrowMore', 'utilizationAbove', 'healthFactorBelow', 'positionAprBelow']) || typeof r.borrowAprAboveSupplyApr !== 'boolean' || r.newLiquidityAdded !== undefined && typeof r.newLiquidityAdded !== 'boolean' || r.liquidityWithdrawn !== undefined && typeof r.liquidityWithdrawn !== 'boolean' || r.borrowMore !== undefined && typeof r.borrowMore !== 'boolean' || !object(r.healthFactorBelow) || !keys(r.healthFactorBelow, ['enabled', 'threshold']) || typeof r.healthFactorBelow.enabled !== 'boolean' || !threshold(r.healthFactorBelow.threshold)) return fail();
  const percentage = (v: unknown, utilization: boolean): PercentageAlert => {
    if (!object(v) || !keys(v, ['enabled', 'thresholdPercent']) || typeof v.enabled !== 'boolean' || !(v.thresholdPercent === null || typeof v.thresholdPercent === 'number' && Number.isFinite(v.thresholdPercent)) || v.enabled && v.thresholdPercent === null || utilization && typeof v.thresholdPercent === 'number' && (v.thresholdPercent < 0 || v.thresholdPercent > 100)) return fail();
    return { enabled: v.enabled, thresholdPercent: v.thresholdPercent };
  };
  return { network: value.network, protocol: value.protocol, positionId: value.positionId, rules: { borrowAprAboveSupplyApr: r.borrowAprAboveSupplyApr, newLiquidityAdded: r.newLiquidityAdded === true, liquidityWithdrawn: r.liquidityWithdrawn === true, ...(r.borrowMore === undefined ? {} : { borrowMore: r.borrowMore as boolean }), utilizationAbove: percentage(r.utilizationAbove, true), healthFactorBelow: { enabled: r.healthFactorBelow.enabled, threshold: SAVED_THRESHOLD }, positionAprBelow: percentage(r.positionAprBelow, false) } };
}
export function alertPositions(portfolio: Portfolio) {
  return overviewProtocols(portfolio.protocols).filter(p => ['ok', 'partial'].includes(p.status)).flatMap(protocol => protocol.positions.filter(p => p.assets.some(a => Number.isFinite(a.supplied) && a.supplied > 0 || Number.isFinite(a.borrowed) && a.borrowed > 0)).map(position => ({ protocol, position, network: portfolioNetwork(protocol.chain ?? portfolio.chain), chain: protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)] })));
}

/** Saved alerts remain editable after balances disappear. Never infer closure from a failed check. */
export function retainedAlertPositions(portfolio: Portfolio, alerts: PositionAlerts[] = []) {
  const active = new Set(alertPositions(portfolio).map(entry => alertScopeKey({ network: entry.network, protocol: entry.protocol.id, positionId: entry.position.id })));
  const seen = new Set<string>();
  return alerts.flatMap(saved => {
    const rules = presentRules(saved.rules), key = alertScopeKey(saved);
    if (active.has(key) || seen.has(key) || !(rules.forcedSale || rules.costsBelowPercent !== null || rules.freeMoney || rules.borrowMore)) return [];
    seen.add(key);
    const chain = networkNames[saved.network];
    const protocol = portfolio.protocols.find(p => p.id === saved.protocol && portfolioNetwork(p.chain ?? portfolio.chain) === saved.network);
    const existing = protocol?.positions.find(p => p.id.toLowerCase() === saved.positionId.toLowerCase());
    // An active risk-excluded position belongs in Risk assessment, not a zero-balance card.
    if (existing?.assets.some(a => a.supplied > 0 || a.borrowed > 0) || existing?.suppliedUsd && existing.suppliedUsd > 0 || existing?.debtUsd && existing.debtUsd > 0) return [];
    const checked = !!protocol && (protocol.status === 'ok' && protocol.balanceDiscoveryComplete !== false || protocol.status === 'partial' && protocol.balanceDiscoveryComplete === true) && !portfolio.networks?.some(n => n.chain === chain && n.status === 'error');
    const closed = checked && (!existing || existing.suppliedUsd === 0 && existing.debtUsd === 0 && existing.assets.every(a => a.supplied === 0 && a.borrowed === 0));
    const position: Position = { id: saved.positionId, label: existing?.label ?? saved.positionId, marketAddress: existing?.marketAddress, suppliedUsd: closed ? 0 : null, debtUsd: closed ? 0 : null, healthFactor: null, risk: 'no-debt', assets: [], notes: [] };
    const fallback: ProtocolResult = { id: saved.protocol, name: saved.protocol, status: 'error', coverage: '', positions: [] };
    return [{ protocol: protocol ?? fallback, position, network: saved.network, chain, closed }];
  });
}
