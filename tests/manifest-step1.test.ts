import { encodeAbiParameters, encodeEventTopics } from 'viem';
import { describe, expect, it } from 'vitest';
import { descriptionProblems, protocolDescriptions } from '../server/protocol-descriptions.js';
import { historyAbi } from '../server/tx-history/abi.js';
import { createChainReads, type ChainReads } from '../server/tx-history/chain-reads.js';
import { interpretTransaction } from '../server/tx-history/interpret.js';
import { nativeTransactionIn, unexplainedBlocks } from '../server/tx-history/missing.js';
import { amountOf, createOnchainReader, type MeasuredAmount } from '../server/tx-history/onchain.js';
import { believableRates, describedShare, withoutSpikes, type PriceBook } from '../server/tx-history/prices.js';
import { rebuildNetwork } from '../server/tx-history/rebuild.js';
import { RpcError, type Rpc } from '../server/tx-history/rpc.js';
import { holdingKey, type ChainTx, type InterpretedTx, type Location } from '../server/tx-history/types.js';
// Manifest step 1: balances counted on chain, nothing before it was opened, coins that add up, no impossible yield.
const W = '0x5ca1ab1e0000000000000000000000000000beef', USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', GHO = '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f';
const DAY = 86_400, SEP = Date.UTC(2026, 8, 1) / 1000, OCT = Date.UTC(2026, 9, 1) / 1000, flat: PriceBook = { gaps: [], rateSources: {}, price: () => 1, rate: () => null };
const event = (timestamp: number, block: number, deltas: [string, string, number][], extra: Partial<InterpretedTx> = {}): InterpretedTx => ({ network: 'ethereum', hash: `0x${block}`, block, index: 0, timestamp, category: 'Position', deltas: new Map(deltas.map(([l, t, v]) => [holdingKey('ethereum', l, t), v])), rates: [], opened: [], notes: [], ...extra });
const run = (input: Partial<Parameters<typeof rebuildNetwork>[0]>) => rebuildNetwork({ network: 'ethereum', events: [], holdings: new Map(), anchorTime: OCT, boundaries: [SEP], prices: flat, anchorRates: new Map(), rateLinks: new Map(), locations: new Map(), ...input });
const measured = (rows: [string, string, MeasuredAmount][], time = SEP) => new Map([[time, rows.reduce((m, [l, t, a]) => m.set(l, (m.get(l) ?? new Map()).set(t, a)), new Map<string, Map<string, MeasuredAmount>>())]]);
/** Everything the month explains, so the rest is Not classified. */
const unexplained = (r: ReturnType<typeof run>, month = '2026-09') => { const m = r.months[month]!; return r.snapshots.at(-1)!.valueUsd - r.snapshots[0]!.valueUsd - m.moneyInOut - m.market - m.interestEarned - m.interestPaid - m.savingsYield - m.rewards - m.swaps - m.gas - m.smartVault; };

describe('balances counted on chain at month starts', () => {
  const loan = `morpho:0xcore:0xid`;
  it('a small first deposit before a big one is a deposit, not interest', () => {
    // 1,000 supplied and 860 borrowed on day 3, then 39,000 and 33,000 on day 4.
    const r = run({ events: [event(SEP + 3 * DAY, 1, [['wallet', USDC, -1_000], [loan, USDC, 1_000], [loan, GHO, -860], ['wallet', GHO, 860]]), event(SEP + 4 * DAY, 2, [['wallet', USDC, -39_000], [loan, USDC, 39_000], [loan, GHO, -33_000], ['wallet', GHO, 33_000]])],
      holdings: new Map([[holdingKey('ethereum', loan, USDC), 40_000], [holdingKey('ethereum', loan, GHO), -33_860], [holdingKey('ethereum', 'wallet', GHO), 33_860]]), measuredAt: measured([[loan, USDC, { amount: 0, accrues: true }], [loan, GHO, { amount: 0, accrues: true }]]) });
    const m = r.months['2026-09']!; expect(r.gaps).toEqual([]); expect(m.interestEarned).toBeCloseTo(0, 6); expect(m.interestPaid).toBeCloseTo(0, 6); expect(unexplained(r)).toBeCloseTo(0, 6);
  });
  it('a reward paid in several coins counts what has a price', () => {
    const prices: PriceBook = { ...flat, price: (_n, t) => t === GHO ? null : 1 }, r = run({ prices, events: [event(SEP + DAY, 1, [['wallet', USDC, 900], ['wallet', GHO, 3]], { category: 'Reward' })], holdings: new Map([[holdingKey('ethereum', 'wallet', USDC), 900], [holdingKey('ethereum', 'wallet', GHO), 3]]) });
    expect(r.months['2026-09']!.rewards).toBe(900); expect(r.months['2026-09']!.unresolved).toBe(0);
    const none = run({ prices: { ...flat, price: () => null }, events: [event(SEP + DAY, 1, [['wallet', GHO, 3]], { category: 'Reward' })], holdings: new Map([[holdingKey('ethereum', 'wallet', GHO), 3]]) }); expect(none.months['2026-09']!.unresolved).toBe(1);
  });
  it('takes loan interest from the debt itself, not from the last rate seen', () => {
    // The last rate seen was 24.9% a year; the debt on chain grew by 700 in the month.
    const r = run({ holdings: new Map([[holdingKey('ethereum', loan, USDC), -100_700]]), anchorRates: new Map([[holdingKey('ethereum', loan, USDC), { supply: null, borrow: 0.249 }]]), measuredAt: measured([[loan, USDC, { amount: -100_000, accrues: true }]]) });
    expect(r.months['2026-09']!.interestPaid).toBeCloseTo(-700, 2);
    expect(r.snapshots[0]!.valueUsd).toBeCloseTo(-100_000, 6);
    expect(r.usage.find(u => u.location === loan)!.earnedUsd).toBeCloseTo(-700, 2);
    expect(r.gaps).toEqual([]); expect(unexplained(r)).toBeCloseTo(0, 4);
  });
  it('corrects the interest of a loan opened during the month on the loan itself', () => {
    // Borrowed 100,000 on 10 Sep, 400 of interest on chain by the end; the last rate seen (24.9%) would have said 1,350.
    const r = run({ holdings: new Map([[holdingKey('ethereum', loan, USDC), -100_400], [holdingKey('ethereum', 'wallet', USDC), 100_000]]), anchorRates: new Map([[holdingKey('ethereum', loan, USDC), { supply: null, borrow: 0.249 }]]),
      events: [event(SEP + 9 * DAY, 10, [[loan, USDC, -100_000], ['wallet', USDC, 100_000]])] });
    expect(r.months['2026-09']!.interestPaid).toBeCloseTo(-400, 6); expect(r.months['2026-09']!.interestEarned).toBe(0);
    expect(r.usage.find(u => u.location === loan)!.earnedUsd).toBeCloseTo(-400, 6);
    expect(r.snapshots[0]!.valueUsd).toBeCloseTo(0, 6); expect(unexplained(r)).toBeCloseTo(0, 6);
  });
  it('leaves an amount no interest can explain in Not classified', () => {
    const r = run({ holdings: new Map([[holdingKey('ethereum', loan, USDC), -100_000]]), measuredAt: measured([[loan, USDC, { amount: -60_000, accrues: true }]]) });
    expect(r.months['2026-09']!.interestPaid).toBeCloseTo(0, 6);
    expect(r.gaps).toMatchObject([{ location: loan, amount: -40_000, usd: -40_000 }]);
    expect(unexplained(r)).toBeCloseTo(-40_000, 4);
    // The same for a debt that shrank without a repayment: interest never lowers a debt.
    expect(run({ holdings: new Map([[holdingKey('ethereum', loan, USDC), -99_000]]), measuredAt: measured([[loan, USDC, { amount: -100_000, accrues: true }]]) }).gaps).toHaveLength(1);
  });
  it('shows no coin before it arrived, and no balance below zero', () => {
    const r = run({ holdings: new Map([[holdingKey('ethereum', 'wallet', USDC), 42_000]]), events: [event(SEP + 9 * DAY, 10, [['wallet', GHO, -500]], { category: 'Transfer out' })],
      measuredAt: measured([['wallet', USDC, { amount: 0, accrues: false }], ['wallet', GHO, { amount: 500, accrues: false }]]) });
    expect(r.snapshots[0]!.holdings).toEqual({ [holdingKey('ethereum', 'wallet', GHO)]: 500 });
    expect(r.gaps).toMatchObject([{ location: 'wallet', token: USDC, usd: 42_000 }]);
    expect(unexplained(r)).toBeCloseTo(42_000, 4);
  });
  it('keeps the replayed figure when a balance could not be read', () => {
    const r = run({ holdings: new Map([[holdingKey('ethereum', loan, USDC), -1000]]), measuredAt: measured([[loan, USDC, { amount: null, accrues: true }]]) });
    expect(r.snapshots[0]!.valueUsd).toBeCloseTo(-1000, 6); expect(r.measured).toEqual({ read: 0, failed: 1 });
  });
  it('books what is left of a Fluid smart vault at its opening as pool income, never as loan interest', () => {
    const id = 'fluid-nft-1234', locations = new Map<string, Location>([[id, { id, label: '#1234', protocol: 'Fluid', kind: 'smart-vault' }]]);
    // 13 Sep: 15,000 GHO and 38,000 USDC in. 20 Sep: 9,000 GHO and 43,800 USDC out. The pool traded one coin for the other and lost 200.
    const events = [event(SEP + 12 * DAY, 10, [['wallet', GHO, -15_000], ['wallet', USDC, -38_000], [id, GHO, 15_000], [id, USDC, 38_000]], { opened: [id] }), event(SEP + 19 * DAY, 20, [['wallet', GHO, 9_000], ['wallet', USDC, 43_800], [id, GHO, -9_000], [id, USDC, -43_800]])];
    const r = run({ events, locations, holdings: new Map([[holdingKey('ethereum', 'wallet', GHO), 9_000], [holdingKey('ethereum', 'wallet', USDC), 43_800]]) }), m = r.months['2026-09']!;
    expect(m.interestPaid + m.interestEarned).toBeCloseTo(0, 6);
    expect(m.smartVault).toBeCloseTo(-200, 6);
    expect(r.snapshots[0]!.valueUsd).toBeCloseTo(53_000, 6); expect(unexplained(r)).toBeCloseTo(0, 6);
  });
  it('reads a contract that did not exist yet as nothing held, and a refused call as unknown', () => {
    expect(amountOf({ success: true, data: '0x' })).toBe(0n);
    expect(amountOf({ success: false })).toBeNull();
    expect(amountOf({ success: true, data: `0x${(7n).toString(16).padStart(64, '0')}` })).toBe(7n);
  });
  it('reads a farm stake and wallet coins in one request per block', async () => {
    const farm = protocolDescriptions.find(d => d.protocol === 'frax-farm')!.instruments[0]!, contract = farm.heldIn!.ethereum![0]!, share = farm.holds!.ethereum![0]!, word = (v: bigint) => v.toString(16).padStart(64, '0');
    const blocks: string[] = [], answer = (values: bigint[]) => { const rows = values.map(v => word(1n) + word(0x40n) + word(32n) + word(v)); return `0x${word(0x20n)}${word(BigInt(rows.length))}${rows.map((_, i) => word(BigInt(rows.length * 32 + i * 128))).join('')}${rows.join('')}`; };
    const archive = { url: '', call: async (_: string, params: unknown[]) => { blocks.push(params[1] as string); return answer([12_288n * 10n ** 18n, 5_000_000n]); } } as unknown as Rpc;
    const reads = { token: async (a: string) => ({ address: a, symbol: 'T', decimals: a === USDC ? 6 : 18 }) } as unknown as ChainReads;
    const at = await createOnchainReader({ network: 'ethereum', wallet: W, archive, reads, wrappedNative: '0xc0', eulerVaults: new Map() }).at(16, [{ location: `held:${contract}`, token: share }, { location: 'wallet', token: USDC }]);
    expect(blocks).toEqual(['0x10']);
    expect(at.get(`held:${contract}`)!.get(share)).toEqual({ amount: 12_288, accrues: false });
    expect(at.get('wallet')!.get(USDC)!.amount).toBe(5);
  });
});

describe('coins must add up', () => {
  it('finds the block of a transfer the known transactions do not show', async () => {
    const balance = (b: number) => b < 137 ? 100 : b < 400 ? 42_100 : 42_050; // +42,000 in block 137, a known −50 in block 400
    let reads = 0;
    const found = await unexplainedBlocks([{ block: 0, amount: 100 }, { block: 1000, amount: 42_050 }], [{ block: 400, amount: -50 }], async b => { reads++; return balance(b); }, 1);
    expect(found).toEqual([{ block: 137, amount: 42_000 }]); expect(reads).toBeLessThan(25);
  });
  it('finds several, and stops quietly when a balance cannot be read', async () => {
    const balance = (b: number) => (b >= 10 ? 5 : 0) + (b >= 700 ? 7 : 0);
    expect((await unexplainedBlocks([{ block: 0, amount: 0 }, { block: 1000, amount: 12 }], [], async b => balance(b), 0.5)).map(f => f.block).sort((a, b) => a - b)).toEqual([10, 700]);
    expect(await unexplainedBlocks([{ block: 0, amount: 0 }, { block: 1000, amount: 12 }], [], async () => null, 0.5)).toEqual([]);
    expect(await unexplainedBlocks([{ block: 0, amount: 3 }, { block: 9, amount: 3.2 }], [], async () => 3, 0.5)).toEqual([]);
  });
  it('names the transaction behind a native coin that left no event, and never guesses between two', async () => {
    const other = '0x1111111111111111111111111111111111111111', rpc = (transactions: unknown[]) => ({ url: '', call: async () => ({ transactions }) }) as unknown as Rpc, row = (hash: string, from: string, to: string, value: string, input = '0x') => ({ hash, from, to, value, input });
    expect(await nativeTransactionIn(rpc([row('0xA', other, other, '0x1'), row('0xB', other, W, '0x5')]), W, 1)).toEqual({ hash: '0xb', direct: true });
    const naming = `0xabcd${W.slice(2).padStart(64, '0')}`;
    expect(await nativeTransactionIn(rpc([row('0xC', other, other, '0x0', naming)]), W, 1)).toEqual({ hash: '0xc', direct: false });
    expect(await nativeTransactionIn(rpc([row('0xC', other, other, '0x0', naming), row('0xD', other, other, '0x0', naming)]), W, 1)).toBeNull();
  });
});

describe('contracts are what they answer', () => {
  const word = (hex: string) => `0x${hex.padStart(64, '0')}`;
  it('does not take a coin with a base token (USDai) for a Compound market', async () => {
    // Both answer baseToken(); only the Comet has a utilization. Taken for a Comet, every bridge arrival of the coin was skipped.
    const rpc = (comet: boolean) => ({ url: '', call: async (_: string, params: unknown[]) => { const data = (params[0] as { data: string }).data; if (data.startsWith('0xc55dae63')) return word(USDC.slice(2)); if (comet) return word('1'); throw new RpcError('execution reverted'); } }) as unknown as Rpc;
    expect(await createChainReads(rpc(false)).cometBase(GHO)).toBeNull();
    expect(await createChainReads(rpc(true)).cometBase(GHO)).toBe(USDC);
  });
});

describe('impossible yields and prices are stopped', () => {
  it('drops a feed that was not live yet, and keeps a real write-down', () => {
    const at = (values: number[]) => values.map((p, i) => ({ t: SEP + i * DAY, p }));
    expect(believableRates(at([0.0000001, 0.0000001, 1.1, 1.1005, 1.101])).map(p => p.p)).toEqual([1.1, 1.1005, 1.101]);
    expect(believableRates(at([1.1, 1.101, 0.6, 0.6001])).map(p => p.p)).toEqual([1.1, 1.101, 0.6, 0.6001]);
    expect(believableRates(at([1.1, 5, 1.101, 1.102])).map(p => p.p)).toEqual([1.1, 1.101, 1.102]);
  });
  it('drops a one-sample price spike and keeps a crash', () => {
    const at = (values: number[]) => values.map((p, i) => ({ t: SEP + i * 3600, p }));
    expect(withoutSpikes(at([1, 40, 1.01, 1])).map(p => p.p)).toEqual([1, 1.01, 1]);
    expect(withoutSpikes(at([100, 98, 45, 44])).map(p => p.p)).toEqual([100, 98, 45, 44]);
  });
});

describe('protocol descriptions', () => {
  it('are valid, and name their mistakes', () => {
    expect(protocolDescriptions.length).toBeGreaterThan(0);
    for (const d of protocolDescriptions) expect(descriptionProblems(d)).toEqual([]);
    const good = structuredClone(protocolDescriptions[0]!);
    expect(descriptionProblems({ ...good, instruments: [{ ...good.instruments[0]!, block: 'savings' }] })[0]).toMatch(/unknown block/);
    const base = { id: 'x', name: 'X', block: 'deposit', position: 'wallet', evidence: 'https://x' }, problems = (extra: object) => descriptionProblems({ ...good, instruments: [{ ...base, ...extra }] }).join(' | ');
    expect(problems({})).toBe('');
    expect(problems({ name: '' })).toMatch(/name is missing/);
    expect(problems({ position: 'held' })).toMatch(/heldIn goes with position held/);
    expect(problems({ position: 'held', heldIn: { ethereum: [`0x${'a'.repeat(40)}`] } })).toMatch(/heldIn needs holds.*heldIn needs a balance read/);
    expect(problems({ position: 'wallet', payer: { ethereum: [`0x${'b'.repeat(40)}`] } })).toMatch(/payer goes with heldIn/);
    expect(problems({ position: 'held', heldIn: { ethereum: [`0x${'a'.repeat(40)}`] }, holds: { ethereum: [`0x${'b'.repeat(40)}`] }, balance: { read: 'balanceOf(address)', args: ['token'], take: [0], values: 1 } })).toMatch(/must name the wallet/);
    expect(problems({ tokens: { ethereum: ['0xABC'] } })).toMatch(/lower-case addresses/);
    expect(problems({ evidence: 'checked by hand' })).toMatch(/must be a link/);
    expect(problems({ yields: 5 })).toMatch(/unknown field yields/);
  });
  it('value staked AAVE and Fraxlend shares through their underlying token', () => {
    expect(describedShare('ethereum', '0x4da27a545c0c5b758a6ba100e3a049001de870f5')).toMatchObject({ read: 'previewRedeem(uint256)', underlying: '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9' });
    expect(describedShare('ethereum', USDC)).toBeNull();
  });
  it('keep tokens staked in a described farm in the wallet’s net value', async () => {
    const farm = protocolDescriptions.find(d => d.protocol === 'frax-farm')!.instruments[0]!, contract = farm.heldIn!.ethereum![0]!, share = farm.holds!.ethereum![0]!;
    const topics = encodeEventTopics({ abi: historyAbi, eventName: 'Transfer', args: { from: W, to: contract } as never }) as string[];
    const log = { address: share, topics, data: encodeAbiParameters([{ type: 'uint256' }], [7_250n * 10n ** 18n]), logIndex: '0x0', transactionHash: '0xaa', blockNumber: '0x1' };
    const tx: ChainTx = { network: 'ethereum', hash: '0xaa', block: 1, index: 0, timestamp: SEP, tx: { hash: '0xaa', from: W, to: contract, value: '0x0', input: '0x', transactionIndex: '0x0', blockNumber: '0x1', gasPrice: '0x0' }, receipt: { transactionHash: '0xaa', status: '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs: [log], blockNumber: '0x1', transactionIndex: '0x0', from: W, to: contract } };
    const none = async () => null, reads = { token: async (a: string) => ({ address: a, symbol: 'T', decimals: 18 }), aaveUnderlying: none, aavePool: none, cometBase: none, eulerVault: none, eulerDebtVault: none } as unknown as ChainReads;
    const e = await interpretTransaction(tx, { wallet: W, network: 'ethereum', reads, wrappedNative: '0xc0', isSpam: () => false, locations: new Map(), rateLinks: new Map() });
    expect(e.category).toBe('Position');
    expect(e.deltas.get(holdingKey('ethereum', `held:${contract}`, share))).toBeCloseTo(7_250, 6);
  });
});
