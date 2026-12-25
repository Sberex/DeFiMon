import type { ExchangeAccount, ExchangeCoin, ExchangeResult, ExchangeTrade } from '../../src/exchanges.js';
import { equityOf } from '../../src/exchanges.js';
import { differs, dollars, EXCHANGES, factsOf, known, label, num, remember, type Ask } from './client.js';
import type { DollarPrice } from './dollar-coins.js';
/**
 * Nado on Ink. A wallet has cross accounts (`default`, `default_1`, …) and one more account for each isolated trade. Everything is
 * counted in USDT0, with 18 decimals. Results move between a trade's own cash and the coin balance at any time, so only both together count.
 */
const GATEWAY = 'https://gateway.prod.nado.xyz/v1/query', ARCHIVE = 'https://archive.prod.nado.xyz/v1', TICKERS = 'https://archive.prod.nado.xyz/v2/tickers?market=perp', APP = 'https://app.nado.xyz', SETTLES = 'USDT0', DAYS_A_YEAR = 365, notCrypto = new Set(EXCHANGES.notCrypto);
/** Coins of the account by number: the one everything is counted in, Nado's own pool, and USDC. */
const DOLLARS = 0, POOL = 11, USDC = 5, SETTLES_AT = '0x0200c29006150606b650577bbe7b6248f58470c1';
const whole = (x: unknown, what: string) => { const n = num(x); if (!Number.isFinite(n)) throw new Error(`Nado gave no number for ${what}`); return n / 1e18; };
interface Risk { long_weight_maintenance_x18: string; short_weight_maintenance_x18: string }
interface Product { product_id: number; oracle_price_x18: string; risk: Risk }
interface SpotBalance { product_id: number; balance: { amount: string } }
interface PerpBalance { product_id: number; balance: { amount: string; v_quote_balance: string } }
interface Health { health: string }
interface Info { exists?: boolean; healths: Health[]; spot_balances: SpotBalance[]; perp_balances: PerpBalance[]; spot_products: Product[]; perp_products: Product[] }
interface Isolated { subaccount: string; quote_balance: SpotBalance; base_balance: PerpBalance; base_product: Product; healths: Health[] }
interface Account { subaccount: string; subaccount_name: string; isolated: boolean }
interface Event { product_id: number; isolated: boolean; net_entry_unrealized: string; net_funding_unrealized: string }
const total = (all: number[]) => all.reduce((s, x) => s + x, 0);
const weight = (p: Product, held: number) => whole(held < 0 ? p.risk.short_weight_maintenance_x18 : p.risk.long_weight_maintenance_x18, 'a limit');

export function createNado(ask: Ask, dollarPrice: DollarPrice, now: () => number = Date.now) {
  const keep = EXCHANGES.marketsMinutes * 60_000, stale = 3 * keep;
  const query = async <T>(body: unknown) => { const { data } = await ask<{ status: string; data?: T }>(GATEWAY, body); if (!data) throw new Error('Nado gave no data'); return data; };
  const names = remember(keep, async () => new Map(Object.values((await query<{ symbols: Record<string, { product_id: number; symbol: string }> }>({ type: 'symbols' })).symbols).map(s => [s.product_id, label(s.symbol)])), stale, now);
  const rates = remember(keep, async () => { const ids = [...(await names())].filter(([, n]) => n.endsWith('-PERP')).map(([id]) => id), all = await ask<Record<string, { product_id: number; funding_rate_x18: string }>>(ARCHIVE, { funding_rates: { product_ids: ids } }); return new Map(Object.values(all).map(r => [r.product_id, num(r.funding_rate_x18) / 1e18])); }, 0, now);
  const volumes = remember(keep, async () => new Map(Object.values(await ask<Record<string, { product_id: number; quote_volume: number }>>(TICKERS)).map(t => [t.product_id, num(t.quote_volume)])), stale, now);
  /** What every open trade cost and the funding it got since it was opened. */
  const opened = async (subaccount: string) => { const at = Math.floor(now() / 1000), { snapshots } = await ask<{ snapshots: Record<string, Record<string, Event[]>> }>(ARCHIVE, { account_snapshots: { subaccounts: [subaccount], timestamps: [at], active: true } }); return new Map(Object.values(snapshots[subaccount] ?? {}).flat().map(e => [`${e.isolated}:${e.product_id}`, e])); };
  async function month(subaccount: string, price: number): Promise<ExchangeAccount['month']> {
    const all = new Map(await ask<[string, { accountValueHistory: [string, string][]; pnlHistory: [string, string][] }][]>(ARCHIVE, { portfolio: { subaccount } })).get('month'), value = all?.accountValueHistory, made = all?.pnlHistory; if (!value?.length || !made?.length) return null;
    const result = num(made.at(-1)![1]) - num(made[0]![1]), grew = num(value.at(-1)![1]) - num(value[0]![1]); return Number.isFinite(result) && Number.isFinite(grew) ? { days: Math.max(1, Math.min(30, Math.round((num(value.at(-1)![0]) - num(value[0]![0])) / 86_400))), resultUsd: result * price, movedUsd: (grew - result) * price } : null;
  }

  async function account(own: Account, anyIsolated: boolean, price: number, miss: (text: string) => void): Promise<ExchangeAccount | null> {
    const [info, apart] = await Promise.all([query<Info>({ type: 'subaccount_info', subaccount: own.subaccount }), anyIsolated ? query<{ isolated_positions: Isolated[] }>({ type: 'isolated_positions', subaccount: own.subaccount }).then(x => x.isolated_positions) : []]);
    const spotOf = new Map(info.spot_products.map(p => [p.product_id, p])), perpOf = new Map(info.perp_products.map(p => [p.product_id, p])), held = info.spot_balances.map(b => ({ id: b.product_id, n: whole(b.balance.amount, 'a coin') })).filter(b => b.n !== 0), open = info.perp_balances.filter(b => num(b.balance.amount) !== 0 || num(b.balance.v_quote_balance) !== 0);
    if (!held.length && !open.length && !apart.length) return null;
    const [nameOf, volumeOf, eventOf, rateOf] = await Promise.all([names(), open.length || apart.length ? volumes().catch(() => null) : null, open.length || apart.length ? opened(own.subaccount).catch(() => null) : null, open.length || apart.length ? rates().catch(() => null) : null]);
    if ((open.length || apart.length) && !eventOf) miss('Nado did not say what the trades cost. Their result since the opening is missing.');
    const isolatedCash = total(apart.map(p => whole(p.quote_balance.balance.amount, 'the money of a trade'))), dust = total(open.filter(b => num(b.balance.amount) === 0).map(b => whole(b.balance.v_quote_balance, 'closed profit')));

    const coins = held.filter(b => b.id !== DOLLARS).map(({ id, n }): ExchangeCoin => {
      const p = spotOf.get(id), symbol = id === POOL ? 'NLP' : nameOf.get(id) ?? `Coin ${id}`; if (!p) throw new Error(`Nado gave no price for ${symbol}`);
      const unit = whole(p.oracle_price_x18, symbol) * price; return { symbol, address: null, amount: n, priceUsd: unit, valueUsd: n * unit, backs: weight(p, n), stable: id === USDC || id === POOL, ...(id === POOL ? { note: 'Nado’s own pool. It can be taken out 4 days after paying in, for a small fee', waitDays: 4 } : {}) };
    });
    // The money of isolated trades and the profit of closed ones are USDT0 too.
    const main = (held.find(b => b.id === DOLLARS)?.n ?? 0) + isolatedCash + dust; if (main) coins.push({ symbol: SETTLES, address: SETTLES_AT, amount: main, priceUsd: price, valueUsd: main * price, backs: 1, stable: true });
    coins.sort((a, b) => b.valueUsd! - a.valueUsd!);

    const trade = (b: PerpBalance, p: Product | undefined, alone: Isolated | null): ExchangeTrade => {
      const name = nameOf.get(b.product_id) ?? `Market ${b.product_id}`, coin = name.replace(/-PERP$/, ''); if (!p) throw new Error(`Nado gave no price for ${name}`);
      const units = whole(b.balance.amount, name), mark = whole(p.oracle_price_x18, name), side = units < 0 ? 'short' : 'long', size = Math.abs(units), needs = size * mark * Math.abs(1 - weight(p, units)), event = eventOf?.get(`${!!alone}:${b.product_id}`), cost = num(event?.net_entry_unrealized) / 1e18, funding = num(event?.net_funding_unrealized) / 1e18, rate = rateOf?.get(b.product_id), value = units * mark + whole(b.balance.v_quote_balance, name);
      return {
        id: alone ? `${b.product_id}:isolated` : String(b.product_id), market: name, coin, kind: notCrypto.has(coin) ? 'other' : 'crypto', side, size, sizeUsd: size * mark * price, entryPrice: known(cost / units * price), markPrice: mark * price, valueUsd: value * price, isolatedUsd: alone ? (value + whole(alone.quote_balance.balance.amount, name)) * price : null,
        maintenanceUsd: needs * price, closePrice: null, leverage: null, priceUsd: known((units * mark - cost) * price), fundingUsd: known(funding * price), fundingApr: rate !== undefined && Number.isFinite(rate) ? rate * DAYS_A_YEAR * (side === 'long' ? -1 : 1) : null,
        // Nado counts at the price of its oracle, which is the price outside.
        ...(volumeOf ? { facts: factsOf((volumeOf.get(b.product_id) ?? NaN) * price, mark, mark) } : {}),
      };
    };
    const shared = open.filter(b => num(b.balance.amount) !== 0).map(b => trade(b, perpOf.get(b.product_id), null)), trades = [...shared, ...apart.map(x => trade(x.base_balance, x.base_product, x))].sort((a, b) => b.sizeUsd - a.sizeUsd);
    const equityUsd = equityOf({ coins, trades, waitingUsd: 0 }), ownTotalUsd = (whole(info.healths[2]?.health, 'the account') + total(apart.map(x => whole(x.healths[2]?.health, 'an isolated trade')))) * price;
    if (differs(equityUsd, ownTotalUsd)) miss(`Nado counts ${dollars(ownTotalUsd)} for the same account, DeFiMon ${dollars(equityUsd)}.`);
    // Trades that protect each other need less than the sum. Nado's own figure for the whole account says how much less.
    const need = total(shared.map(t => t.maintenanceUsd!)), behind = equityUsd - total(trades.map(t => t.isolatedUsd ?? 0)) - total(coins.map(c => c.valueUsd! * (1 - c.backs))), theirs = behind - whole(info.healths[1]?.health, 'the limit') * price;
    if (need > 0 && Math.abs(theirs - need) > Math.max(1, need / 100)) for (const t of shared) t.maintenanceUsd = t.maintenanceUsd! * Math.max(0, theirs) / need;
    if (!trades.length && Math.abs(equityUsd) < EXCHANGES.smallestUsd) return null;
    const named = own.subaccount_name === 'default' ? null : `Sub-account ${label(own.subaccount_name.replace(/^default_/, ''))}`;
    return { id: own.subaccount.slice(42), name: named, coins, trades, waitingUsd: 0, equityUsd, ownTotalUsd, month: await month(own.subaccount, price).catch(() => null) };
  }

  return async function readNado(address: string): Promise<ExchangeResult> {
    const result: ExchangeResult = { exchange: 'nado', url: APP, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] };
    const miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    const { subaccounts } = await ask<{ subaccounts: Account[] }>(ARCHIVE, { subaccounts: { address, start: 0, limit: 500 } }), cross = subaccounts.filter(s => !s.isolated); if (!cross.length) return result;
    const price = await dollarPrice('USDT'); if (price === null) throw new Error('No dollar price for USDT');
    if (cross.length > EXCHANGES.mostAccounts) miss(`This wallet has ${cross.length} accounts on Nado. Only the first ${EXCHANGES.mostAccounts} are in the total.`);
    const all = await Promise.all(cross.slice(0, EXCHANGES.mostAccounts).map(s => account(s, subaccounts.some(x => x.isolated), price, miss)));
    result.accounts = all.filter(a => a !== null).sort((a, b) => b.equityUsd - a.equityUsd); return result;
  };
}
