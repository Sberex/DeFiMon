import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, pad, parseAbi, parseAbiItem, toFunctionSelector, toHex, type AbiEvent, type Hex } from 'viem';
import { MULTICALL3 } from '../server/lean-multicall';
import { describeHolding, rewardClaim } from '../server/protocol-descriptions';
import { keepExchangedTokens, type HistoryTransfer, type TokenVerdict } from '../server/spam-tokens';
import { alchemyWalletTransactions } from '../server/tx-history/alchemy';
import type { ChainReads } from '../server/tx-history/chain-reads';
import { interpretTransaction } from '../server/tx-history/interpret';
import { presentAddresses } from '../server/tx-history/labels';
import { DAI, VAT_ADDRESS, vaultAmount, vaultCalls } from '../server/tx-history/maker-vaults';
import { createOnchainReader } from '../server/tx-history/onchain';
import { withEarlyNode, type Rpc } from '../server/tx-history/rpc';
import { loanLocation, synthetixLoans } from '../server/tx-history/synthetix';
import { holdingKey, type ChainTx, type Location, type RawLog } from '../server/tx-history/types';

/** Places that wallets used in 2017–2023 and hardly anybody uses now: a full history has to know them. */
const W = '0x5ca1ab1e0000000000000000000000000000beef', ZERO = `0x${'0'.repeat(40)}`, WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', UNIT = 10n ** 18n, u = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
const log = (address: string, event: string, args: Record<string, unknown>): RawLog => {
  const item = parseAbiItem(`event ${event}` as never) as AbiEvent, rest = item.inputs.filter(i => !i.indexed);
  return { address, topics: encodeEventTopics({ abi: [item], eventName: item.name, args } as never) as string[], data: encodeAbiParameters(rest, rest.map(i => args[i.name!]) as never), logIndex: '0x0', transactionHash: '0x', blockNumber: '0x1' };
};
const move = (token: string, from: string, to: string, value: bigint) => log(token, 'Transfer(address indexed from, address indexed to, uint256 value)', { from, to, value });
const none = async () => null;
const reads = (more: object = {}) => ({ token: async (a: string) => ({ address: a, symbol: a === WETH ? 'WETH' : a === DAI ? 'DAI' : 'COIN', decimals: 18 }), aaveUnderlying: none, aavePool: none, cometBase: none, eulerVault: none, eulerDebtVault: none, curveLoan: none, fraxlendPair: none, makerCoin: none, makerRate: none, ...more }) as unknown as ChainReads;
async function book(to: string, logs: RawLog[], options: { value?: bigint; from?: string; reads?: ChainReads; queued?: Map<string, number[]>; input?: string; network?: 'ethereum' | 'optimism' } = {}) {
  const locations = new Map<string, Location>(), from = options.from ?? W, network = options.network ?? 'ethereum';
  const tx: ChainTx = { network, hash: '0x1', block: 1, index: 0, timestamp: 1_600_000_000, tx: { hash: '0x1', from, to, value: toHex(options.value ?? 0n), input: options.input ?? '0x', transactionIndex: '0x0', blockNumber: '0x1', gasPrice: '0x0' },
    receipt: { transactionHash: '0x1', status: '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs, blockNumber: '0x1', transactionIndex: '0x0', from, to } };
  const e = await interpretTransaction(tx, { wallet: W, network, reads: options.reads ?? reads(), wrappedNative: WETH, isSpam: () => false, locations, rateLinks: new Map(), queued: options.queued });
  return { at: (location: string, token: string) => e.deltas.get(holdingKey(network, location, token)) ?? 0, places: [...e.deltas.keys()], locations, category: e.category };
}

describe('MakerDAO vaults', () => {
  const PROXY = `0x${'1d'.repeat(20)}`, URN = `0x${'7f'.repeat(20)}`, ILK = pad(toHex('ETH-A'), { dir: 'right', size: 32 }), id = `maker:${URN}:${ILK}`, RATE = 102n * 10n ** 25n;
  const word = (v: bigint | string) => typeof v === 'string' ? v.slice(2).padStart(64, '0') : BigInt.asUintN(256, v).toString(16).padStart(64, '0');
  /** The note the Vat writes: the call itself, padded to 224 bytes. */
  const frob = (pledged: bigint, loan: bigint): RawLog => ({ address: VAT_ADDRESS, topics: [`0x76088703${'0'.repeat(56)}`, ILK, `0x${word(URN)}`, `0x${word(URN)}`], data: `0x${word(32n)}${word(224n)}76088703${ILK.slice(2)}${word(URN)}${word(URN)}${word(URN)}${word(pledged)}${word(loan)}`.padEnd(2 + 9 * 64, '0'), logIndex: '0x0', transactionHash: '0x', blockNumber: '0x1' });
  const vat = reads({ makerCoin: async (ilk: string) => ilk === ILK ? WETH : null, makerRate: async () => RATE });
  it('books the ETH pledged through the wallet’s proxy and the DAI borrowed with interest', async () => {
    const e = await book(PROXY, [frob(u(10), u(1000 / 1.02)), move(DAI, ZERO, W, u(1000))], { value: u(10), reads: vat });
    expect(e.at(id, WETH)).toBeCloseTo(10, 6); expect(e.at(id, DAI)).toBeCloseTo(-1000, 2); expect(e.at('wallet', DAI)).toBeCloseTo(1000, 6); expect(e.at('wallet', 'native')).toBeCloseTo(-10, 6);
    expect(e.locations.get(id)).toMatchObject({ label: 'MakerDAO vault WETH/DAI', protocol: 'MakerDAO vaults' });
    expect(describeHolding({ network: 'ethereum', location: id, token: DAI, amount: -1 })?.instrument.block).toBe('debt'); expect(describeHolding({ network: 'ethereum', location: id, token: WETH, amount: 1 })?.instrument.block).toBe('deposit');
  });
  it('books coins taken out and a loan paid back', async () => {
    const e = await book(PROXY, [move(DAI, W, PROXY, u(1020)), frob(-u(5), -u(1000))], { reads: vat });
    expect(e.at(id, WETH)).toBeCloseTo(-5, 6); expect(e.at(id, DAI)).toBeCloseTo(1020, 6);
  });
  it('leaves out a vault that somebody else’s transaction changed', async () => { expect((await book(PROXY, [frob(u(5), 0n)], { from: PROXY, reads: vat })).places).toEqual([]); });
  it('reads what a vault holds and owes at a block', () => {
    const words = (...v: bigint[]) => ({ success: true as const, data: `0x${v.map(word).join('')}` as Hex }), results = [words(u(7), u(100)), words(0n, RATE, 0n, 0n, 0n)];
    expect(vaultCalls(id)).toHaveLength(2); expect(vaultAmount(results, 'pledged')).toBe(u(7)); expect(vaultAmount(results, 'loan')).toBe(-u(102)); expect(vaultAmount([{ success: false }, results[1]!], 'loan')).toBeNull();
  });
});

describe('Synthetix loans on Optimism', () => {
  const { snx: SNX, shares: SDS, susd: SUSD, pool: POOL } = synthetixLoans('optimism')!, PAYER = '0x6cd3f878852769e04a723a5f66ca7dd4d9e38a6c', LOCK = '0xfa1df09d8d09d6e8fab2a6c4712fea02ce203e99', FEES = '0x4a16a42407aa491564643e1dfc1fd50af29794ef';
  const owed = (before: number, after: number) => reads({ synthetixDebt: async (_: string, __: string, block: number) => u(block ? after : before) }), run = (to: string, logs: RawLog[], options: object) => book(to, logs, { network: 'optimism', ...options });
  const loan = loanLocation(SNX), taken = loanLocation(POOL);
  it('books sUSD minted against SNX as a loan of the size the chain gives, and never the debt shares as a coin', async () => {
    const e = await run(SNX, [move(SDS, ZERO, W, u(90)), move(SUSD, ZERO, W, u(92))], { reads: owed(100, 192) });
    expect(e.at(loan, SUSD)).toBeCloseTo(-92, 6); expect(e.at('wallet', SUSD)).toBeCloseTo(92, 6); expect(e.places.some(k => k.includes(SDS))).toBe(false); expect(e.category).toBe('Position');
    expect(describeHolding({ network: 'optimism', location: loan, token: SUSD, amount: -92 })).toMatchObject({ protocol: 'synthetix', instrument: { block: 'debt' } });
    const back = await run(SNX, [move(SDS, W, ZERO, u(30)), move(SUSD, W, ZERO, u(31))], { reads: owed(192, 161) });
    expect(back.at(loan, SUSD)).toBeCloseTo(31, 6);
  });
  it('keeps the stake and the loan that Synthetix’s own pool took over, until the coins come back', async () => {
    const queued = new Map<string, number[]>();
    const gone = await run(POOL, [move(SDS, W, POOL, u(150)), move(SNX, W, POOL, u(2000))], { reads: owed(161, 0), queued });
    expect(gone.at(loan, SUSD)).toBeCloseTo(161, 6); expect(gone.at(taken, SUSD)).toBeCloseTo(-161, 6); expect(gone.at(`held:${POOL}`, SNX)).toBeCloseTo(2000, 6); expect(gone.at('wallet', SNX)).toBeCloseTo(-2000, 6);
    await run(LOCK, [move(SUSD, W, LOCK, u(100))], { queued }); await run(LOCK, [move(SUSD, W, LOCK, u(61))], { queued });
    const dollars = await run(PAYER, [move(SUSD, PAYER, W, u(161))], { from: PAYER, queued });
    expect(dollars.at(`held:${LOCK}`, SUSD)).toBeCloseTo(-161, 6); expect(dollars.at('wallet', SUSD)).toBeCloseTo(161, 6); expect(dollars.at(taken, SUSD)).toBe(0);
    const coins = await run(PAYER, [move(SNX, PAYER, W, u(2300))], { from: PAYER, queued });
    // 300 SNX above the stake had been earned there, and the loan was never asked for.
    expect(coins.at(`held:${POOL}`, SNX)).toBeCloseTo(-2000, 6); expect(coins.at('wallet', SNX)).toBeCloseTo(2300, 6); expect(coins.at(taken, SUSD)).toBeCloseTo(161, 6);
    // Nothing is left, so a later payment is not taken off anything.
    expect((await run(PAYER, [move(SNX, PAYER, W, u(5))], { from: PAYER, queued })).places).toEqual([holdingKey('optimism', 'wallet', SNX)]);
  });
  it('says so when the size of the loan cannot be read', async () => { expect((await run(SNX, [move(SDS, ZERO, W, u(1))], { reads: reads({ synthetixDebt: none }) })).places).toEqual([]); });
  it('counts its fees and the OP airdrop as rewards', async () => {
    expect((await run(FEES, [move(SUSD, ZERO, W, u(3))], { input: toFunctionSelector('function claimFees()') })).category).toBe('Reward');
    expect(rewardClaim('optimism', '0xfedfaf1a10335448b7fa0268f56d2b44dbd357de', toFunctionSelector('function claim(uint256,address,uint256,bytes32[])'))?.name).toBe('Optimism');
  });
});

describe('loans in Fraxlend and in the first Aave', () => {
  const PAIR = `0x${'78'.repeat(20)}`, COIN = `0x${'ac'.repeat(20)}`, FRAX = `0x${'85'.repeat(20)}`, id = `fraxlend-loan:${PAIR}`, pair = reads({ fraxlendPair: async (a: string) => a === PAIR ? { collateral: COIN, asset: FRAX } : null });
  it('Fraxlend: the pledged coins and the loan sit in the pair', async () => {
    const e = await book(PAIR, [log(PAIR, 'AddCollateral(address indexed sender, address indexed borrower, uint256 collateralAmount)', { sender: W, borrower: W, collateralAmount: u(50) }), move(COIN, W, PAIR, u(50)),
      log(PAIR, 'BorrowAsset(address indexed _borrower, address indexed _receiver, uint256 _borrowAmount, uint256 _sharesAdded)', { _borrower: W, _receiver: W, _borrowAmount: u(900), _sharesAdded: u(800) }), move(FRAX, PAIR, W, u(900))], { reads: pair });
    expect(e.at(id, COIN)).toBeCloseTo(50, 6); expect(e.at(id, FRAX)).toBeCloseTo(-900, 6); expect(e.at('wallet', COIN)).toBeCloseTo(-50, 6);
    const back = await book(PAIR, [log(PAIR, 'RepayAsset(address indexed payer, address indexed borrower, uint256 amountToRepay, uint256 shares)', { payer: W, borrower: W, amountToRepay: u(300), shares: u(250) }), move(FRAX, W, PAIR, u(300)),
      log(PAIR, 'RemoveCollateral(address indexed _sender, uint256 _collateralAmount, address indexed _receiver, address indexed _borrower)', { _sender: W, _collateralAmount: u(10), _receiver: W, _borrower: W }), move(COIN, PAIR, W, u(10))], { reads: pair });
    expect(back.at(id, FRAX)).toBeCloseTo(300, 6); expect(back.at(id, COIN)).toBeCloseTo(-10, 6);
  });
  it('Aave v1: the loan and its fee; ETH counts as ETH', async () => {
    const POOL = '0x398ec7346dcd622edc5ae82352f02be94c62d119', ETH = `0x${'e'.repeat(40)}`;
    const e = await book(POOL, [log(POOL, 'Borrow(address indexed _reserve, address indexed _user, uint256 _amount, uint256 _borrowRateMode, uint256 _borrowRate, uint256 _originationFee, uint256 _borrowBalanceIncrease, uint16 indexed _referral, uint256 _timestamp)', { _reserve: ETH, _user: W, _amount: u(2), _borrowRateMode: 2n, _borrowRate: 0n, _originationFee: u(0.01), _borrowBalanceIncrease: 0n, _referral: 0, _timestamp: 1n })]);
    expect(e.at(`aave1:${POOL}`, WETH)).toBeCloseTo(-2.01, 6); expect(e.locations.get(`aave1:${POOL}`)).toMatchObject({ label: 'Aave v1' });
    const back = await book(POOL, [log(POOL, 'Repay(address indexed _reserve, address indexed _user, address indexed _repayer, uint256 _amountMinusFees, uint256 _fees, uint256 _borrowBalanceIncrease, uint256 _timestamp)', { _reserve: ETH, _user: W, _repayer: W, _amountMinusFees: u(2.1), _fees: u(0.01), _borrowBalanceIncrease: u(0.1), _timestamp: 2n })]);
    expect(back.at(`aave1:${POOL}`, WETH)).toBeCloseTo(2.11, 6);
  });
});

describe('waiting, farmed and given coins of those years', () => {
  it('frxETH waits in its exit queue until the ticket is paid', async () => {
    const QUEUE = '0x82ba8da44cd5261762e629dd5c605b17715727bd', FRXETH = '0x5e8422345238f34275888049021821e8e08caa1f', SHARE = '0xac3e018457b222d93114458476f3e3416abbe38f', queued = new Map<string, number[]>();
    const e = await book(QUEUE, [move(SHARE, W, QUEUE, u(20)), log(QUEUE, 'EnterRedemptionQueue(uint256 indexed nftId, address indexed sender, address indexed recipient, uint256 amountFrxEthRedeemed, uint120 redemptionFeeAmount, uint64 maturityTimestamp, uint256 redemptionFeeRate)', { nftId: 7n, sender: W, recipient: W, amountFrxEthRedeemed: u(22), redemptionFeeAmount: 0n, maturityTimestamp: 1n, redemptionFeeRate: 5000n })], { queued });
    expect(e.at(`redeem:${QUEUE}`, FRXETH)).toBeCloseTo(22, 6); expect(e.at('wallet', SHARE)).toBeCloseTo(-20, 6);
    const paid = await book(QUEUE, [log(QUEUE, 'BurnRedemptionTicketNft(uint256 indexed nftId, address indexed sender, address indexed recipient, uint120 amountOut)', { nftId: 7n, sender: W, recipient: W, amountOut: u(22) })], { queued });
    expect(paid.at(`redeem:${QUEUE}`, FRXETH)).toBeCloseTo(-22, 6);
  });
  it('coins locked at Frax are still the wallet’s', async () => {
    const LOCK = '0xc8418af6358ffdda74e09ca9cc3fe03ca6adc5b0', FXS = '0x3432b6a60d23ca0dfca7761b7ab56459d9c964d0', e = await book(LOCK, [move(FXS, W, LOCK, u(30))]);
    expect(e.at(`held:${LOCK}`, FXS)).toBeCloseTo(30, 6); expect(describeHolding({ network: 'ethereum', location: `held:${LOCK}`, token: FXS, amount: 1 })?.instrument).toMatchObject({ block: 'deposit', labels: ['locked'] });
  });
  it('coins given to users of ENS and Uniswap, and paid by the old farms, are rewards', () => {
    for (const [name, to, call] of [['ENS', '0xc18360217d8f7ab5e7c516566761ea12ce7f9d72', 'claimTokens(uint256,address,bytes32[])'], ['Uniswap', '0x090d4613473dee047c3f2706764f49e0821d256e', 'claim(uint256,address,uint256,bytes32[])'],
      ['Synthetix', '0x48d7f315fedcad332f68aafa017c7c158bc54760', 'getReward()'], ['Curve gauge', '0xd061d61a4d941c39e5453435b6345dc261c2fce0', 'mint_many(address[8])']] as const) expect([name, rewardClaim('ethereum', to, toFunctionSelector(call))?.name]).toEqual([name, name]);
    // The same function at any other contract is not one.
    expect(rewardClaim('ethereum', `0x${'99'.repeat(20)}`, toFunctionSelector('getReward()'))).toBeNull();
  });
  it('one coin with two addresses is one coin', () => {
    const old = '0xc011a72400e58ecd99ee497cf89e3775d4bd732f', now = '0xc011a73ee8576fb46f5e1c5751ca3b9fe0af2a6f', tx = (logs: RawLog[]) => ({ network: 'ethereum', receipt: { logs } }) as unknown as ChainTx;
    expect(presentAddresses('ethereum', tx([move(old, ZERO, W, UNIT), move(DAI, ZERO, W, UNIT)])).receipt.logs.map(l => l.address)).toEqual([now, DAI]);
    const other = tx([move(old, ZERO, W, UNIT)]); expect(presentAddresses('polygon', other)).toBe(other);
  });
});

describe('a coin with a well-known ticker at another address', () => {
  const FAKE = `0x${'fa'.repeat(20)}`, FRAX = `0x${'85'.repeat(20)}`, key = (a: string) => `ethereum:${a}`, t = (token: string, from: string, to: string, amount = 5n): HistoryTransfer => ({ token: { network: 'ethereum', address: token }, from, to, amount });
  const check = (sender: string, transfers: HistoryTransfer[], value = 0n) => { const verdicts = new Map<string, TokenVerdict>([[key(FAKE), 'spam'], [key(FRAX), 'known']]); keepExchangedTokens(W, [{ sender, value, transfers }], verdicts); return verdicts.get(key(FAKE)); };
  it('counts when the wallet itself paid for it', () => { expect(check(W, [t(FRAX, W, FAKE), t(FAKE, ZERO, W)])).toBe('unpriced'); expect(check(W, [t(FAKE, ZERO, W)], 1n)).toBe('unpriced'); });
  it('stays a fake when it was only sent to the wallet, or nothing real was paid', () => { expect(check(FAKE, [t(FRAX, W, FAKE), t(FAKE, ZERO, W)])).toBe('spam'); expect(check(W, [t(FAKE, ZERO, W)])).toBe('spam'); expect(check(W, [t(FRAX, W, FAKE, 0n), t(FAKE, ZERO, W)])).toBe('spam'); });
});

describe('balances before Multicall3 existed', () => {
  const abi = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])']), TOKEN = `0x${'aa'.repeat(20)}`;
  /** A node that has the contract from block 14,353,601 and the shift instructions from 7,280,000. */
  function node() {
    const asked: { block: number; code: boolean; number?: string }[] = [];
    const call = async (method: string, params: unknown[]) => {
      if (method === 'eth_getCode') return '0x6001';
      const [tx, at, state, over] = params as [{ data: Hex }, string, Record<string, { code: string }> | undefined, { number: string } | undefined], block = parseInt(at, 16), code = !!state?.[MULTICALL3];
      asked.push({ block, code, ...(over ? { number: over.number } : {}) });
      if (block < 14_353_601 && !code) return '0x';
      if (block < 7_280_000 && !over) throw new Error('invalid opcode: SHR');
      const { args } = decodeFunctionData({ abi, data: tx.data });
      return encodeFunctionResult({ abi, functionName: 'aggregate3', result: args[0].map(() => ({ success: true, returnData: pad(toHex(BigInt(block) * UNIT)) })) });
    };
    return { asked, reader: createOnchainReader({ network: 'ethereum', wallet: W, archive: { url: 'x', call } as unknown as Rpc, reads: reads(), wrappedNative: WETH, eulerVaults: new Map() }) };
  }
  it('are read one by one where the node cannot run it, and are nothing in a network’s first block', async () => {
    const TWO = `0x${'bb'.repeat(20)}`, call = async (method: string, params: unknown[]) => {
      if (method === 'eth_getCode') return '0x6001';
      const to = (params[0] as { to: string }).to; if (to === MULTICALL3) { if (params[2]) throw new Error('too many arguments'); return '0x'; }
      if (to === TWO) throw new Error('execution reverted'); return pad(toHex(3n * UNIT));
    };
    const reader = createOnchainReader({ network: 'arbitrum', wallet: W, archive: { url: 'x', call } as unknown as Rpc, reads: reads(), wrappedNative: WETH, eulerVaults: new Map() });
    const read = async (block: number) => [...(await reader.at(block, [TOKEN, TWO].map(token => ({ location: 'wallet', token })))).get('wallet')!.values()].map(x => x.amount);
    expect(await read(600_000)).toEqual([3, null]); expect(await read(1)).toEqual([0, 0]);
  });
  it('blocks a usual node does not have are asked from the node that has them', async () => {
    const seen: string[] = [], node = (name: string) => ({ url: name, call: async (method: string) => { seen.push(`${name} ${method}`); return '0x'; } }) as unknown as Rpc, rpc = withEarlyNode(node('usual'), { block: 100, rpc: node('early') });
    await rpc.call('eth_call', [{}, '0x63']); await rpc.call('eth_getBalance', [W, '0x64']); await rpc.call('eth_call', [{}, 'latest']); await rpc.call('eth_getBlockByNumber', ['0x1', false]);
    expect(seen).toEqual(['early eth_call', 'usual eth_getBalance', 'usual eth_call', 'usual eth_getBlockByNumber']);
  });
  it('are read with its code given to the node for the one call', async () => {
    const { asked, reader } = node(), amount = async (block: number) => (await reader.at(block, [{ location: 'wallet', token: TOKEN }])).get('wallet')?.get(TOKEN)?.amount;
    expect(await amount(15_000_000)).toBe(15_000_000); expect(await amount(10_000_000)).toBe(10_000_000); expect(await amount(4_200_000)).toBe(4_200_000);
    expect(asked).toEqual([{ block: 15_000_000, code: false }, { block: 10_000_000, code: false }, { block: 10_000_000, code: true }, { block: 4_200_000, code: false }, { block: 4_200_000, code: true, number: '0x6f1580' }]);
  });
});

it('adds up what contracts paid the wallet inside each transaction', async () => {
  const hash = (n: number) => `0x${String(n).repeat(64)}`, amounts = new Map<string, number>(), row = (n: number, value: bigint) => ({ hash: hash(n), blockNum: '0x5', rawContract: { value: toHex(value) } });
  const rpc = { url: 'x', call: async (_: string, [p]: [Record<string, unknown>]) => ({ transfers: p.toAddress ? [row(1, 5n * UNIT), row(1, UNIT), row(2, 3n * UNIT)] : [row(2, UNIT)] }) } as unknown as Rpc;
  await alchemyWalletTransactions(rpc, 'ethereum', W, 1, 9, ['internal'], amounts);
  expect([...amounts]).toEqual([[hash(2), 2], [hash(1), 6]]);
});
