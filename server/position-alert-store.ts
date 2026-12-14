import type { PositionObservation } from './position-alert-tracker.js';
import { publishTrackerFiles, type TrackerPublishOptions } from './liquidity-alert-store.js';
import { advancePositionAlerts, parsePositionAlertState, parsePositionNotifications } from './position-alert-tracker.js';
export const POSITION_STATE_PATH = 'analysis/position-alert-state.json';
export const POSITION_NOTIFICATIONS_PATH = 'analysis/position-alert-notifications.json';
export function publishPositionObservations(observations: PositionObservation[], runAt: string, options: TrackerPublishOptions) {
  return publishTrackerFiles(runAt, options, { statePath: POSITION_STATE_PATH, notificationsPath: POSITION_NOTIFICATIONS_PATH, label: 'position alerts', transition: (history, state, notifications) => advancePositionAlerts(history, parsePositionAlertState(state), parsePositionNotifications(notifications), observations, runAt, options.eventName) });
}
