import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkTransaction, checkTransferToken, markUnsolicitedTokens, tickerSkeleton, type TokenVerdict } from '../server/spam-tokens';

/** Every token the test wallet moved on Ethereum, Plasma and Arbitrum from 1 Sep to 16 Dec 2026 (Blockscout token transfers). */
const fixture: { network: string; address: string; symbol: string; name: string; priced: boolean }[] =
  JSON.parse(readFileSync(new URL('./fixtures/spam-tokens-wallet.json', import.meta.url), 'utf8'));
/** Aave receipt/debt tokens and the Fluid position NFT: recognised by protocol readers, not by the token list. */
const readerTokens = new Set([
  'ethereum:0xa700b4eb416be35b2911fd5dee80678ff64ff6c9', 'ethereum:0x5ee5bf7ae06d1be5997a1a72006fe6c607ec6de8', 'ethereum:0x4d5f47fa6a74757f35c14fd3a6ef8e3c9bc514e8',
  'ethereum:0x0b925ed163218f6662a35e0f0371ac234f9e9371', 'ethereum:0x5c647ce0ae10658ec44fa4e11a51c96e94efd1dd', 'ethereum:0x324c5dc1fc42c7a4d43d92df1eba58a54d13bf2d',
  'ethereum:0x786dbff3f1292ae8f92ea68cf93c30b34b1ed04b', 'ethereum:0x72e95b8931767c79ba4eee721354d6e99a61d004', 'ethereum:0x6df1c1e379bc5a00a7b4c6e67a203333772f45a8',
  'ethereum:0x015396e1f286289ae23a762088e863b3ec465145', 'plasma:0xad571979b4245e163a7e2119eb4dfd94afdaebc5', 'plasma:0x5d72a9d9a9510cd8cbdba12ac62593a58930a948',
  'plasma:0xb8a2c006202071171582c53b95942d645ed10891',
]);
const verdicts = new Map(fixture.map(t => [`${t.network}:${t.address}`, checkTransferToken(t, t.priced ? 1 : null, readerTokens).verdict] as const));
const count = (v: TokenVerdict) => [...verdicts.values()].filter(x => x === v).length;

describe('spam token filter ("priced or known token")', () => {
  it('reads look-alike tickers as the Latin letters they imitate', () => {
    expect(tickerSkeleton('U⁯S⁯DΤ')).toBe('USDT');
    expect(tickerSkeleton('Ս‍Տ‍​D‍₮‌​0')).toBe('USDT0');
    expect(tickerSkeleton('ÚSDT')).toBe('USDT');
    expect(tickerSkeleton('USḌ₮0')).toBe('USDT0');
    expect(tickerSkeleton('ꓴS឴឴DT')).toBe('USDT');
    expect(tickerSkeleton('U⁯S⁯Dꓚ')).toBe('USDC');
  });

  it('keeps every real token of the test wallet and drops every fake one', () => {
    const at = (network: string, address: string) => verdicts.get(`${network}:${address}`);
    // Real tokens: token list, protocol readers, or a verified price.
    expect(at('ethereum', '0xdac17f958d2ee523a2206206994597c13d831ec7')).toBe('known'); // USDT
    expect(at('plasma', '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb')).toBe('known'); // USDT0
    expect(at('arbitrum', '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9')).toBe('known'); // USD₮0, real contract
    expect(at('ethereum', '0x324c5dc1fc42c7a4d43d92df1eba58a54d13bf2d')).toBe('known'); // Fluid position NFT
    expect(at('plasma', '0x96d7478219bfcc9b5d25f08ccb983815ee9d05e2')).toBe('priced'); // fGHO
    expect(at('ethereum', '0x904652d502ed1e2ae0182d156c8bf01f76db8924')).toBe('priced'); // Merchs.fun: domain-like name, no lure
    // Fakes: look-alike letters, copied tickers without a price, web-address names.
    expect(at('ethereum', '0xc752348f9d2e7f6325b7a0b39794e3fa9da592f6')).toBe('spam'); // U⁯S⁯DΤ
    expect(at('arbitrum', '0xeef8956647d0f12cea9bf036faf4deb951c2c65d')).toBe('spam'); // Ս‍Տ‍D‍₮‌0
    expect(at('arbitrum', '0xee4b70720945fdd39bb88d4eb8ffa4ca018986b7')).toBe('spam'); // USḌ₮0
    expect(at('plasma', '0xf1d0432060369c5a88c1ced9d5bac6f1a7706b05')).toBe('spam'); // plain "USDT0", wrong contract, no price
    expect(at('ethereum', '0x4045fcf533c84578e754be939821d26a087fc7c9')).toBe('spam'); // "USD Coin (wrapped)"
    expect(at('plasma', '0x2f7e9b6ec2d39a29c1ce921e018d3c1b36d611d7')).toBe('spam'); // www.pbase.cfd ✅
    expect(count('known')).toBe(35);
    expect(count('priced')).toBe(10);
    expect(count('spam')).toBe(64);
    expect(count('unpriced')).toBe(1); // aPlaGHO "(wrapped)" copy: unknown, listed without a value
  });

  it('never counts a fake token as known, even when it copies a registry ticker exactly', () => {
    expect(checkTransferToken({ network: 'ethereum', address: '0x9331e5fea18fcec8165671a4f2bd24cff927b5a4', symbol: 'USDC', name: 'USD Coin' }, null).verdict).toBe('spam');
  });

  it('treats an unknown token with no spam signs as unpriced, not as zero or spam', () => {
    expect(checkTransferToken({ network: 'base', address: '0x1234567890123456789012345678901234567890', symbol: 'NEWTKN', name: 'New Token' }, null))
      .toEqual({ verdict: 'unpriced', reason: expect.stringContaining('without a dollar value') });
  });
});

describe('spam transactions', () => {
  const wallet = '0x5ca1ab1e0000000000000000000000000000beef', other = '0x00000000000000000000000000000000000000aa';
  const usdt = { network: 'ethereum', address: '0xdac17f958d2ee523a2206206994597c13d831ec7', symbol: 'USDT' };
  const fake = { network: 'ethereum', address: '0xc752348f9d2e7f6325b7a0b39794e3fa9da592f6', symbol: 'U⁯S⁯DΤ' };

  it('drops zero-amount transfers pushed by another address (address poisoning)', () => {
    expect(checkTransaction(wallet, other, [{ token: usdt, from: wallet, to: other, amount: 0n }], verdicts).spam).toBe(true);
  });
  it('drops transactions from others that only move spam tokens', () => {
    expect(checkTransaction(wallet, other, [{ token: fake, from: other, to: wallet, amount: 5_000_000n }], verdicts).spam).toBe(true);
  });
  it('keeps real incoming transfers and every transaction the wallet sent', () => {
    expect(checkTransaction(wallet, other, [{ token: usdt, from: other, to: wallet, amount: 5_000_000n }], verdicts).spam).toBe(false);
    expect(checkTransaction(wallet, wallet, [{ token: fake, from: wallet, to: other, amount: 0n }], verdicts).spam).toBe(false);
  });
});

describe('unsolicited airdrops (BSC, Chinese and emoji names)', () => {
  const wallet = '0x5ca1ab1e0000000000000000000000000000beef', other = '0x00000000000000000000000000000000000000aa', multisender = '0x291c362b9ccea6328aec4cf13fe78e458815bd8c';
  const dragon = { network: 'bsc', address: '0x5d453134b051ebac6648a82e8b328dfee8d42b48', symbol: '🔥龙财富', name: '🔥龙财富' };
  const mini = { network: 'bsc', address: '0x3f21f4abc46878c3bbd9ee13e0f8d7ec7fdbc149', symbol: 'MINI', name: 'MINI' };
  const kept = { network: 'bsc', address: '0x00000000000000000000000000000000000000c1', symbol: 'NEWDAO', name: 'New DAO' };

  it('labels unpriced tokens that only ever arrived from others as spam, and keeps tokens the wallet used', () => {
    const v = new Map<string, TokenVerdict>([dragon, mini, kept].map(t => [`bsc:${t.address}`, checkTransferToken(t, null).verdict]));
    expect([...v.values()]).toEqual(['unpriced', 'unpriced', 'unpriced']);
    const txs = [
      { sender: other, transfers: [{ token: dragon, from: '0x0000000000000000000000000000000000000000', to: wallet, amount: 52_057n }] },
      { sender: other, transfers: [{ token: mini, from: multisender, to: wallet, amount: 142n }] },
      { sender: other, transfers: [{ token: kept, from: other, to: wallet, amount: 10n }] },
      { sender: wallet, transfers: [{ token: kept, from: wallet, to: other, amount: 5n }] },
    ];
    expect(markUnsolicitedTokens(wallet, txs, v).sort()).toEqual([`bsc:${mini.address}`, `bsc:${dragon.address}`].sort());
    expect(v.get(`bsc:${kept.address}`)).toBe('unpriced');
    expect(checkTransaction(wallet, other, txs[0]!.transfers, v).spam).toBe(true);
  });
  it('keeps SBX, CHOG and DAK, which the owner put in the token list', () => {
    for (const t of [{ network: 'ethereum', address: '0xbb057b406adfbf0930d71f8bac0413132e30bbc3', symbol: 'SBX' }, { network: 'monad', address: '0x9c529f105c90400d50f9ca9ec4faa37496158684', symbol: 'CHOG' }, { network: 'monad', address: '0xfc303a96f7264ff1396628061c9ca17985bf6cde', symbol: 'DAK' }]) expect(checkTransferToken(t, null).verdict).toBe('known');
  });
  it('labels a fake coin whose event pretends to leave the wallet as spam', () => {
    const fake = { network: 'ethereum', address: '0x00000000000000000000000000000000000000f1', symbol: 'UCDC', name: 'UCDC' }, sold = { ...fake, address: '0x00000000000000000000000000000000000000f2', symbol: 'NEWDAO' }, usdt = { ...fake, address: '0x00000000000000000000000000000000000000f3', symbol: 'USDT' };
    const v = new Map<string, TokenVerdict>([[`ethereum:${fake.address}`, 'unpriced'], [`ethereum:${sold.address}`, 'unpriced'], [`ethereum:${usdt.address}`, 'known']]);
    // The scammer's transaction writes a Transfer "from" the wallet; the other coin really left it, in an order someone else filled.
    const txs = [{ sender: other, transfers: [{ token: fake, from: wallet, to: other, amount: 495n }] }, { sender: other, transfers: [{ token: sold, from: wallet, to: other, amount: 9n }, { token: usdt, from: other, to: wallet, amount: 5n }] }];
    expect(markUnsolicitedTokens(wallet, txs, v)).toEqual([`ethereum:${fake.address}`]);
  });
  it('never relabels priced or known tokens', () => {
    const usdt = { network: 'bsc', address: '0x55d398326f99059ff775485246999027b3197955', symbol: 'USDT' };
    const v = new Map<string, TokenVerdict>([[`bsc:${usdt.address}`, 'known']]);
    expect(markUnsolicitedTokens(wallet, [{ sender: other, transfers: [{ token: usdt, from: other, to: wallet, amount: 1n }] }], v)).toEqual([]);
  });
});
