import { describe, expect, it } from 'vitest';
import { coinFindings, positionHealth } from '../src/health.js';
import { readExit, type Exit, type ExitCoin, type Redemption, type Sale } from '../src/exits.js';
import type { LoanRateModel } from '../src/loan-rate.js';
import { coinFacts, type Piece } from '../src/losses.js';
// Manifest, section Risk: Healthy, Weakened, Impaired, Can't be checked.
const USD3 = '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc', OTHER = '0x3000000000000000000000000000000000000003', POOL = '0x5000000000000000000000000000000000000005';
const coin = (more: Partial<ExitCoin> = {}): ExitCoin => ({ network: 'ethereum', token: USD3, symbol: 'USD3', amount: 100_000, inVault: false, usd: 100_000, holders: [], ...more });
const exit = (redemption: Redemption, sale: Sale, more: Partial<ExitCoin> = {}): Exit => { const c = coin(more); return readExit(c, { network: c.network, token: c.token, checkedAt: '', redemption, sale }); };
const untested: Redemption = { state: 'unknown', amount: null }, fair: Sale = { state: 'quoted', usd: 99_900, fair: true };
const piece = (more: Partial<Piece> = {}): Piece => ({ id: 'p', chain: 'Ethereum', protocol: 'Morpho', label: 'USD3 / USDC', kind: 'loan', tokens: [USD3], coins: [{ ...coinFacts('Ethereum', USD3, 'USD3'), symbol: 'USD3', usd: 100_000, limit: 0.9 }], owed: [], owned: 100_000, debt: 80_000, own: 20_000, healthFactor: 1.125, saleCost: 0.05, earns: 7_000, costs: 4_800, loans: [{ coin: 'USDC', coins: 80_000, price: 1, rate: 0.06, model: pool(0.6) }], ...more });
/** A pool that charges this much once it is full. */
const pool = (full: number): LoanRateModel => ({ model: 'lines', pool: 'usdc', borrowed: 800, supplied: 1000, today: 0.06, curve: [{ to: 0.9, a: 0.06 }, { a: full }] });
const held = { kind: 'wallet', protocol: null, label: 'USD3', debt: 0, own: 100_000, healthFactor: null, earns: null, costs: null } as const;

describe('what is wrong with a coin', () => {
  it('nothing, when it sells near its value', () => expect(coinFindings(exit(untested, fair))).toEqual([]));
  it('is impaired when its vault pays almost nothing, whatever it sells for', () => {
    expect(coinFindings(exit({ state: 'part', amount: 8 }, fair))[0]).toMatchObject({ state: 'impaired', issuer: true, reason: 'Withdrawals of USD3 are closed: its vault pays almost nothing today' });
    expect(coinFindings(exit({ state: 'closed', amount: 0 }, fair))[0]!.state).toBe('impaired');
    // A planned wait is how the coin works, and half is not nothing.
    expect(coinFindings(exit({ state: 'wait', amount: 100_000, days: 7 }, fair))).toEqual([]); expect(coinFindings(exit({ state: 'part', amount: 50_000 }, fair))).toEqual([]);
  });
  it('is weakened when even a small sale brings less, but a single price never makes it impaired', () => {
    const at = (price: number) => coinFindings(exit(untested, { state: 'quoted', usd: 60_000, price }));
    expect(at(0.98)).toEqual([{ state: 'weakened', reason: 'USD3 sells 2.0% under the value DeFiMon counts' }]); expect(at(0.8)[0]!.state).toBe('weakened'); expect(at(0.995)).toEqual([]);
    // A small sale that loses 99% shows a missing market, not a price.
    expect(at(0.01)).toEqual([]);
  });
  it('says when it is hard to sell, has no buyer, or could not be read', () => {
    expect(coinFindings(exit(untested, { state: 'quoted', usd: 5_000 }))[0]!.reason).toBe('USD3 is hard to sell: all of it at once brings 5.0% of its value');
    expect(coinFindings(exit(untested, { state: 'none', usd: null }))[0]).toMatchObject({ state: 'weakened', reason: 'No buyer was found for USD3' });
    expect(coinFindings(exit(untested, { state: 'unknown', usd: null }))[0]!.state).toBe('unknown'); expect(coinFindings(readExit(coin(), null))[0]!.state).toBe('unknown');
  });
});
describe('the health of a position', () => {
  const closed = exit({ state: 'closed', amount: 0 }, { state: 'quoted', usd: 40_000 });
  it('takes the worst finding, keeps the others, and counts impaired coins at what they sell for', () => {
    const [h] = positionHealth([piece()], [closed]); expect(h).toMatchObject({ state: 'impaired', atSale: 0 }); expect(h!.reasons[0]).toContain('closed');
    expect(positionHealth([piece(held)], [closed])[0]!.atSale).toBe(40_000);
  });
  it('an issuer that stops paying reaches the coin inside a pool share too', () => {
    const lp = piece({ ...held, protocol: 'Pendle', kind: 'pool', label: 'LP USD3', tokens: [POOL] }), pool = exit(untested, { state: 'quoted', usd: 95_000 }, { token: POOL, symbol: 'LP USD3' });
    const [h] = positionHealth([lp], [closed, pool]); expect(h!.state).toBe('impaired'); expect(h!.atSale).toBe(95_000);
  });
  it('a loan that interest would soon close is weakened, also before the ways out are known', () => {
    const near = piece({ healthFactor: 1.01 }); expect(positionHealth([near], null)[0]!.reasons[0]).toBe('If its pool fills up and stays full, interest alone leads to a forced sale after 6 days'); expect(positionHealth([near], null)[0]).toMatchObject({ state: 'weakened' });
    expect(positionHealth([piece({ healthFactor: 0.99 })], null)[0]!.state).toBe('impaired');
    expect(positionHealth([piece({ ...held, unpaid: { part: 0.021 } })], null)[0]).toMatchObject({ state: 'impaired', reasons: ['The borrowers can pay back only 2.1% of this deposit'] });
  });
  it('an unreadable pool matters only where the cushion is thin', () => {
    const blind = (healthFactor: number) => positionHealth([piece({ healthFactor, loans: [{ coin: 'USDC', coins: 80_000, price: 1, rate: 0.06, model: null }] })], [exit(untested, fair)])[0]!;
    expect(blind(1.1)).toMatchObject({ state: 'unknown', reasons: ['How its loan rate rises when its pool fills up could not be read'] }); expect(blind(1.2).state).toBe('healthy');
  });
  it('a deposit is weakened when its pool could pay out less than half of it today', () => {
    const deposit = (free: number | null) => positionHealth([piece({ ...held, protocol: 'Aave v3', kind: 'deposit' as Piece['kind'], coins: [{ ...coinFacts('Ethereum', USD3, 'USD3'), symbol: 'USD3', usd: 100_000, limit: 0, free }] })], [exit(untested, fair)])[0]!;
    expect(deposit(4_000)).toMatchObject({ state: 'weakened', reasons: ['Almost all of its lending pool is lent out: 4.0% of the deposit could be taken out today'] }); expect(deposit(60_000).state).toBe('healthy'); expect(deposit(null).state).toBe('healthy');
  });
  it('is never healthy when something was not read, and a danger already found stays visible', () => {
    expect(positionHealth([piece({ ...held, tokens: [OTHER] })], [])[0]).toMatchObject({ state: 'unknown', reasons: ['Its way out was not tested'] });
    expect(positionHealth([piece({ healthFactor: null })], [exit(untested, fair)])[0]!.state).toBe('unknown');
    const both = positionHealth([piece({ healthFactor: 1.01 })], [exit(untested, { state: 'unknown', usd: null })])[0]!; expect(both.state).toBe('weakened'); expect(both.reasons.at(-1)).toContain('could not be read');
    expect(positionHealth([piece(held)], [exit(untested, fair)])[0]).toMatchObject({ state: 'healthy', reasons: [], atSale: 100_000 });
  });
});
