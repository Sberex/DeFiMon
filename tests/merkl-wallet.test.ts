import { describe, expect, it } from 'vitest';
import saved from './fixtures/merkl-saved.json';
import { checked, listed } from './fixtures/merkl-wallet';
import { portfolio as twoLenders, detail, rewards, hub, vault } from './fixtures/merkl-apr';
import { plasmaMerklFixture, plasmaTokens as t } from './fixtures/merkl-v3-plasma';
import { morphoCollateralFixture, morphoUsde as m } from './fixtures/merkl-morpho-collateral';
import { ethenaHub, usde, v4LendingFixture } from './fixtures/merkl-v4-lending';
import { parseOwnList, readOwnList } from '../server/merkl-own';
import { networks } from '../server/networks';
import { applyMerklApr } from '../src/merkl-rates';
import { merklUnknownOn, readersWithPlaces, walletHoldings } from '../src/merkl-wallet';
import { borrowApr, positionMonthlyInterest, supplyApr, totalMonthlyInterest } from '../src/monthly-interest';
import { walletTokenInterest } from '../src/wallet-interest';
import { compactPortfolio } from '../src/wallet-snapshot-compact';
import type { MerklOpportunity, MerklRewards, Portfolio } from '../src/types';
const own = (p: Portfolio, ids: string[] = [], extra: Partial<MerklOpportunity> = {}): MerklRewards => ({ address: p.address, status: 'ok', updatedAt: '', networks: [], aprStatus: 'ok', opportunities: ids.map(id => ({ id, chainId: 1, protocol: 'x', type: 'X', action: 'LEND', name: `Reward ${id}`, identifier: '', tokens: [], apr: .04, status: 'ready', ...extra })) });
const first = (p: Portfolio, protocol = 0) => p.protocols[protocol].positions[0].assets;

describe('every lender that a wallet check reads', () => {
  it('says where its rewards would be', () => {
    const read = new Set([...Object.values(networks).flatMap(n => n.protocolIds), 'aave-horizon']);
    expect([...read].filter(id => !readersWithPlaces.includes(id))).toEqual([]);
  });
  it('gives each side of a position its own place', () => {
    const row = (over: object) => ({ address: usde, symbol: 'A', supplied: 100, borrowed: 50, priceUsd: 1, collateral: true, liquidationThreshold: .9, liquidationPriceUsd: null, ...over });
    const places = (id: string, position: object, asset: object = {}) => walletHoldings({ address: usde, chain: 'Ethereum', blockNumber: null, updatedAt: '', protocols: [{ id, name: id, status: 'ok', coverage: '', positions: [{ id: 'x', label: '', suppliedUsd: 1, debtUsd: 1, healthFactor: 2, risk: 'lower', notes: [], assets: [row(asset)], ...position }] }] } as Portfolio).flatMap(h => h.places);
    const a = '0x' + 'a'.repeat(40), b = '0x' + 'b'.repeat(40), number = '0x' + 'c'.repeat(64), coin = usde.toLowerCase();
    expect(places('aave-v3', { marketAddress: a })).toEqual([`aave3:1:${a}:${coin}|supply`, `aave3:1:${a}:${coin}|borrow`]);
    expect(places('spark', { id: 'spark-main', marketAddress: a })).toEqual([`aave3:1:${a}:${coin}|supply`, `aave3:1:${a}:${coin}|borrow`]);
    expect(places('lista', { id: `lista-market-${number}` }, { borrowed: 0 })).toEqual([`morpho:1:${number}:collateral|supply`]);
    expect(places('morpho', { id: `morpho-market-${number}` }, { collateralSupplied: 40 })).toEqual([`morpho:1:${number}:collateral|supply`, `morpho:1:${number}:loan|supply`, `morpho:1:any:${coin}:loan|supply`, `morpho:1:${number}:debt|borrow`]);
    expect(places('morpho', { id: `morpho-vault-${a}` }, { borrowed: 0 })).toEqual([`token:1:${a}|supply`]);
    expect(places('euler', { marketAddress: a, receiptTokens: [a, b] }, { eulerVaults: [{ address: a, supplied: 0, borrowed: 50 }, { address: b, supplied: 100, borrowed: 0 }] })).toEqual([`euler:1:${a}|borrow`, `euler:1:${b}|supply`, `token:1:${b}|supply`]);
    expect(places('fluid', { id: 'fluid-nft-1', marketAddress: a })).toEqual([`fluid:1:${a}|supply`, `fluid:1:${a}|borrow`]);
    expect(places('fluid', { id: `fluid-lending-${a}`, marketAddress: a }, { borrowed: 0 })).toEqual([`token:1:${a}|supply`]);
    expect(places('ethena', { receiptTokens: [a], marketAddress: a }, { borrowed: 0 })).toEqual([`token:1:${a}|supply`]);
    expect(places('compound', { marketAddress: a, assets: [row({ supplied: 0, collateral: false }), row({ address: b, borrowed: 0 })] })).toEqual([`compound:1:${a}:${b}|borrow`]);
  });
});
describe('Aave v3, with the campaigns of USDe and USDT0 on Plasma', () => {
  const setup = async (change?: (p: Portfolio) => void) => { const f = plasmaMerklFixture(); change?.(f.p); return checked(f.p, [listed(f.supplyDetail, .0475), listed(f.borrowDetail, .0083)], f.client); };
  it('adds the reward on the collateral and the rebate on the loan, once each', async () => {
    const p = await setup(), result = applyMerklApr(p, own(p)), [a, b] = first(result.portfolio);
    expect(supplyApr(a.supplyRate, undefined, a.merklSupplyRate)).toBeCloseTo(.0525); expect(borrowApr(b.borrowRate, b.merklBorrowRate)).toBeCloseTo(.0464 - .0083);
    expect(positionMonthlyInterest(result.portfolio.protocols[0].positions[0]).nplUsd! - positionMonthlyInterest(p.protocols[0].positions[0]).nplUsd!).toBeCloseTo((10000 * .0475 + 9000 * .0083) / 12);
    expect(result.lines).toMatchObject([{ positions: 1, chain: 'Plasma', side: 'Supply' }, { positions: 1, side: 'Borrow' }]);
    // Applying it twice, or without Merkl's own list, gives the same rates.
    expect(applyMerklApr(result.portfolio, own(p)).portfolio).toEqual(result.portfolio); expect(applyMerklApr(p, null).portfolio).toEqual(result.portfolio);
  });
  it.each([
    ['a health factor above the limit', 'health factor of 2', (p: Portfolio) => { p.protocols[0].positions[0].healthFactor = 2.01; }],
    ['no loan', 'needs a loan', (p: Portfolio) => { first(p)[1].borrowed = 0; first(p)[1].aaveVariableBorrowed = 0; }],
    ['a loan in the same coin', 'borrows certain coins', (p: Portfolio) => { first(p)[0].borrowed = 1; first(p)[0].aaveVariableBorrowed = 1; }],
    ['an unknown health factor', 'not known', (p: Portfolio) => { p.protocols[0].positions[0].healthFactor = null; }],
    ['a lender that was read in part', 'not read completely', (p: Portfolio) => { p.protocols[0].status = 'partial'; }],
  ])('leaves the reward out for %s, and says why', async (_name, why, change) => {
    const p = await setup(change), result = applyMerklApr(p, own(p));
    expect(first(result.portfolio)[0].merklSupplyRate).toBeUndefined(); expect(result.lines.find(l => l.side === 'Supply')).toMatchObject({ positions: 0, reason: expect.stringContaining(why) });
  });
  it('does not match another pool', async () => { const p = await setup(p => { p.protocols[0].positions[0].marketAddress = t.ausde; }); expect(p.merkl!.programmes).toEqual([]); });
  it('subtracts what the wallet lends of the listed coins, and never pays for stable-rate debt', async () => {
    const p = await setup(p => { p.protocols[0].positions[0].healthFactor = 2; first(p)[1].supplied = 2000; first(p).push({ ...first(p)[1], address: t.gho, symbol: 'GHO', supplied: 1000, borrowed: 0, aaveVariableBorrowed: 0 }); });
    expect(first(applyMerklApr(p, null).portfolio)[0].merklSupplyRate?.apr).toBeCloseTo(.0475, 10); expect(first(applyMerklApr(p, null).portfolio)[1].merklBorrowRate?.apr).toBeCloseTo(.0083 * 2 / 3);
    first(p)[2].priceUsd = null; expect(first(applyMerklApr(p, null).portfolio)[1].merklBorrowRate).toBeUndefined();
    const stable = await setup(p => { first(p)[1].aaveVariableBorrowed = 4500; }); expect(first(applyMerklApr(stable, null).portfolio)[1].merklBorrowRate?.apr).toBeCloseTo(.0083 / 2);
  });
});
describe('Aave v4 and Fluid', () => {
  it('pays net lending in a Hub only below the health factor, and subtracts loans at every Spoke', async () => {
    const f = v4LendingFixture(), p = await checked(f.p, [listed(f.campaign, .0525)]);
    expect(first(applyMerklApr(p, null).portfolio)[0].merklSupplyRate?.apr).toBeCloseTo(.0525, 10);
    const other = structuredClone(p.protocols[0].positions[0]); other.id = 'other'; other.marketAddress = usde;
    other.assets = [{ ...other.assets[0], supplied: 0, borrowed: 2500, v4Reserves: [{ hub: ethenaHub, assetId: '3', supplied: 0, borrowed: 2500 }] }]; p.protocols[0].positions.push(other);
    const netted = first(applyMerklApr(p, null).portfolio)[0].merklSupplyRate!; expect(netted.apr).toBeCloseTo(.0525 * .75); expect(netted.components[0].note).toContain('75.00%');
    p.protocols[0].positions[0].healthFactor = 2.01; expect(first(applyMerklApr(p, null).portfolio)[0].merklSupplyRate).toBeUndefined();
  });
  it('pays net borrowing and both sides of a Fluid vault, and not another vault or network', async () => {
    const inVault = (i: number, apr: number) => { const d: any = detail(i); d.campaigns[0].params.vault = vault; return listed(d, apr); };
    const all = [listed(detail(0), .0175), inVault(1, .0145), inVault(2, .0132)], p = await checked(twoLenders(), all), result = applyMerklApr(p, null).portfolio;
    expect(first(result)[0].merklBorrowRate?.apr).toBeCloseTo(.0175 * .6); expect(first(result)[1].merklSupplyRate).toBeUndefined();
    expect(first(result, 1).map(a => [a.merklSupplyRate?.apr?.toFixed(4), a.merklBorrowRate?.apr?.toFixed(4)])).toEqual([['0.0132', '0.0145'], ['0.0132', '0.0145']]);
    expect(totalMonthlyInterest(result.protocols).nplUsd! - totalMonthlyInterest(p.protocols).nplUsd!).toBeCloseTo((10000 * .0132 + 8000 * .0145) / 12); // The Aave position is bad debt, which totals leave out.
    const moved = twoLenders(); moved.protocols[0].chain = 'Base'; moved.protocols[1].positions[0].marketAddress = '0x' + '1'.repeat(40); expect((await checked(moved, all)).merkl!.programmes).toEqual([]);
    // Only the part of the debt at the listed Hub earns it.
    const split = twoLenders(); first(split)[0].v4Reserves = [{ hub, assetId: '5', supplied: 0, borrowed: 5000 }, { hub: '0x' + '1'.repeat(40), assetId: '5', supplied: 0, borrowed: 5000 }]; first(split)[1].supplied = 0; first(split)[1].v4Reserves = [];
    expect(first(applyMerklApr(await checked(split, all), null).portfolio)[0].merklBorrowRate?.apr).toBeCloseTo(.0175 / 2);
  });
});
describe('Morpho, coins in the wallet and Pendle', () => {
  it('pays pledged collateral under either label of Merkl, and not the loan', async () => {
    for (const action of ['BORROW', 'LEND']) {
      const f = morphoCollateralFixture(), p = await checked(f.p, [{ ...listed(f.campaign, .0475), action }]), [a, b] = first(applyMerklApr(p, null).portfolio);
      expect(a.merklSupplyRate?.apr).toBeCloseTo(.0475, 10); expect(b.merklBorrowRate).toBeUndefined();
      first(p)[0].collateralSupplied = 4000; expect(first(applyMerklApr(p, null).portfolio)[0].merklSupplyRate?.apr).toBeCloseTo(.0475 * .4);
    }
  });
  const holder = (over: object = {}): Portfolio => ({ address: m.pyusd, chain: 'Ethereum', blockNumber: null, updatedAt: '', protocols: [], wallets: [{ chain: 'Ethereum', status: 'ok', pricedValueUsd: 1000, unpricedCount: 0, coverage: '', tokens: [{ address: m.usde, symbol: 'USDe', balance: 1000, priceUsd: 1, valueUsd: 1000, ...over }] }] });
  const hold = (id: string, over: object = {}, params: object = {}, tvl?: number) => listed({ id, chainId: 1, type: 'ERC20LOGPROCESSOR', name: `Hold ${id}`, campaigns: [{ type: 'ERC20LOGPROCESSOR', rewardToken: { type: 'TOKEN', isTest: false }, params: { targetToken: m.usde, ...params }, ...over }] }, .06, tvl);
  it('gives a coin that Merkl pays for holding an income of its own', async () => {
    const p = await checked(holder(), [hold('1')]), coin = applyMerklApr(p, null).portfolio.wallets![0].tokens[0];
    expect(coin.merklSupplyRate?.apr).toBeCloseTo(.06, 10); expect(walletTokenInterest(coin).earnedUsd).toBeCloseTo(5); expect(walletTokenInterest(p.wallets![0].tokens[0]).earnedUsd).toBe(0);
    // On top of its own yield; and an unknown yield stays unknown.
    const saver = (apr: number | null) => applyMerklApr({ ...p, wallets: holder({ interestBearing: true, intrinsicSupplyRate: { apr, note: '', source: { chain: 'Ethereum', oracle: '' } } }).wallets }, null).portfolio.wallets![0].tokens[0];
    expect(walletTokenInterest(saver(.06)).earnedUsd).toBeCloseTo(10); expect(walletTokenInterest(saver(null)).earnedUsd).toBeNull();
  });
  it('leaves out coins that are counted at a lender or are spam', async () => { expect((await checked(holder({ excludedReason: 'Counted at Aave' }), [hold('1')])).merkl!.programmes).toEqual([]); });
  it('counts a reward for certain wallets only when Merkl lists it for this wallet', async () => {
    const p = await checked(holder(), [hold('1', {}, { whitelist: [m.oracle] })]), none = applyMerklApr(p, own(p)), mine = applyMerklApr(p, own(p, ['1']));
    expect(none.portfolio.wallets![0].tokens[0].merklSupplyRate).toBeUndefined(); expect(none.lines[0].reason).toBe('Only for a list of wallets. Merkl does not list it for this wallet.');
    expect(mine.portfolio.wallets![0].tokens[0].merklSupplyRate?.apr).toBeCloseTo(.06, 10);
    expect(applyMerklApr(p, { ...own(p, ['1']), address: m.oracle }).matches).toEqual([]); expect(applyMerklApr(p, { ...own(p), aprStatus: 'error' }).lines[0].reason).toContain('could not be read');
  });
  it('never counts a kind or condition it does not know, or an excluded wallet', async () => {
    const lines = applyMerklApr(await checked(holder(), [hold('1', {}, { hooks: [{ hookType: 999 }] }), hold('2', {}, { blacklist: [m.pyusd] })]), null).lines;
    expect(lines.map(l => [l.positions, l.reason])).toEqual([[0, 'Possible reward, not counted. It has a condition that DeFiMon does not know yet.'], [0, 'Merkl leaves this wallet out.']]);
  });
  it('counts money that Merkl shows at two levels once', async () => {
    const above = hold('1'), below = hold('2'); below.campaigns[0].parentCampaignId = above.campaigns[0].id;
    const p = await checked(holder(), [above, below]), result = applyMerklApr(p, own(p, ['1', '2']));
    expect(result.portfolio.wallets![0].tokens[0].merklSupplyRate?.components).toHaveLength(1); expect(result.lines).toHaveLength(1);
  });
  it('shares the money with the wallet’s own deposit when Merkl’s total is older', async () => {
    // 100 dollars a year for 2,000 shared dollars; this wallet alone holds 5,000.
    const p = await checked(holder({ balance: 5000, valueUsd: 5000 }), [hold('1', {}, {}, 2000)]); p.merkl!.programmes[0].dailyUsd = 100 / 365;
    expect(applyMerklApr(p, null).portfolio.wallets![0].tokens[0].merklSupplyRate?.apr).toBeCloseTo(.02, 6);
    const small = await checked(holder({ balance: 5, valueUsd: 5 }), [hold('1', {}, {}, 10)]); expect(applyMerklApr(small, null).lines[0].reason).toContain('Too little money');
  });
  it('shows what Merkl pays at places that were not read', async () => {
    const p = await checked(holder(), [hold('1')]), result = applyMerklApr(p, own(p, ['1', '77']));
    expect(result.lines).toMatchObject([{ id: '1', positions: 1 }, { id: '77', positions: 0, elsewhere: true, chain: 'Ethereum' }]);
    const base = applyMerklApr(p, own(p, ['77'], { chainId: 8453 })).lines.find(l => l.id === '77')!; expect(base.elsewhere).toBeUndefined(); expect(base.reason).toBe('This network was not read in this check.');
  });
  it('does not say that DeFiMon misses a place when the last payments do not name the reward', async () => {
    const p = await checked(holder(), [hold('1')]), mine = own(p, ['77', '78']); mine.opportunities![0].paidUsd = 0; mine.opportunities![1].paidUsd = 71.546;
    const lines = applyMerklApr(p, mine).lines.filter(l => !l.positions);
    expect(lines.map(l => [l.id, l.elsewhere])).toEqual([['77', undefined], ['78', true]]); expect(lines[0].reason).toContain('probably closed'); expect(lines[1].reason).toContain('Merkl paid $71.55 for it');
  });
  it('drops a programme that ended, and says when Merkl did not answer', async () => {
    const p = await checked(holder(), [hold('1')]); p.merkl!.programmes[0].endsAt = '2026-01-01T00:00:00Z'; expect(applyMerklApr(p, null).lines).toEqual([]);
    expect(merklUnknownOn({ merkl: { networks: [{ chain: 'Base', status: 'missing', readAt: null }, { chain: 'Arc', status: 'old', readAt: '' }], programmes: [] } })).toEqual(['Base']);
  });
  it('keeps the programmes in a saved check, so its rates can be worked out again', async () => {
    const p = await checked(holder(), [hold('1')]), again = JSON.parse(JSON.stringify(compactPortfolio(p)));
    expect(applyMerklApr(again, null).portfolio.wallets![0].tokens[0].merklSupplyRate?.apr).toBeCloseTo(.06, 10);
  });
});
describe('Merkl’s own list for a wallet', () => {
  const entry = (id: string, over: object = {}, type = 'TOKEN') => ({ opportunity: { id, chainId: 1, type: 'X', status: 'LIVE', apr: 5.25, action: 'LEND', name: 'Lend', protocol: { id: 'Aave' }, ...over }, earnedTokens: [{ token: { type } }] });
  it('keeps live rewards in money on known networks', () => {
    const { opportunities, complete } = parseOwnList([entry('1'), entry('2', { status: 'PAST' }), entry('3', { chainId: 100 }), entry('4', {}, 'POINT'), entry('5', { apr: 0 })]);
    expect(complete).toBe(true); expect(opportunities).toMatchObject([{ id: '1', apr: .0525, protocol: 'aave' }]); expect(parseOwnList([{}, entry('1')]).complete).toBe(false);
  });
  it('is unknown when Merkl fails, without showing why', async () => {
    const failed = await readOwnList(m.usde as `0x${string}`, (async () => { throw Error('private-provider-secret'); }) as typeof fetch);
    expect(failed.aprStatus).toBe('error'); expect(JSON.stringify(failed)).not.toContain('private-provider-secret');
  });
  it('says what was paid the day before, and leaves it out when that is not known', async () => {
    const read = (paid: () => Response) => readOwnList(m.usde as `0x${string}`, (async (url: string) => url.includes('/earned/') ? paid() : Response.json([entry('1'), entry('2')])) as typeof fetch);
    expect(await read(() => Response.json({ opportunities: [{ amountUSD: 12.5, opportunity: { id: '1', name: 'Lend' } }] }))).toMatchObject({ aprStatus: 'ok', opportunities: [{ id: '1', paidUsd: 12.5 }, { id: '2', paidUsd: 0 }] });
    const unknown = await read(() => new Response('', { status: 500 })); expect(unknown.aprStatus).toBe('ok'); expect(unknown.opportunities![0]).not.toHaveProperty('paidUsd');
  });
});
it('still reads checks that were saved with the older rules', () => {
  const cases = [[plasmaMerklFixture().p, saved.plasma, [.0475, .0083017]], [morphoCollateralFixture().p, saved.morpho, [.0475, undefined]], [v4LendingFixture().p, saved.v4, [.0525, undefined]]] as const;
  for (const [p, opportunities, [supplied, borrowed]] of cases) {
    const [a, b] = first(applyMerklApr(p, { ...rewards(), address: p.address, opportunities: opportunities as unknown as MerklOpportunity[] }).portfolio);
    expect(a.merklSupplyRate?.apr).toBeCloseTo(supplied, 6); borrowed === undefined ? expect(b.merklBorrowRate).toBeUndefined() : expect(b.merklBorrowRate?.apr).toBeCloseTo(borrowed, 6);
  }
});
