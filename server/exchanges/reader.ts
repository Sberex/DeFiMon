import { exchangeNames, type ExchangeId, type ExchangeResult } from '../../src/exchanges.js';
import { makeClient } from '../rpc.js';
import { createAlp, withAlp } from './alp.js';
import { createArcus } from './arcus.js';
import { createAster } from './aster.js';
import { createBoros } from './boros.js';
import { createAsk, EXCHANGES } from './client.js';
import { dollarPrices } from './dollar-coins.js';
import { createGains } from './gains.js';
import { createGmx } from './gmx.js';
import { createLighter } from './lighter.js';
import { createNado } from './nado.js';
import { createOstium } from './ostium.js';
import { createPolymarket } from './polymarket.js';
import { createRisex } from './risex.js';
import { createVeranta } from './veranta.js';
/** Every exchange whose switch is on (config/config.json, exchanges.ask). An exchange that is off never sees an address. */
export type ReadExchange = (address: string) => Promise<ExchangeResult>;
export type ExchangeReaders = Partial<Record<ExchangeId, ReadExchange>>;
const ask = createAsk(), switches = EXCHANGES.ask;
export const exchangeReaders: ExchangeReaders = {
  ...(switches.lighter ? { lighter: createLighter('lighter', ask, dollarPrices) } : {}), ...(switches.lighterRobinhood ? { 'lighter-robinhood': createLighter('lighter-robinhood', ask, dollarPrices) } : {}),
  ...(switches.boros ? { boros: createBoros(ask) } : {}), ...(switches.veranta ? { veranta: createVeranta(() => makeClient('base'), dollarPrices) } : {}),
  ...(switches.gmx ? { gmx: createGmx(ask, network => makeClient(network)) } : {}),
  ...(switches.aster ? { aster: withAlp(createAster(ask, dollarPrices), createAlp(() => makeClient('bsc'))) } : {}), ...(switches.arcus ? { arcus: createArcus(ask, dollarPrices, () => makeClient('robinhood')) } : {}),
  ...(switches.risex ? { risex: createRisex(ask, dollarPrices) } : {}), ...(switches.nado ? { nado: createNado(ask, dollarPrices) } : {}), ...(switches.polymarket ? { polymarket: createPolymarket(ask, dollarPrices) } : {}),
  ...(switches.gains ? { gains: createGains(network => makeClient(network)) } : {}), ...(switches.ostium ? { ostium: createOstium(() => makeClient('arbitrum'), dollarPrices) } : {}),
};
const urls: Record<ExchangeId, string> = { lighter: 'https://app.lighter.xyz', 'lighter-robinhood': 'https://rh.lighter.xyz', aster: 'https://www.asterdex.com', arcus: 'https://arcus.xyz', gmx: 'https://app.gmx.io', boros: 'https://boros.pendle.finance', veranta: 'https://www.veranta.xyz',
  risex: 'https://app.rise.trade', nado: 'https://app.nado.xyz', polymarket: 'https://polymarket.com/perps', gains: 'https://gains.trade/vault', ostium: 'https://app.ostium.com/vault' };
/**
 * Asked at the same time. One that fails or takes too long becomes a named gap and holds up nothing: `meanwhile` is the rest of the
 * wallet check, and an exchange may take as long as that does. Exchanges without an account are left out.
 */
export function createExchangesReader(readers: ExchangeReaders = exchangeReaders, giveUpMs = EXCHANGES.giveUpSeconds * 1000) {
  return async (address: string, meanwhile?: Promise<unknown>): Promise<ExchangeResult[]> => {
    const all = await Promise.all((Object.entries(readers) as [ExchangeId, ReadExchange][]).map(async ([id, read]): Promise<ExchangeResult> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { return await Promise.race([read(address.toLowerCase()), new Promise<never>((_, reject) => { timer = setTimeout(() => void Promise.resolve(meanwhile).catch(() => {}).then(() => reject(new Error('Too slow'))), giveUpMs); })]); }
      catch (error) { console.warn(`${exchangeNames[id]} could not be read:`, error instanceof Error ? error.message.slice(0, 120) : 'unknown'); return { exchange: id, url: urls[id], status: 'error', updatedAt: new Date().toISOString(), warnings: [`${exchangeNames[id]} did not answer. What the wallet has there is not in the total.`], accounts: [], shares: [] }; }
      finally { clearTimeout(timer); }
    }));
    return all.filter(r => r.status === 'error' || r.warnings.length || r.accounts.length || r.shares.length);
  };
}
export const readExchanges = createExchangesReader();
