import type { FreeMoneyAlert } from '../../server/free-money';
import type { PositionNotification } from '../../server/position-alert-tracker';
import type { TelegramSnapshot } from '../../server/telegram-alerts';
import { defaultAlertRules } from '../../src/alert-rules';
export const at = (minutes: number) => new Date(Date.parse('2026-11-23T15:00:00.000Z') + minutes * 60000).toISOString();
const wallet = '0x1111111111111111111111111111111111111111', market = '0x2222222222222222222222222222222222222222';
const common = { address: wallet, network: 'ethereum' as const, protocol: 'morpho', positionId: 'market-one', timestamp: at(1) };
export const freeMoney: FreeMoneyAlert = { ...common, id: 'a'.repeat(64), type: 'free-money', kind: 'fell', text: 'Free money in your market fell by 50% or more' };
export const earns: PositionNotification = { ...common, id: 'b'.repeat(64), type: 'position-apr-below', marketLabel: 'USDC market', marketAddress: market, thresholdPercent: 0, healthFactorThreshold: null, supplyApr: 0.05, borrowApr: 0.06, healthFactor: 1.4, positionApr: -0.02, suppliedUsd: 100_000, debtUsd: 80_000, netValueUsd: 20_000, monthlyNplUsd: -33.3, previousCheckedAt: at(0), blockNumber: '100', average: { apr: -0.0321, usdPerDay: -1.76 } };
export function snapshot(): TelegramSnapshot { return { state: { version: 1, enabledAt: at(0), deliveries: [] }, history: { version: 1, wallets: [{ address: wallet, lastCheckedAt: at(0), manualLiquidationPrices: [], alerts: [{ network: 'ethereum', protocol: 'morpho', positionId: 'market-one', updatedAt: at(0), rules: { ...defaultAlertRules(), newLiquidityAdded: true, positionAprBelow: { enabled: true, thresholdPercent: 0 } } }] }] }, notifications: [structuredClone(freeMoney), structuredClone(earns)] }; }
