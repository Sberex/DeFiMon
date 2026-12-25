import { expect, it } from 'vitest';
import { betterAlternatives, betterOf, groupByFit, comparisonTargets, type MarketAlternative, type MarketSearch } from '../src/market-comparison';
import { fluidPool, linesThrough, v4Pool, type LoanRateModel } from '../src/loan-rate';
import { recommendationPositions } from '../src/recommendations';
import { correspondingTokens } from '../server/market-tokens';
import { example } from '../src/example';
const position = () => {
  const p = recommendationPositions(structuredClone(example).protocols)[0];
  p.market = '0x1111111111111111111111111111111111111111';
  p.rows[0].supplied!.address = '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0';
  p.rows[0].borrowed!.address = '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f';
  // Its collateral earns nothing at the lender, as in most tests below, so only the loan decides.
  p.rows[0].supplied!.supplyRate = { apr: 0, note: '' }; p.rows[0].supplied!.merklSupplyRate = undefined;
  return p;
};
const candidate = (targetId: string, changes: Partial<MarketAlternative> = {}): MarketAlternative => ({ targetId, protocol: 'Morpho', network: 'arbitrum', market: '0x2222222222222222222222222222222222222222', label: 'Test market', supplyApr: 0, borrowApr: .03, lltv: .8, block: '100', url: 'https://app.morpho.org/', note: '', ...changes });
const search = (alternatives: MarketAlternative[]): MarketSearch => ({ checkedAt: '', coverage: [], alternatives });
/** A pool that is 80% lent at 3%. Up to 90% the rate rises to 3.4%, from there to 60%. The wallet owes `owed` GHO at 5.5%. */
const pool = (supplied: number, name = 'pool'): LoanRateModel => ({ model: 'lines', pool: name, borrowed: supplied * .8, supplied, today: .03, curve: linesThrough([[0, 0], [.8, .03], [.9, .034], [1, .6]]) });
const owing = (owed: number) => { const p = position(); p.rows[0].borrowed!.borrowed = owed; return { p, id: comparisonTargets([p])[0].id }; };
const gho = (amount: number) => ({ amount, symbol: 'GHO', token: 'matched-debt-token', note: '' });
it('compares the rate with the loan in it, and sets aside markets that the loan itself makes dearer', () => {
  const { p, id } = owing(1000), all = betterAlternatives(p, 0, search([
    candidate(id, { market: 'deep', loanRate: pool(100_000), liquidity: gho(20_000) }), candidate(id, { market: 'shallow', borrowApr: .01, loanRate: { ...pool(6000), today: .03 }, liquidity: gho(1200) }),
    candidate(id, { market: 'exact', loanRate: pool(10_000), liquidity: gho(1000) }), candidate(id, { market: 'small', loanRate: pool(4995), liquidity: gho(999) }), candidate(id, { market: 'unread', liquidity: gho(5000) }),
  ])), { visible, dearer, insufficient } = groupByFit(all);
  expect(visible.map(c => c.market)).toEqual(['deep', 'unread', 'exact']); expect(dearer.map(c => c.market)).toEqual(['shallow']); expect(insufficient.map(c => c.market)).toEqual(['small']);
  const deep = visible[0]; expect(deep.cost).toMatchObject({ now: .03, useNow: .8, useAfter: .81 }); expect(deep.comparedApr).toBeCloseTo(.0304, 12); expect(deep.difference).toBeCloseTo(.055 - .0304, 12);
  // No model: today's rate stays in the comparison, but the rate after the loan is said to be unknown.
  expect(visible[1]).toMatchObject({ comparedApr: .03, cost: { now: .03, after: null }, cheaperUpTo: null });
  // Cheaper for a part: the loan can fill the shallow market until its rate reaches the present one.
  const { cost, cheaperUpTo } = dearer[0]; expect(cost!.after!).toBeGreaterThan(.055); expect(cheaperUpTo!).toBeGreaterThan(600); expect(cheaperUpTo!).toBeLessThan(1000);
  expect(insufficient[0].cheaperUpTo!).toBeLessThan(999);
});
it('never takes unknown liquidity for zero, and keeps a market that has exactly enough', () => {
  const { p, id } = owing(1000), fit = (amount?: number) => betterAlternatives(p, 0, search([candidate(id, { liquidity: amount === undefined ? null : gho(amount) })]))[0].fit;
  expect([2000, 1000, 999, 0, undefined, NaN, -1].map(fit)).toEqual(['whole', 'whole', 'short', 'short', 'whole', 'whole', 'whole']);
});
it('moving a loan inside one shared pool leaves the rate of the pool as it is', () => {
  const { p, id } = owing(1000), token = p.rows[0].borrowed!.address;
  p.protocol = 'Fluid'; p.protocolId = 'fluid';
  const [fluid] = betterAlternatives(p, 0, search([candidate(id, { protocol: 'Fluid', network: 'ethereum', loanRate: pool(6000, fluidPool('ethereum', token)) })]));
  expect(fluid).toMatchObject({ fit: 'whole', comparedApr: .03, cost: { samePool: true, after: .03 }, cheaperUpTo: 1000 });
  expect(betterAlternatives(p, 0, search([candidate(id, { protocol: 'Fluid', network: 'base', loanRate: pool(6000, fluidPool('base', token)) })]))[0].cost!.samePool).toBe(false);
  p.protocol = 'Aave v4'; p.protocolId = 'aave-v4'; p.rows[0].borrowed!.v4Reserves = [{ hub: '0xHub', assetId: '2', supplied: 0, borrowed: 1000 }];
  expect(betterAlternatives(p, 0, search([candidate(id, { protocol: 'Aave v4', network: 'ethereum', loanRate: pool(6000, v4Pool('ethereum', '0xhub', 2)) })]))[0].cost).toMatchObject({ samePool: true, after: .03 });
});
it('matches the user-configured cross-network addresses, including USDT0, while excluding unlisted assets', () => {
  expect(correspondingTokens('0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', 'ethereum', 'arbitrum')).toEqual(['0x5979d7b546e38e414f7e9822514be443a4800529']);
  expect(correspondingTokens('0x0000000000000000000000000000000000001234', 'ethereum', 'arbitrum')).toEqual([]);
  expect(correspondingTokens('0xdac17f958d2ee523a2206206994597c13d831ec7', 'ethereum', 'plasma')).toEqual(['0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb']);
});
it('ranks strictly lower borrowing rates for the requested pair, excluding equal, unknown and current markets', () => {
  const p = position(), id = comparisonTargets([p])[0].id;
  const result = betterAlternatives(p, 0, search([
    candidate(id), candidate(id, { market: 'other', borrowApr: .02 }), candidate(id, { market: 'equal', borrowApr: .055 }),
    candidate(id, { protocol: p.protocol, network: 'ethereum', market: p.market!, borrowApr: .01 }), candidate('wrong-pair', { borrowApr: .001 }), candidate(id, { market: 'unknown', borrowApr: null }),
  ]));
  expect(result.map(c => c.comparedApr)).toEqual([.02, .03]);
  expect(result[0].difference).toBeCloseTo(.035);
});
it('uses current net Merkl borrowing costs rather than overstating savings against the base rate', () => {
  const p = position(); p.rows[0].borrowed!.merklBorrowRate = { apr: .03, note: '', components: [] };
  const id = comparisonTargets([p])[0].id;
  expect(betterAlternatives(p, 0, search([candidate(id)]) )).toEqual([]);
  expect(betterAlternatives(p, 0, search([candidate(id, { borrowApr: -.01 })]))[0].difference).toBeCloseTo(.035);
});
it('compares supply alternatives with intrinsic yield once and current Merkl rewards, without double counting', () => {
  const p = position(); p.rows[0].borrowed = undefined; p.vault = true;
  p.rows[0].supplied!.supplyRate = { apr: .03, note: '' };
  p.rows[0].supplied!.intrinsicSupplyRate = { apr: .07, note: '', source: { chain: 'Ethereum', oracle: 'feed' } };
  p.rows[0].supplied!.merklSupplyRate = { apr: .01, note: '', components: [] };
  const id = comparisonTargets([p])[0].id;
  const result = betterAlternatives(p, 0, search([candidate(id, { supplyApr: .05, borrowApr: null })]));
  expect(result[0].comparedApr).toBeCloseTo(.12); expect(result[0].difference).toBeCloseTo(.01);
  p.rows[0].supplied!.intrinsicSupplyRate.apr = null;
  expect(betterAlternatives(p, 0, search([candidate(id, { supplyApr: .5, borrowApr: null })]))).toEqual([]);
});
it('does not construct an unverified token target or rank against an unknown current rate', () => {
  const p = position(); p.rows[0].supplied!.address = '';
  expect(comparisonTargets([p])).toEqual([]);
  p.rows[0].borrowed!.borrowRate = undefined;
  expect(betterAlternatives(p, 0, search([candidate(`${p.key}:0`)]))).toEqual([]);
});
it('distinguishes Aave v4 hub routes within one Spoke and excludes only the held route', () => {
  const p = position(); p.protocol = 'Aave v4'; p.protocolId = 'aave-v4';
  p.rows[0].supplied!.v4Reserves = [{ hub: 'hub', assetId: '1', supplied: 10, borrowed: 0 }];
  p.rows[0].borrowed!.v4Reserves = [{ hub: 'hub', assetId: '2', supplied: 0, borrowed: 100 }];
  const id = comparisonTargets([p])[0].id;
  const result = betterAlternatives(p, 0, search([
    candidate(id, { protocol: 'Aave v4', network: 'ethereum', market: p.market!, route: 'hub/1:hub/2', borrowApr: .02 }),
    candidate(id, { protocol: 'Aave v4', network: 'ethereum', market: p.market!, route: 'hub/3:hub/4', borrowApr: .03 }),
  ]));
  expect(result).toHaveLength(1); expect(result[0].route).toBe('hub/3:hub/4');
});
it('sorts borrowing alternatives by descending liquidity, keeps zero above unknown, and uses APR only for ties', () => {
  const p = position(), id = comparisonTargets([p])[0].id;
  const liquidity = (amount: number) => ({ amount, symbol: 'GHO', token: p.rows[0].borrowed!.address, note: '' });
  const result = betterAlternatives(p, 0, search([
    candidate(id, { market: 'unknown', borrowApr: .001 }),
    candidate(id, { market: 'smaller', borrowApr: .02, liquidity: liquidity(100) }),
    candidate(id, { market: 'largest', borrowApr: .04, liquidity: liquidity(1000) }),
    candidate(id, { market: 'zero', borrowApr: .03, liquidity: liquidity(0) }),
    candidate(id, { market: 'same-liquidity-cheaper', borrowApr: .03, liquidity: liquidity(1000) }),
    candidate(id, { market: 'invalid', borrowApr: .002, liquidity: liquidity(NaN) }),
  ]));
  expect(result.map(c => c.market)).toEqual(['same-liquidity-cheaper', 'largest', 'smaller', 'zero', 'unknown', 'invalid']);
});

it('compares Euler APR against current APR while preserving its separately labeled compounded APY', () => {
  const p = position();
  p.rows[0].borrowed!.borrowRate = { apr: .0707, note: 'Current APR' };
  const id = comparisonTargets([p])[0].id;
  const result = betterAlternatives(p, 0, search([candidate(id, { protocol: 'Euler', borrowApr: .0693, borrowApy: .0718 })]));
  expect(result).toHaveLength(1);
  expect(result[0].comparedApr).toBe(.0693);
  expect(result[0].difference).toBeCloseTo(.0014);
  expect(result[0].borrowApy).toBe(.0718);
});

it('keeps Base positions and alternatives on Base and expands verified USDC to Base', () => {
  const p = position(); p.chain = 'Base';
  expect(comparisonTargets([p])[0].network).toBe('base');
  expect(correspondingTokens('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'ethereum', 'base')).toEqual(['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913']);
  p.market = '0x2222222222222222222222222222222222222222';
  const id = comparisonTargets([p])[0].id;
  expect(betterAlternatives(p, 0, search([candidate(id, { protocol: p.protocol, network: 'base', market: p.market, borrowApr: .01 })]))).toEqual([]);
});

it('excludes the same physical market listed under Spark and Morpho', () => {
  const p = position(); p.protocol = 'Spark'; p.protocolId = 'spark';
  const id = comparisonTargets([p])[0].id;
  expect(betterAlternatives(p, 0, search([candidate(id, { protocol: 'Morpho', market: p.market, network: 'ethereum', borrowApr: .001 })]))).toEqual([]);
});

it('sends the size of a deposit that has no loan, and never for a loan', () => {
  const p = position(); p.rows[0].supplied!.supplied = 1234.56789;
  expect(comparisonTargets([p])[0]).not.toHaveProperty('deposit');
  p.rows[0].borrowed = undefined; expect(comparisonTargets([p])[0].deposit).toBe(1234.57);
  for (const amount of [0, NaN, Infinity]) { p.rows[0].supplied!.supplied = amount; expect(comparisonTargets([p])[0]).not.toHaveProperty('deposit'); }
});
it('compares a deposit by the rate with the deposit in it, and never calls an unknown one the best', () => {
  const p = position(); p.rows[0].borrowed = undefined; p.rows[0].supplied!.supplied = 1000; p.rows[0].supplied!.supplyRate = { apr: .05, note: '' };
  p.rows[0].supplied!.intrinsicSupplyRate = { apr: .02, note: '', source: { chain: 'Ethereum', oracle: 'feed' } }; p.rows[0].supplied!.merklSupplyRate = undefined;
  const id = comparisonTargets([p])[0].id, place = (market: string, supplyApr: number, after?: number | null) => candidate(id, { market, supplyApr, borrowApr: null, ...(after === undefined ? {} : { afterDeposit: { apr: after } }) });
  const { visible, dearer, insufficient } = groupByFit(betterAlternatives(p, 0, search([place('spike', .4, .04), place('unknown', .3, null), place('older server', .2), place('deep', .06, .059), place('good', .1, .08), place('same', .06, .05), place('lower', .04, .04)])));
  expect(visible.map(c => c.market)).toEqual(['good', 'deep', 'unknown', 'older server']); expect(dearer.map(c => c.market)).toEqual(['same', 'spike']); expect(insufficient).toEqual([]);
  // The coin's own growth is the same everywhere, so it counts on both sides.
  expect(visible[0].comparedApr).toBeCloseTo(.1, 12); expect(visible[0].difference).toBeCloseTo(.03, 12); expect(dearer[1].difference).toBeCloseTo(-.01, 12);
});

/** 10 coins at $4,000 (82.5% counted) against 20,000 GHO at 5.5%: health factor 1.65. */
const capped = (change: Partial<MarketAlternative> = {}, debtUsd = 20_000) => {
  const p = position(), [row] = p.rows; Object.assign(row.supplied!, { supplied: 10, priceUsd: 4000, liquidationThreshold: .825, v4Reserves: undefined }); Object.assign(row.borrowed!, { borrowed: 20_000, priceUsd: 1 }); p.healthFactor = 1.65; p.debtUsd = debtUsd;
  return { p, found: betterAlternatives(p, 0, search([candidate(comparisonTargets([p])[0].id, { lltv: .825, loanRate: pool(1_000_000), liquidity: gho(200_000), ...change })]))[0] };
};
it('leaves out a place whose supply cap is reached, as with $0.02 of room at Compound', () => {
  const { found } = capped({ supplyRoom: { free: .00000039, cap: 900 } });
  expect(found.fit).toBe('full'); const groups = groupByFit([found]); expect(groups.visible).toEqual([]); expect(groups.capped).toEqual([]); expect(groups.full).toHaveLength(1);
  expect(capped({ supplyRoom: { free: 0, cap: 900 } }).found.fit).toBe('full');
});
it('offers the part of a loan that the room under a supply cap can carry at the same health factor', () => {
  const { found } = capped({ supplyRoom: { free: 4, cap: 900 } });
  expect(found.fit).toBe('capped'); expect(found.part!.amount).toBeCloseTo(8000, 6); expect(found.part!.collateral).toBeCloseTo(4, 9); expect(found.part!.health.there).toBeCloseTo(1.65, 9); expect(found.part!.health.rest).toBeCloseTo(1.65, 9);
  // The rate counts only the part that moves: 8,000 more in a pool of a million.
  expect(found.cost!.useAfter).toBeCloseTo(.808, 9); expect(found.cheaperUpTo).toBeCloseTo(8000, 6);
  // A lender that counts less of the collateral carries less, and the loan that stays gets weaker.
  const weaker = capped({ supplyRoom: { free: 4, cap: 900 }, lltv: .66 }).found; expect(weaker.part!.amount).toBeCloseTo(6400, 6); expect(weaker.part!.health.there).toBeCloseTo(1.65, 9); expect(weaker.part!.health.rest!).toBeLessThan(1.65);
  // Never above what the lender lets anyone borrow.
  expect(capped({ supplyRoom: { free: 4, cap: 900 }, collateralLtv: .4 }).found.part!.amount).toBeCloseTo(6400, 6);
});
it('keeps the whole loan where the cap leaves enough room, has none, or could not be read', () => {
  expect(capped({ supplyRoom: { free: 10, cap: 900 } }).found).toMatchObject({ fit: 'whole' }); expect(capped({ supplyRoom: { free: 10, cap: 900 } }).found).not.toHaveProperty('part');
  expect(capped().found.fit).toBe('whole'); expect(capped({ supplyRoom: null }).found).toMatchObject({ fit: 'whole', supplyRoom: null });
});
it('takes too little to lend, a dearer part and a collateral pair into account under a supply cap', () => {
  expect(capped({ supplyRoom: { free: 4, cap: 900 }, liquidity: gho(5000) }).found).toMatchObject({ fit: 'short', cheaperUpTo: 5000 });
  expect(capped({ supplyRoom: { free: 4, cap: 900 }, loanRate: pool(20_000) }).found.fit).toBe('dearer');
  // Half of a pair says nothing about its loan, so both move in equal parts.
  expect(capped({ supplyRoom: { free: 5, cap: 900, paired: true }, lltv: .5 }).found.part).toMatchObject({ amount: 10_000, health: { there: null, rest: null } });
});
it('needs no room where the collateral already stands in the same place', () => {
  const { p } = capped(), id = comparisonTargets([p])[0].id, full = { free: 0, cap: 900 }; p.rows[0].supplied!.v4Reserves = [{ hub: '0xHub', assetId: '1', supplied: 10, borrowed: 0 }]; p.rows[0].borrowed!.v4Reserves = [{ hub: '0xHub', assetId: '2', supplied: 0, borrowed: 20_000 }]; p.receipts = ['0xvault'];
  const vault = (address: string) => ({ address, label: '', url: '' });
  const found = betterAlternatives(p, 0, search([
    candidate(id, { market: p.market!, network: 'ethereum', route: '0xhub/1:0xhub/3', supplyRoom: full }), candidate(id, { market: p.market!, network: 'ethereum', route: '0xhub/4:0xhub/3', supplyRoom: full }),
    candidate(id, { market: 'a', network: 'ethereum', collateralVault: vault('0xVault'), supplyRoom: full }), candidate(id, { market: 'b', network: 'ethereum', collateralVault: vault('0xOther'), supplyRoom: full }), candidate(id, { market: 'c', network: 'base', collateralVault: vault('0xVault'), supplyRoom: full }),
  ]));
  expect(found.map(c => [c.market === p.market ? c.route : c.market, c.fit])).toEqual([['0xhub/1:0xhub/3', 'whole'], ['0xhub/4:0xhub/3', 'full'], ['a', 'whole'], ['b', 'full'], ['c', 'full']]);
});
it('limits a deposit to the room under the supply cap', () => {
  const p = position(); p.rows[0].borrowed = undefined; Object.assign(p.rows[0].supplied!, { supplied: 1000, priceUsd: 1, supplyRate: { apr: .05, note: '' }, intrinsicSupplyRate: undefined, merklSupplyRate: undefined });
  const id = comparisonTargets([p])[0].id, place = (market: string, free: number) => candidate(id, { market, supplyApr: .08, borrowApr: null, afterDeposit: { apr: .07 }, supplyRoom: { free, cap: 5000 } });
  const found = betterAlternatives(p, 0, search([place('all', 1000), place('some', 400), place('none', 2)]));
  expect(found.map(c => [c.market, c.fit, c.part?.amount])).toEqual([['all', 'whole', undefined], ['some', 'capped', 400], ['none', 'full', 2]]);
});

/** An invented position with the rates of 25 December 2026: 1,000,000 USDe at 5.24% against 800,000 USDC at 4.39%. */
const looped = () => {
  const p = position(), [row] = p.rows; Object.assign(row.supplied!, { supplied: 1_000_000, collateralSupplied: undefined, priceUsd: 1, liquidationThreshold: .915, v4Reserves: undefined, intrinsicSupplyRate: undefined, supplyRate: { apr: 0, note: '' }, merklSupplyRate: { apr: .0524, note: '', components: [] } });
  Object.assign(row.borrowed!, { borrowed: 800_000, priceUsd: 1, borrowRate: { apr: .0439, note: '' }, merklBorrowRate: undefined, v4Reserves: undefined }); p.healthFactor = 1.14; p.debtUsd = 800_000;
  return { p, id: comparisonTargets([p])[0].id };
};
const reward = (side: 'supply' | 'borrow', apr: number, more = {}) => ({ id: side, name: 'Reward', side, apr, url: '', note: '', endAt: '2027-01-01T00:00:00.000Z', ...more });
it('does not suggest a cheaper loan when the lost reward on its collateral costs more', () => {
  const { p, id } = looped(), [found] = betterAlternatives(p, 0, search([candidate(id, { borrowApr: .0397, merklPrograms: [reward('supply', .0475)] })]));
  expect(found).toMatchObject({ fit: 'worse', rewards: { supply: .0475, borrow: 0 } }); expect(found.difference).toBeCloseTo(.0042, 10); expect(found.collateralDifference).toBeCloseTo(-.0049, 10); expect(found.yearlyGainUsd).toBeCloseTo(-1540, 4);
  expect(groupByFit([found])).toMatchObject({ visible: [], worse: [found] });
});
it('suggests a loan that costs more when its collateral earns more than that, and counts rewards on both sides', () => {
  const { p, id } = looped(), found = betterAlternatives(p, 0, search([
    candidate(id, { market: 'a', borrowApr: .05, merklPrograms: [reward('supply', .08)] }), candidate(id, { market: 'b', borrowApr: .06, merklPrograms: [reward('supply', .0524), reward('borrow', .03)] }), candidate(id, { market: 'c', borrowApr: .05 }),
  ]));
  expect(found.map(c => [c.market, c.fit, Math.round(c.yearlyGainUsd!)])).toEqual([['b', 'whole', 11120], ['a', 'whole', 22720]]); expect([...found].sort(betterOf)[0].market).toBe('a'); expect(found[0].comparedApr).toBeCloseTo(.03, 10);
});
it('shares a fixed budget with your own money, and drops a reward that needs a lower health factor', () => {
  const { p, id } = looped(), budget = { dailyUsd: 100_000 / 365, sharedUsd: 1_000_000, steady: false };
  const [thin] = betterAlternatives(p, 0, search([candidate(id, { borrowApr: .03, merklPrograms: [reward('supply', .1, budget)] })])); expect(thin.rewards.supply).toBeCloseTo(.05, 10); expect(thin.fit).toBe('whole');
  const [healthy] = betterAlternatives(p, 0, search([candidate(id, { borrowApr: .03, merklPrograms: [reward('supply', .1, { maximumHealthFactor: .9 })] })])); expect(healthy).toMatchObject({ fit: 'worse', rewards: { supply: 0 } });
});
it('compares only the loan where a price is not known, and says that by an unknown gain', () => {
  const { p, id } = looped(); p.rows[0].supplied!.priceUsd = null;
  expect(betterAlternatives(p, 0, search([candidate(id, { borrowApr: .0397 })]))[0]).toMatchObject({ fit: 'whole', yearlyGainUsd: null });
});
it('adds the reward to a place to lend, with your deposit sharing it', () => {
  const p = position(); p.rows[0].borrowed = undefined; Object.assign(p.rows[0].supplied!, { supplied: 1000, priceUsd: 1, supplyRate: { apr: .05, note: '' }, intrinsicSupplyRate: undefined });
  const [found] = betterAlternatives(p, 0, search([candidate(comparisonTargets([p])[0].id, { supplyApr: .02, borrowApr: null, afterDeposit: { apr: .019 }, merklPrograms: [reward('supply', .08, { dailyUsd: 80 / 365, sharedUsd: 1000, steady: false })] })]));
  expect(found).toMatchObject({ fit: 'whole' }); expect(found.comparedApr).toBeCloseTo(.059, 10);
});
