import { createHash } from 'node:crypto';
import config from '../../config/config.json' with { type: 'json' };
import type { RyskPosition, RyskNetwork } from '../../src/rysk.js';
import { networkExplorers, networkNames } from '../../src/networks.js';
const cfg = config.rysk;
export interface RyskAlert {
  id: string;
  protocol: 'rysk';
  type: 'rysk';
  network: RyskNetwork;
  address: string;
  positionId: string;
  timestamp: string;
  text: string;
}
interface Watch {
  since: string;
  last?: string;
  side?: number;
  near?: boolean;
  unavailable?: boolean;
  streak?: number;
  seen: string[];
  settled?: boolean;
}
export interface RyskStore {
  watches: Record<string, Watch>;
  notifications: RyskAlert[];
}
export function observe(
  store: RyskStore,
  positionId: string,
  since: string,
  timestamp: string,
  p?: RyskPosition,
  preferences?: { proximityPercent?: number; overdueHours?: number },
) {
  const proximity = preferences?.proximityPercent ?? config.rysk.proximityPercent;
  const overdue = preferences?.overdueHours ?? config.rysk.overdueHours;
  const [chain, address, vault, series] = positionId.split(':'),
    network = chain as RyskNetwork;
  let w = store.watches[positionId];
  if (!w || w.since !== since) w = store.watches[positionId] = { since, seen: [] };
  if (w.settled || (w.last && timestamp <= w.last)) return;
  const first = !w.last;
  w.last = timestamp;
  const now = Date.parse(timestamp) / 1000;
  const emit = (key: string, description: string, silent = false) => {
    if (w.seen.includes(key)) return;
    w.seen.push(key);
    if (silent) return;
    const link =
      networkExplorers[networkNames[network]] + (p?.settlementTx ? '/tx/' + p.settlementTx : '/address/' + series);
    const text = [
      'Rysk V12 · ' + networkNames[network] + ' · Vault ' + vault,
      description,
      address,
      p
        ? `${p.underlying.symbol} ${p.put ? 'put' : 'call'} · Strike ${p.strike} ${p.strikeAsset.symbol} · Spot USD ${p.underlying.priceUsd ?? 'unknown'} · Expiry ${new Date(p.expiry * 1000).toISOString()}`
        : '',
      new Date(timestamp).toLocaleString('en-GB', { timeZone: 'Europe/Kyiv' }) + ' Kyiv',
      link,
    ].join('\n');
    store.notifications.push({
      id: createHash('sha256')
        .update(JSON.stringify(['rysk', positionId, since, key]))
        .digest('hex'),
      positionId,
      type: 'rysk',
      protocol: 'rysk',
      network,
      address,
      timestamp,
      text,
    });
  };
  const valid =
    p &&
    p.state !== 'unknown' &&
    (p.state !== 'active' || (p.underlying.priceUsd !== null && p.strikeUsd !== null));
  w.streak = valid ? Math.max(0, w.streak ?? 0) + 1 : Math.min(0, w.streak ?? 0) - 1;
  if (w.streak <= -2 && !w.unavailable) {
    w.unavailable = true;
    emit('lost/' + timestamp, 'Position or price data unavailable');
  }
  if (w.streak >= 2 && w.unavailable) {
    w.unavailable = false;
    emit('restored/' + timestamp, 'Position data restored');
  }
  if (!p || p.state === 'unknown') return;
  if (p.state === 'settled' && p.settlementTx) {
    emit(p.settlementTx, 'Settled · ' + p.proceeds.map((x) => x.amount + ' ' + x.token.symbol).join(', '), first);
    w.settled = true;
    return;
  }
  // Settled, but the payout transaction is not found yet: the next check tells it with the amounts.
  if (p.state === 'settled') return;
  if (p.state === 'partial') emit('partial/' + p.quantityRaw, 'Partial settlement');
  const hours = (p.expiry - now) / 3600;
  if (hours <= 0) {
    emit('pending', 'Expired · awaiting settlement');
    if (hours <= -overdue) emit('overdue', 'Still pending after ' + overdue + ' h');
    if (p.finalUsd !== null) emit('final', 'Final underlying oracle USD ' + p.finalUsd);
    return;
  }
  const threshold = cfg.expiryHours.filter((h) => hours <= h).sort((a, b) => a - b)[0];
  if (threshold) emit('expiry/' + threshold, 'Expiry within ' + threshold + ' h');
  if (!valid || !p.strikeUsd || p.underlying.priceUsd === null) return;
  const delta = 100 * (p.underlying.priceUsd / p.strikeUsd - 1);
  if (Math.abs(delta) > cfg.hysteresisPercent) {
    const side = Math.sign(delta);
    if (w.side && w.side !== side)
      emit('cross/' + timestamp, 'Indicative spot crossed ' + (side > 0 ? 'above' : 'below') + ' strike');
    w.side = side;
  }
  if (proximity > 0 && Math.abs(delta) <= proximity && !w.near) {
    w.near = true;
    emit('near/' + timestamp, 'Within ' + proximity + '% of strike');
  }
  if (Math.abs(delta) > proximity + cfg.hysteresisPercent) w.near = false;
}
