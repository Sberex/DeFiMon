import config from '../config/config.json' with { type: 'json' };
/** When the popup about the report is shown (docs/website/market-outlook.md): from the first to the last day (GMT), once in each browser. */
export const OFFER_KEY = 'defimon-report-offer-2027';
/** 20270115 for 15 January 2027. */
const dayNumber = (at: number) => Number(new Date(at).toISOString().slice(0, 10).replace(/-/g, ''));
export function offerIsOn(at = Date.now(), { popupFirstDay, popupLastDay }: { popupFirstDay: number; popupLastDay: number } = config.marketReport) { const day = dayNumber(at); return day >= popupFirstDay && day <= popupLastDay; }
type Kept = Pick<Storage, 'getItem' | 'setItem'>;
/** True too where the browser refuses storage: it could not remember a "no", and would ask on every page. */
export function offerWasSeen(storage: () => Kept = () => window.localStorage) { try { return storage().getItem(OFFER_KEY) !== null; } catch { return true; } }
export function rememberOffer(storage: () => Kept = () => window.localStorage) { try { storage().setItem(OFFER_KEY, 'seen'); } catch { /* Not shown in such a browser. */ } }
