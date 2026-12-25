import { describe, expect, it } from 'vitest';
import { alpAbi, createAlp, withAlp } from '../server/exchanges/alp';
import { createGains, gainsAbi } from '../server/exchanges/gains';
import { createOstium, ostiumAbi } from '../server/exchanges/ostium';
import type { ExchangeResult } from '../src/exchanges';
import { fakeChain, type Answer, type Say } from './fixtures/chain';
const WALLET = '0x00000000000000000000000000000000000000aa', NOW = Date.UTC(2026, 11, 25, 9), NOW_S = NOW / 1000, DAY = 86_400, now = () => NOW, units = (n: number, d: number) => BigInt(Math.round(n * 1e6)) * 10n ** BigInt(d - 6);

describe('Pools of Gains', () => {
  const USDC = '0xd3443ee1e91af28e5fb858fbd0d72a63ba8046e0', ETH = '0x5977a9682d7af81d347cfc338c61692163a2784c', TICKET = '0xd846b17a07e26f9832f8de940101c5f764df3804', NONE = '0x0000000000000000000000000000000000000000';
  const say: Say = (target, fn, args): Answer | undefined => {
    const eth = target === ETH; switch (fn) {
      case 'getCollateralsCount': return 3; case 'getGToken': return [USDC, ETH, NONE][Number(args[0]) - 1]!; case 'getCollateralPriceUsd': return units([0.999, 1_600, 0][Number(args[0]) - 1]!, 8);
      case 'symbol': return eth ? 'gETH' : 'gUSDC'; case 'decimals': return eth ? 18 : 6; case 'asset': return eth ? '0x82af49447d8a07e3bd95bd0d56f35241523fbab1' : '0xaf88d065e77c8cc2239327c5edb3a432268e5831'; case 'lockedDepositNft': return eth ? NONE : TICKET;
      case 'shareToAssetsPrice': return units(eth ? 1.16 : 1.38, 18); case 'withdrawEpochsTimelock': return eth ? 1n : 3n; case 'currentEpoch': return 355n;
      case 'balanceOf': return target === TICKET ? 2n : eth ? units(2, 18) : units(1_000, 6); case 'totalSharesBeingWithdrawn': return eth ? 0n : units(400, 6); case 'withdrawRequests': return Number(args[1]) === 355 ? units(150, 6) : Number(args[1]) === 357 ? units(250, 6) : 0n;
      case 'tokenOfOwnerByIndex': return 70n + (args[1] as bigint); case 'getLockedDeposit': return { owner: WALLET, shares: units(500, 6), assetsDeposited: units(600, 6), assetsDiscount: 0n, atTimestamp: BigInt(NOW_S - 100 * DAY), lockDuration: BigInt(args[0] === 70n ? 365 * DAY : 90 * DAY) };
      default: return undefined;
    }
  };
  const empty: Say = (t, fn, args, b) => fn === 'balanceOf' || fn === 'totalSharesBeingWithdrawn' ? 0n : say(t, fn, args, b), chains = (arbitrum: Say = say, base: Say = empty) => createGains(n => fakeChain(gainsAbi, n === 'arbitrum' ? arbitrum : n === 'base' ? base : empty, () => NOW_S), now);
  it('values shares in the wallet and locked deposits, each once, and says how the money comes back', async () => {
    const r = await chains()(WALLET); expect(r).toMatchObject({ status: 'ok', warnings: [], accounts: [] }); expect(r.shares.map(s => [s.name, Math.round(s.valueUsd! * 100) / 100])).toEqual([['gETH on Arbitrum', 3_712], ['gUSDC on Arbitrum', 1_378.62], ['Locked gUSDC on Arbitrum', 689.31], ['Locked gUSDC on Arbitrum', 689.31]]);
    const [eth, usdc, first, second] = r.shares as [typeof r.shares[0], typeof r.shares[0], typeof r.shares[0], typeof r.shares[0]];
    expect(eth).toMatchObject({ holds: [{ symbol: 'WETH', stable: false }], wayOut: 'Ask for it, and collect it in the next period, only in that period. A period is about 3 days' }); expect(usdc.notes[1]).toBe('You asked for 400 of them back. 150 can be collected now, before this period ends.'); expect(usdc.wayOut).toContain('3 periods later');
    expect(usdc.token).toEqual({ chain: 'Arbitrum', address: expect.stringMatching(/^0xd3443/i) }); expect(first.token).toBeUndefined(); expect(new Set(r.shares.map(s => s.id)).size).toBe(4);
    const locked = [first, second].sort((a, b) => (b.freeOn ?? 0) - (a.freeOn ?? 0)); expect(locked[0]!.freeOn).toBe(NOW + 265 * DAY * 1000); expect(locked[1]).toMatchObject({ freeOn: null }); expect(locked[1]!.wayOut).toContain('The lock is over'); expect(first.paidUsd).toBeCloseTo(599.4); expect(first.resultUsd).toBeCloseTo(689.31 - 599.4);
  });
  it('is silent about an empty wallet, names a network that fails, and never takes a missing answer for nothing', async () => {
    expect(await chains(empty)(WALLET)).toMatchObject({ status: 'ok', warnings: [], shares: [] });
    const partly = await chains(say, () => null)(WALLET); expect(partly.status).toBe('partial'); expect(partly.warnings).toEqual(['The pools of Gains on Base did not answer. What the wallet has there is not in the total.']); expect(partly.shares).toHaveLength(4);
    const blind = await chains((t, fn, args, b) => fn === 'getLockedDeposit' || fn === 'getCollateralPriceUsd' ? null : say(t, fn, args, b))(WALLET); expect(blind.warnings.join(' ')).toMatch(/locked deposit.*could not be valued/); expect(blind.shares.every(s => s.valueUsd === null)).toBe(true);
  });
});

describe('The pool of Ostium', () => {
  const POOL = '0x20d419a8e12c45f88fda7c5760bb6923cee27f98', LAST = 10, WAITS = 13, facts = { settled: 0.4, scale: 0.5 };
  // Settled withdrawal on day 4, one called off on day 6, one that waits; a deposit half taken on day 5, one that waits.
  const outs: Record<number, number> = { 4: 100, 6: 50, [WAITS]: 200 }, ins: Record<number, number> = { 5: 80, 11: 70 };
  const say: Say = (target, fn, args): Answer | undefined => {
    const d = Number(args.at(-1) ?? 0); switch (fn) {
      case 'lastSettlementId': return LAST; case 'withdrawSettlementDelay': return 2; case 'shareToAssetsPrice': return units(0.36, 18); case 'balanceOf': return target === POOL ? units(1_000, 6) : 1n;
      case 'pendingWithdrawRequest': return units(outs[d] ?? 0, 6); case 'pendingDepositRequest': return units(ins[d] ?? 0, 6); case 'settlementShareToAssetsPrice': return d <= LAST ? units(facts.settled, 18) : 0n; case 'settlementAllocationScaleP': return d <= LAST ? units(facts.scale, 18) : 0n; case 'totalAssetsToDeposit': return 1n; case 'totalSharesToWithdraw': return d === 6 ? 0n : 1n;
      case 'tokenOfOwnerByIndex': return 7n; case 'getLockedDeposit': return { owner: WALLET, shares: units(500, 6), assetsDeposited: units(490, 6), assetsDiscount: 0n, atTimestamp: NOW_S - 10 * DAY, lockDuration: 30 * DAY }; default: return undefined;
    }
  };
  const read = (s: Say = say, price: number | null = 1) => createOstium(() => fakeChain(ostiumAbi, s, () => NOW_S), async () => price, now)(WALLET);
  it('counts shares, money on its way in and out, and locked deposits, each at the price that holds for it', async () => {
    const r = await read(), by = Object.fromEntries(r.shares.map(s => [s.name, s])); expect(r).toMatchObject({ status: 'ok', warnings: [] }); expect(by['OLP']!.valueUsd).toBeCloseTo(360); expect(by['OLP']!.wayOut).toBe('Ask for it, and collect it after 3 daily settlements');
    expect(by['OLP on its way out']!.valueUsd).toBeCloseTo(72); // A settled day keeps its own price, one that was called off gives the shares back.
    expect(by['OLP that was paid out']!.valueUsd).toBeCloseTo(100 * 0.4 + 50 * 0.36); expect(by['Deposit that waits for the pool']!.valueUsd).toBeCloseTo(70); expect(by['New OLP']!.valueUsd).toBeCloseTo(40 / 0.4 * 0.36 + 40);
    expect(by['Locked OLP']).toMatchObject({ freeOn: NOW + 20 * DAY * 1000 }); expect(by['Locked OLP']!.resultUsd).toBeCloseTo(180 - 490); expect(r.shares.filter(s => s.token)).toHaveLength(1);
  });
  it('is silent about an empty wallet and says what it could not read or value', async () => {
    expect(await read((t, fn, args, b) => /balanceOf|Request$/.test(fn) ? 0n : say(t, fn, args, b))).toMatchObject({ status: 'ok', shares: [] }); await expect(read((t, fn, args, b) => fn === 'balanceOf' && t === POOL ? null : say(t, fn, args, b))).rejects.toThrow('Ostium did not answer');
    const blind = await read(say, null); expect(blind.status).toBe('partial'); expect(blind.shares.every(s => s.valueUsd === null)).toBe(true); expect((await read((t, fn, args, b) => fn === 'getLockedDeposit' ? null : say(t, fn, args, b))).warnings[0]).toContain('locked OLP deposit');
  });
});

describe('ALP, a pool of Aster', () => {
  const POOL = '0x4e47057f45adf24ba41375a175da0357cb3480e5', part = (tokenAddress: string, usd: number) => ({ tokenAddress, value: 0n, decimals: 18, valueUsd: units(usd, 18), targetWeight: 0, feeBasisPoints: 0, taxBasisPoints: 0, dynamicFee: false });
  const say = (held: number, staked: number): Say => (t, fn) => { switch (fn) { case 'balanceOf': return units(held, 18); case 'stakeOf': return units(staked, 18); case 'alpPrice': return units(1.75, 8); case 'coolingDuration': return 172_800n; case 'symbol': return 'XYZ'; case 'totalValue': return [part('0x2170ed0880ac9a755fd29b2688956bd959f933f8', 250), part('0x5a110fc00474038f6c02e89c707d638602ea44b5', 750)]; default: return undefined; } };
  const alp = (s: Say) => createAlp(() => fakeChain(alpAbi, s, () => NOW_S), now), main = async (): Promise<ExchangeResult> => ({ exchange: 'aster', url: '', status: 'ok', updatedAt: '', warnings: [], accounts: [], shares: [] });
  it('counts staked shares too, and says what the pool holds', async () => {
    const r = await withAlp(main, alp(say(100, 300)))(WALLET); expect(r).toMatchObject({ status: 'ok', warnings: [] }); expect(r.shares[0]).toMatchObject({ name: 'ALP', amount: 400, token: { address: expect.stringMatching(/^0x4e4705/i) }, wayOut: '48 hours after the last deposit, for a small fee' }); expect(r.shares[0]!.valueUsd).toBeCloseTo(700); expect(r.shares[0]!.notes[0]).toContain('300 of them are staked');
    expect(r.shares[0]!.holds!.map(h => [h.symbol, Math.round(h.usd), h.stable])).toEqual([['ETH', 175, false], ['USDF', 525, true]]); expect((await withAlp(main, alp(say(0, 0)))(WALLET)).shares).toEqual([]);
  });
  it('shows the pool when Aster’s service is down, and Aster when the pool can’t be read', async () => {
    const down = async (): Promise<ExchangeResult> => { throw new Error('down'); }; expect(await withAlp(down, alp(say(1, 0)))(WALLET)).toMatchObject({ status: 'partial', warnings: ['Aster did not answer. The trading account is not in the total.'], shares: [{ name: 'ALP' }] }); await expect(withAlp(down, alp(say(0, 0)))(WALLET)).rejects.toThrow('down');
    const part = await withAlp(main, alp((t, fn, a, b) => fn === 'stakeOf' && t !== POOL ? null : say(1, 0)(t, fn, a, b)))(WALLET); expect(part.status).toBe('partial'); expect(part.shares).toHaveLength(1);
  });
});
