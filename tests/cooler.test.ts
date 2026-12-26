import { describe, expect, it } from 'vitest';
import type { Address } from 'viem';
import { readCooler } from '../server/adapters/cooler';
import { positionDetails } from '../server/chatgpt/positions';
import { COOLER } from '../server/deployments/cooler';
import { createMonthRates } from '../server/month-rates';
import { withOutlook } from '../server/risk-outlook';
import { applyPeggedRisk } from '../server/risk';
import type { ChainClient } from '../server/rpc';
import { applyProtocolUsdPrices } from '../server/usd-valuation';
import { riskLimits } from '../src/app-config';
import { REACT_DAYS, limitsText, raisedText } from '../src/risk-outlook';
import { afterFall, forcedSaleAt, loanRoom, pieces, untested } from '../src/losses';
import { steppable } from '../src/planned-step';
import { portfolioTotals } from '../src/portfolio-totals';
import { overviewProtocols } from '../src/risk-assessment';
import { roomOf } from '../src/simple-view';
import { daysToLimit, debtLimitText } from '../src/treasury-loan';
import type { Portfolio, Position } from '../src/types';

const wallet = `0x${'1'.repeat(40)}` as Address, GOHM = `0x${'2'.repeat(40)}` as Address, USDS = `0x${'3'.repeat(40)}` as Address, RATE = 0.005, wad = (n: number) => BigInt(Math.round(n * 1e9)) * 10n ** 9n;
/** 10 gOHM at $4,000. Olympus lets each carry $3,000 of debt. */
async function read(owed: number, { held = 10, price = 4_000 as number | null, limit = 3_000, paused = false } = {}): Promise<Position | undefined> {
  const client = { multicall: async ({ contracts }: { contracts: { address: string; functionName: string }[] }) => contracts.map(c => {
    expect(c.address).toBe(COOLER);
    return c.functionName === 'accountPosition' ? { collateral: wad(held), currentDebt: wad(owed), maxOriginationDebtAmount: wad(held * limit * 0.99), liquidationDebtAmount: wad(held * limit), healthFactor: owed ? wad(held * limit / owed) : 2n ** 256n - 1n, currentLtv: 0n, totalDelegated: 0n, numDelegateAddresses: 0n, maxDelegateAddresses: 10n }
      : c.functionName === 'interestRateWad' ? wad(RATE) : c.functionName === 'liquidationsPaused' ? paused : c.functionName === 'collateralToken' ? GOHM : USDS;
  }) } as unknown as ChainClient;
  const quotes = new Map([[USDS, { priceUsd: 1, source: {} }], ...(price === null ? [] : [[GOHM, { priceUsd: price, source: {} }] as const])]) as never;
  const priced = await applyProtocolUsdPrices([await readCooler(client, wallet, 1n, 'ethereum')], 'ethereum', undefined, async () => new Map(), async () => quotes);
  // No past price is asked for: none of them can close this loan.
  return (await withOutlook(priced, 'ethereum', async () => { throw new Error('asked for past prices'); }))[0]!.positions[0];
}
const portfolio = (positions: Position[]): Portfolio => ({ address: wallet, chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: [{ id: 'cooler', name: 'Cooler Loans', status: 'ok', coverage: '', positions }] });
const piece = (p: Position) => pieces(portfolio([p]))[0]!;

describe('a loan from the Olympus treasury', () => {
  it('has the lender’s health factor and no High risk for being close to a limit that only time reaches (acceptance test 14)', async () => {
    const p = (await read(29_700))!;
    expect(p).toMatchObject({ suppliedUsd: 40_000, debtUsd: 29_700, collateralValueUsd: 40_000, risk: 'lower', marketAddress: COOLER }); expect(p.healthFactor).toBeCloseTo(1.0101, 4); expect(p.marketHealth).toBeUndefined();
    // ln(30,000 ÷ 29,700) ÷ 0.5% a year is two years.
    expect(p.riskOutlook!.interestDays).toBeCloseTo(733.7, 1); expect(p.riskOutlook!.past).toBeUndefined();
    expect(debtLimitText(p)).toBe('This loan is closed when you owe more than 30,000 USDS. You owe 29,700 now. Interest alone gets there in 2.0 years. The price of gOHM plays no part, so a fall of it closes nothing. When it is closed, you lose all 10 gOHM and owe nothing any more.');
  });
  it('gets a stricter label only when interest is close to the limit, and is Liquidatable over it', async () => {
    const at = (days: number) => 30_000 * Math.exp(-RATE * days / 365), near = (await read(at(REACT_DAYS - 1)))!, soon = (await read(at(riskLimits.watchInterestDays - 1)))!;
    expect(near.risk).toBe('high'); expect(raisedText(near)).toContain('Interest alone closes this loan in'); expect(soon.risk).toBe('watch'); expect((await read(at(riskLimits.watchInterestDays + 1)))!.risk).toBe('lower');
    const over = (await read(30_001))!; expect(over.risk).toBe('liquidatable'); expect(debtLimitText(over)).toContain('Anybody may close it now'); expect(daysToLimit(over.debtLimit!)).toBe(0);
    expect(limitsText(over)).toContain(`High risk at ${REACT_DAYS} days`); expect(limitsText(over)).not.toContain('below health factor');
  });
  it('is not closed by a price, and a forced sale takes everything behind it', async () => {
    const p = piece((await read(29_700))!), half = afterFall(p, (_, owed) => owed ? 0 : 0.5);
    expect(forcedSaleAt([p], () => true)).toBeNull(); expect(untested(p)).toBe(false); expect(roomOf(p)).toBeNull(); expect(steppable(p)).toBe(false);
    // Under the debt the owner can walk away, so no more than the own $10,300 is lost, and to prices only.
    expect(half).toMatchObject({ prices: 10_300, sales: 0, forcedSale: false }); expect(half.healthFactor).toBeCloseTo(1.0101, 4);
    expect(afterFall(piece((await read(30_001))!), () => 0)).toMatchObject({ prices: 0, sales: 40_000 - 30_001, forcedSale: true });
    expect(loanRoom(p).days).toBeCloseTo(733.7, 0);
  });
  it('counts as zero when the gOHM is worth less than the debt', async () => {
    const p = (await read(29_700, { price: 2_500 }))!; expect(p.suppliedUsd).toBe(25_000);
    expect(portfolioTotals({ ...portfolio([p]), protocols: overviewProtocols(portfolio([p]).protocols) }, null).netPortfolioValue).toBe(0);
  });
  it('is never called pegged, says when closing is paused, and leaves an unknown price unknown', async () => {
    const p = (await read(29_700, { paused: true }))!; expect(applyPeggedRisk(p, 'ethereum')).toBe(p); expect(p.notes.join(' ')).toContain('paused');
    expect((await read(29_700, { price: null }))!).toMatchObject({ suppliedUsd: null, debtUsd: 29_700, risk: 'lower' });
  });
  it('shows gOHM without a loan, and nothing for a wallet that isn’t there', async () => {
    const idle = (await read(0))!; expect(idle).toMatchObject({ debtUsd: 0, suppliedUsd: 40_000, risk: 'no-debt', healthFactor: null }); expect(idle.debtLimit).toBeUndefined(); expect(idle.assets).toHaveLength(1);
    expect(await read(0, { held: 0 })).toBeUndefined();
  });
  it('tells the plugins that no price fall closes it', async () => {
    const told = positionDetails((await read(29_700))!);
    expect(told).toMatchObject({ riskLabel: 'Lower risk', riskBands: null, riskThresholds: null, fallToLiquidationPercent: null, closedByDebtLimit: { limit: 30_000, owed: 29_700, coin: 'USDS' }, interestAloneClosesInDays: 733 });
  });
  it('knows what the loan cost over the last 30 days from the contract’s own counter', async () => {
    const block = (number: number, value: number) => ({ number: BigInt(number), timestamp: BigInt(number), value }), start = block(1_000_000, 1), end = block(1_000_000 + 30 * 86_400, Math.exp(RATE * 30 / 365));
    const client = { readContract: async ({ functionName, blockNumber }: { functionName: string; blockNumber: bigint }) => { expect(functionName).toBe('globalState'); return [0n, BigInt(Math.round((blockNumber === start.number ? start : end).value * 1e15)) * 10n ** 12n]; } };
    expect(await createMonthRates(async () => ({ client, start, end }) as never)('ethereum', { kind: 'cooler', contract: COOLER })).toBeCloseTo(RATE, 9);
  });
});
