import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type AbiEvent } from 'viem';
import { describe, expect, it } from 'vitest';
import networks from '../config/bridge-networks.json' with { type: 'json' };
import { bridgeMessage, HYPERLIQUID_BRIDGE, onwardNetwork } from '../server/tx-history/bridge-messages.js';
import { matchBridges } from '../server/tx-history/bridges.js';
import type { ChainReads } from '../server/tx-history/chain-reads.js';
import { interpretTransaction } from '../server/tx-history/interpret.js';
import { firstQuote } from '../server/tx-history/prices.js';
import type { LedgerRow } from '../server/tx-history/rebuild.js';
import { holdingKey, type ChainTx, type InterpretedTx, type Location, type RawLog } from '../server/tx-history/types.js';
import { moneyLine, partyOf, unseenPlaces } from '../server/tx-history/unseen.js';
import { descriptionProblems, protocolDescriptions } from '../server/protocol-descriptions.js';
import { isNetworkId } from '../src/networks.js';
import type { NetworkId } from '../src/types.js';
// Manifest step 4: only people and exchanges are money in or out. Exit queues and bridges are the wallet's own money on its
// way, and an unknown contract or an unread network is shown apart.
const W = '0x5ca1ab1e0000000000000000000000000000beef', BOT = '0x5ca1ab1e0000000000000000000000000000cafe', SHOP = '0x1a1ea23c00000000000000000000000000000001', ZERO = '0x0000000000000000000000000000000000000000';
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', SYRUP = '0x80ac24aa929eaf5013f6436cda2a7ba190f5cc0b', MANAGER = '0x7ad5ffa5fdf509e30186f4609c2f6269f4b6158f', QUEUE = '0x1bc47a0dd0fdab96e9ef982fdf1f34dc6207cfe3';
const AXIS = '0xad958c4c0c90bf0216e0f5472f074a9ab30f595f', OG = '0x29e0fd0771bfab37897e7f9ae8c5eba7caaf0bfd', USDX = '0xa1fa7777974312f7d801a8880714a218f76233f8', UNIT = 10n ** 18n;
const log = (address: string, signature: string, args: Record<string, unknown>): RawLog => {
  const item = parseAbiItem(signature as never) as AbiEvent, plain = item.inputs.filter(i => !i.indexed);
  return { address, topics: encodeEventTopics({ abi: [item], eventName: item.name, args } as never) as string[], data: encodeAbiParameters(plain, plain.map(i => args[i.name!]) as never), logIndex: '0x0', transactionHash: '0x1', blockNumber: '0x1' };
};
const coins = (token: string, from: string, to: string, value: number) => log(token, 'event Transfer(address indexed from, address indexed to, uint256 value)', { from, to, value: BigInt(value) * UNIT });
const raw = (address: string, topics: string[], words: (bigint | string)[] = []): RawLog => ({ address, topics, data: `0x${words.map(w => typeof w === 'string' ? w.replace('0x', '').padStart(64, '0') : w.toString(16).padStart(64, '0')).join('')}`, logIndex: '0x0', transactionHash: '0x1', blockNumber: '0x1' });
const pad = (v: string | bigint) => `0x${(typeof v === 'bigint' ? v.toString(16) : v.replace('0x', '')).padStart(64, '0')}`;
const none = async () => null, reads = { token: async (a: string) => ({ address: a, symbol: a === SYRUP ? 'syrupUSDC' : 'T', decimals: 18 }), aaveUnderlying: none, aavePool: none, cometBase: none, eulerVault: none, eulerDebtVault: none, erc4626Asset: none } as unknown as ChainReads;
const state = () => ({ locations: new Map<string, Location>(), queued: new Map<string, number[]>() });
const read = (logs: RawLog[], from = W, s = state(), network: NetworkId = 'ethereum') => interpretTransaction({ network, hash: '0x1', block: 1, index: 0, timestamp: 1, tx: { hash: '0x1', from, to: SHOP, value: '0x0', input: '0x', transactionIndex: '0x0', blockNumber: '0x1' },
  receipt: { transactionHash: '0x1', status: '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs, blockNumber: '0x1', transactionIndex: '0x0', from, to: SHOP } } as ChainTx, { wallet: W, network, reads, wrappedNative: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', isSpam: () => false, rateLinks: new Map(), ...s });
const at = (l: string, t: string) => holdingKey('ethereum', l, t);

describe('an exit queue', () => {
  const asked = (version: 'uint128' | 'uint256', shares: number, owner = W) => log(QUEUE, `event RequestCreated(${version} indexed requestId, address indexed owner, uint256 shares)`, { requestId: 7n, owner, shares: BigInt(shares) * UNIT });
  const paid = (version: 'uint128' | 'uint256', shares: number, assets: number) => log(QUEUE, `event RequestProcessed(${version} indexed requestId, address indexed owner, uint256 shares, uint256 assets)`, { requestId: 7n, owner: W, shares: BigInt(shares) * UNIT, assets: BigInt(assets) * UNIT });
  it.each(['uint128', 'uint256'] as const)('keeps Maple shares for the wallet until somebody else’s transaction pays (%s events)', async version => {
    const out = await read([coins(SYRUP, W, MANAGER, 100), coins(SYRUP, MANAGER, QUEUE, 100), asked(version, 100)]);
    expect(out.category).toBe('Position'); expect(out.deltas.get(at(`redeem:${QUEUE}`, SYRUP))).toBe(100); expect(out.deltas.get(at('wallet', SYRUP))).toBe(-100);
    const back = await read([paid(version, 100, 114), coins(SYRUP, QUEUE, ZERO, 100), coins(USDC, SYRUP, W, 114)], BOT);
    expect(back.category).toBe('Position'); expect(back.deltas.get(at(`redeem:${QUEUE}`, SYRUP))).toBe(-100); expect(back.deltas.get(at('wallet', USDC))).toBe(114);
  });
  it('gives the shares back when the request is cancelled, and ignores other people’s requests', async () => {
    const e = await read([coins(SYRUP, QUEUE, W, 100)]); expect(e.category).toBe('Position'); expect(e.deltas.get(at(`redeem:${QUEUE}`, SYRUP))).toBe(-100);
    expect([...(await read([asked('uint128', 5, BOT)], BOT)).deltas]).toEqual([]);
  });
  it('that only says how much it paid takes the oldest request, or what was paid when the request is older than the history', async () => {
    const s = state(), ask = (shares: number) => log(AXIS, 'event WithdrawalRequested(uint256 shares, address indexed holderAddr, address indexed receiverAddr)', { shares: BigInt(shares) * UNIT, holderAddr: W, receiverAddr: W });
    const pay = (usdx: number) => [log(AXIS, 'event WithdrawalProcessed(uint256 assetsAmount, address indexed receiverAddr)', { assetsAmount: BigInt(usdx) * UNIT, receiverAddr: W }), coins(USDX, AXIS, W, usdx)];
    await read([ask(500), coins(OG, W, AXIS, 500)], W, s); await read([ask(20), coins(OG, W, AXIS, 20)], W, s);
    expect((await read(pay(504), BOT, s)).deltas.get(at(`redeem:${AXIS}`, OG))).toBe(-500); expect(s.queued.get(`redeem:${AXIS}`)).toEqual([20]);
    expect((await read(pay(504), BOT)).deltas.get(at(`redeem:${AXIS}`, USDX))).toBe(-504);
  });
  it('is described by its events, checked before use', () => {
    const maple = structuredClone(protocolDescriptions.find(d => d.protocol === 'maple')!), queue = maple.instruments.find(i => i.queue)!;
    expect(descriptionProblems(maple)).toEqual([]);
    queue.queue!.paid = [{ event: 'RequestProcessed(uint128 indexed requestId, address indexed owner)', owner: 'payer' }]; expect(descriptionProblems(maple).join()).toMatch(/queue\.paid must name the owner/);
    queue.queue!.paid = []; expect(descriptionProblems(maple).join()).toMatch(/needs asked and paid/);
  });
});

describe('a bridge message', () => {
  const ID = `0x${'ab'.repeat(32)}`, SOLANA = 124615329519749607n, MONAD = 8481857512324358265n, ETHEREUM = 5009297550715157269n;
  const V2 = '0x371bc2ff0a006f4ef863b1d27a065d4e9f938b6d883eb154572b4aea593b32cc', V2_IN = '0x8c324ce1367b83031769f6a813e3bb4c117aba2185789d66b98b791405be6df2', V16 = '0x192442a2b2adb6a7948f097023cb6b57d29d3a7a5dd33e6666d33c39cc456f32', V16_IN = '0x05665fe9ad095383d018353f4cbcba77e84db27dd215081bbf7cdf9ae6fbe48b';
  it('has the same number on both sides, and names the other network', () => {
    expect(bridgeMessage([raw(SHOP, [V2, pad(MONAD), pad(W), ID])], 'sent', 'ethereum')).toEqual({ id: ID, other: 'monad' });
    expect(bridgeMessage([raw(SHOP, [V2_IN, pad(ETHEREUM), pad(3n), ID], [2n])], 'delivered', 'monad')).toEqual({ id: ID, other: 'ethereum' });
    expect(bridgeMessage([raw(SHOP, [V16, pad(SOLANA), pad(3n)], [32n, ID, 0n])], 'sent', 'ethereum')).toEqual({ id: ID, other: 'Solana' });
    expect(bridgeMessage([raw(SHOP, [V16_IN, pad(ETHEREUM), pad(3n), ID], [2n])], 'delivered', 'arbitrum')).toEqual({ id: ID, other: 'ethereum' });
    const nonce = 99n, sent = log(SHOP, 'event DepositForBurn(uint64 indexed nonce, address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller)', { nonce, burnToken: USDC, amount: 5n, depositor: W, mintRecipient: pad(W), destinationDomain: 3, destinationTokenMessenger: pad(SHOP), destinationCaller: pad(0n) });
    const got = log(SHOP, 'event MessageReceived(address indexed caller, uint32 sourceDomain, uint64 indexed nonce, bytes32 sender, bytes messageBody)', { caller: BOT, sourceDomain: 0, nonce, sender: pad(SHOP), messageBody: '0x' });
    expect(bridgeMessage([sent], 'sent', 'ethereum')).toEqual({ id: 'cctp:ethereum:99', other: 'arbitrum' }); expect(bridgeMessage([got], 'delivered', 'arbitrum')).toEqual({ id: 'cctp:ethereum:99', other: 'ethereum' });
    expect(bridgeMessage([coins(USDC, W, SHOP, 1)], 'sent', 'ethereum')).toBeNull();
  });
  it('that only passes through a network names the one it ends on', () => {
    const call = (...words: bigint[]) => `0xc7c7f5b3${words.map(w => pad(w).slice(2)).join('')}`;
    expect(onwardNetwork(call(128n, 30110n, 5_000_000n, 30168n, 2n), 'arbitrum', 'ethereum')).toBe('Solana');
    expect(onwardNetwork(call(128n, 30110n, 5_000_000n), 'arbitrum', 'ethereum')).toBeNull();
    expect(onwardNetwork(call(30110n, 30168n, 30290n), 'arbitrum', 'ethereum')).toBeNull();
  });
  it('is the one written right after the wallet’s own transfer when one transaction delivers several', async () => {
    const OTHER = `0x${'cd'.repeat(32)}`, one = (id: string, to: string) => [coins(USDC, SHOP, to, 10), raw(SHOP, [V2_IN, pad(MONAD), pad(3n), id], [2n])];
    expect(await read([...one(OTHER, BOT), ...one(ID, W), ...one(OTHER, BOT)], BOT)).toMatchObject({ category: 'Bridge', bridgeGuid: ID, otherNetwork: 'monad' });
  });
  it('is found when an app sends it for the wallet', async () => {
    const burn = log(SHOP, 'event DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller, uint256 maxFee, uint32 indexed minFinalityThreshold, bytes hookData)',
      { burnToken: USDC, amount: 5n, depositor: SHOP, mintRecipient: pad(1n), destinationDomain: 5, destinationTokenMessenger: pad(SHOP), destinationCaller: pad(0n), maxFee: 0n, minFinalityThreshold: 2000, hookData: '0x' });
    expect(await read([coins(USDC, W, SHOP, 250), burn])).toMatchObject({ category: 'Bridge', otherNetwork: 'Solana' });
  });
  it('knows every network DeFiMon reads by DeFiMon’s own id', () => {
    for (const list of [networks.layerzero, networks.cctp, networks.ccip]) for (const name of ['ethereum', 'arbitrum', 'base', 'monad', 'plasma', 'hyperevm', 'avalanche', 'bsc', 'arc', 'polygon', 'optimism']) expect(Object.values(list).filter(v => v === name), name).toHaveLength(1);
    for (const list of [networks.layerzero, networks.cctp, networks.ccip]) for (const name of Object.values(list)) expect(isNetworkId(name.toLowerCase()) && !isNetworkId(name), name).toBe(false);
  });
});

const row = (network: LedgerRow['network'], minutes: number, category: string, usd: number, extra: Partial<LedgerRow> = {}, token = USDC): LedgerRow => ({ network, hash: `0x${network}${minutes}${usd}`, time: 1_790_000_000 + minutes * 60, category, valueUsd: usd, principalUsd: usd, changes: [{ location: 'wallet', token, amount: usd }], notes: [], ...extra });
describe('pairing the two ends', () => {
  const pairsOf = (rows: LedgerRow[], symbol = (_n: string, t: string) => t) => matchBridges(rows, symbol).pairs.map(p => [p.out.principalUsd, p.in.principalUsd, p.how]);
  it('uses the message number before any amount', () => {
    expect(pairsOf([row('plasma', 0, 'Bridge', -1_000, { bridgeGuid: '0xa', otherNetwork: 'ethereum' }), row('ethereum', 1, 'Bridge', 1_000, { bridgeGuid: '0xb', otherNetwork: 'plasma' }), row('ethereum', 90, 'Bridge', 990, { bridgeGuid: '0xa', otherNetwork: 'plasma' })])).toEqual([[-1_000, 990, 'guid']]);
  });
  it('sees an order filled on another network that returns as another coin', () => {
    const order = (minutes: number, usd: number, extra = {}) => row('ethereum', minutes, 'Bridge', usd, { bridgeGuid: `0x${minutes}`, otherNetwork: 'arbitrum', ...extra }, usd < 0 ? 'pyusd' : 'susdai');
    expect(pairsOf([order(0, -408_133), order(4, 407_396), order(10, -354_795), order(15, 354_154), order(40, -232_893)])).toEqual([[-408_133, 407_396, 'order'], [-354_795, 354_154, 'order']]);
    // What came from a different network is not the answer to this order.
    expect(pairsOf([order(0, -1_000), order(4, 1_000, { otherNetwork: 'base' })])).toEqual([]);
  });
  it('never pairs a leg with a network it was not sent to', () => {
    expect(pairsOf([row('monad', 0, 'Bridge', -1_000, { otherNetwork: 'X Layer' }), row('ethereum', 16, 'Bridge', 1_000, { otherNetwork: 'X Layer' })])).toEqual([]);
    expect(pairsOf([row('monad', 0, 'Bridge', -1_000, { otherNetwork: 'arbitrum' }), row('ethereum', 16, 'Transfer in', 1_000)])).toEqual([]);
  });
  it('sees a relay: coins go to a contract here, and somebody pays the same coins there', () => {
    const contract = { party: { address: SHOP, contract: true } }, person = { party: { address: BOT, contract: false } };
    expect(pairsOf([row('arbitrum', 0, 'Transfer out', -530, contract, 'native'), row('ethereum', 1, 'Transfer in', 530, person, 'native')], () => 'ETH')).toEqual([[-530, 530, 'relay']]);
    // Paying a person on one network and being paid on another is two payments.
    expect(pairsOf([row('arbitrum', 0, 'Transfer out', -530, person, 'native'), row('ethereum', 1, 'Transfer in', 530, person, 'native')], () => 'ETH')).toEqual([]);
  });
});

describe('a dollar coin without a price yet', () => {
  it('is valued at its first quote when that came within days, never at an assumed $1', () => {
    const day = 86_400, quotes = [{ t: 100 * day, p: 0.9998 }, { t: 101 * day, p: 1 }];
    expect(firstQuote(quotes, 97 * day)).toBe(0.9998); expect(firstQuote(quotes, 80 * day)).toBeNull(); expect(firstQuote(quotes, 100.5 * day)).toBeNull(); expect(firstQuote([], 0)).toBeNull();
  });
});

describe('money in and money out', () => {
  it('an airdrop paid by its contract is a reward, not money from an unknown contract', async () => {
    const claim = log(SHOP, 'event ClaimInstant(uint256 index, address indexed recipient, uint128 amount, address to, bool viaSig)', { index: 1n, recipient: W, amount: 5n, to: W, viaSig: false });
    expect((await read([coins(USDC, SHOP, W, 5), claim], BOT)).category).toBe('Reward');
  });
  it('count only people and exchanges; everything else that left is out of view, not spent', () => {
    const person = { address: BOT, contract: false }, contract = { address: SHOP, contract: true };
    expect(moneyLine({ category: 'Transfer out', party: person }, -5)).toBe('money-out'); expect(moneyLine({ category: 'Transfer in', party: person }, 5)).toBe('money-in'); expect(moneyLine({ category: 'Transfer in' }, 5)).toBe('money-in');
    expect(moneyLine({ category: 'Transfer out', party: contract }, -5)).toBe('unseen'); expect(moneyLine({ category: 'Transfer in', party: contract }, 5)).toBe('unseen');
    expect(moneyLine({ category: 'Bridge', otherNetwork: 'Solana' }, -5)).toBe('unseen'); expect(moneyLine({ category: 'Bridge', otherNetwork: 'arbitrum' }, -5)).toBe('unseen'); expect(moneyLine({ category: 'Bridge' }, 5)).toBe('unseen');
    // DeFiMon reads Arbitrum, and this wallet sent nothing from there: somebody else did.
    expect(moneyLine({ category: 'Bridge', otherNetwork: 'arbitrum' }, 5)).toBe('money-in');
  });
  it('name the other side: the coin’s sender, the caller who sent the money along, or the contract', async () => {
    const known = async (a: string) => a === SHOP, tx = (from: string, to: string, value = 0n) => ({ from, to, value: `0x${value.toString(16)}` }) as ChainTx['tx'];
    const e = (deltas: [string, number][], extra: Partial<InterpretedTx> = {}) => ({ category: 'Transfer in', deltas: new Map(deltas.map(([t, v]) => [at('wallet', t), v])), ...extra }) as InterpretedTx;
    expect(await partyOf(e([[USDC, 9]], { parties: [BOT] }), tx(SHOP, USDC), W, known)).toEqual({ address: BOT, contract: false });
    expect(await partyOf(e([['native', 2]]), tx(BOT, SHOP, 2n * UNIT), W, known)).toEqual({ address: BOT, contract: false });
    expect(await partyOf(e([['native', 2]]), tx(BOT, SHOP), W, known)).toEqual({ address: SHOP, contract: true });
    expect(await partyOf(e([['native', 2]]), tx(BOT, W, 2n * UNIT), W, known)).toEqual({ address: BOT, contract: false });
    // Coins burned from the wallet to pay a debt: the contract it called stands for the other side.
    expect(await partyOf(e([[USDC, -9], ['native', -0.01]], { category: 'Swap', gasNative: 0.01, parties: [] }), tx(W, SHOP), W, known)).toEqual({ address: SHOP, contract: true });
    expect(await partyOf(e([[USDC, -9], [SYRUP, 8]], { category: 'Swap', parties: [SHOP] }), tx(W, SHOP), W, known)).toBeNull();
    expect(await partyOf(e([[USDC, 9]], { parties: [SHOP] }), tx(BOT, SHOP), W, async () => null)).toBeNull();
  });
  it('list where the money is that DeFiMon can’t follow, with what came back', () => {
    const shop = { line: 'unseen' as const, party: { address: SHOP, contract: true } }, solana = { line: 'unseen' as const, otherNetwork: 'Solana' };
    const paired = [row('ethereum', 50, 'Bridge', -70, { line: 'unseen', otherNetwork: 'arbitrum' }), row('arbitrum', 51, 'Bridge', 70, { line: 'unseen' })] as const;
    const places = unseenPlaces([row('ethereum', 5, 'Swap', 50_010, shop), row('ethereum', 0, 'Transfer out', -50_000, shop), row('arbitrum', 9, 'Bridge', -300_000, solana), row('ethereum', 12, 'Bridge', -10_000, solana), row('ethereum', 20, 'Transfer out', -9, { line: 'money-out' }), ...paired], [{ out: paired[0], in: paired[1], how: 'guid' }], () => 'TokenSale');
    expect(places).toMatchObject([{ kind: 'network', name: 'Solana', sentUsd: 310_000, receivedUsd: 0, transactions: 2 }, { kind: 'contract', name: 'TokenSale', address: SHOP, sentUsd: 50_000, receivedUsd: 50_010, transactions: 2 }]); expect(places).toHaveLength(2);
  });
});

describe('Hyperliquid’s own bridge on Arbitrum', () => {
  it('is a bridge to the exchange in both directions, and an ordinary address anywhere else', async () => {
    expect(await read([coins(USDC, HYPERLIQUID_BRIDGE, W, 699)], BOT, state(), 'arbitrum')).toMatchObject({ category: 'Bridge', otherNetwork: 'hyperliquid' });
    expect(await read([coins(USDC, W, HYPERLIQUID_BRIDGE, 500)], W, state(), 'arbitrum')).toMatchObject({ category: 'Bridge', otherNetwork: 'hyperliquid' });
    expect((await read([coins(USDC, HYPERLIQUID_BRIDGE, W, 699)], BOT)).category).toBe('Transfer in');
  });
  it('pairs with the exchange’s record written seconds later, and leaves an equal transfer over Circle to its own pair', () => {
    const row = (network: LedgerRow['network'], time: number, usd: number, otherNetwork?: string): LedgerRow => ({ network, hash: `${network}${time}`, time, category: 'Bridge', valueUsd: usd, principalUsd: usd, changes: [{ location: network === 'hyperliquid' ? 'hypercore' : 'wallet', token: 'usdc', amount: usd }], notes: [], ...(otherNetwork ? { otherNetwork } : {}) });
    const { pairs, unmatched } = matchBridges([row('arbitrum', 1_000, 600_000, 'hyperliquid'), row('hyperliquid', 1_008, -600_001, 'arbitrum'), row('hyperliquid', 4_000, -600_000), row('arbitrum', 4_009, 600_000, 'hyperevm'), row('base', 9_000, -50, 'arbitrum'), row('arbitrum', 8_995, 50, 'base')], () => 'USDC');
    expect(pairs.map(p => [p.out.time, p.in.time])).toEqual([[1_008, 1_000], [4_000, 4_009]]);
    // Between two networks nothing arrives before it was sent.
    expect(unmatched.map(r => r.time).sort()).toEqual([8_995, 9_000]);
  });
});
