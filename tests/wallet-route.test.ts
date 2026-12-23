import { describe, expect, it } from 'vitest';
import { isStaleChunkError, readWalletRoute, walletRouteSearch } from '../src/wallet-route';

const wallet = '0x1111111111111111111111111111111111111111';
const token = '0x2222222222222222222222222222222222222222';

describe('wallet route in the page address', () => {
  it('reads a wallet, section and extra tokens', () => {
    expect(readWalletRoute(`?wallet=${wallet}&section=net-position&tokens=base:${token.toUpperCase().replace('0X', '0x')},bogus:${token}`)).toEqual({ wallet, section: 'net-position', tokens: [{ network: 'base', address: token }] });
  });
  it('ignores invalid, zero and unknown values', () => {
    expect(readWalletRoute('?wallet=0x123&section=admin')).toEqual({ wallet: null, section: 'simple', tokens: [] });
    expect(readWalletRoute(`?wallet=0x${'0'.repeat(40)}`).wallet).toBeNull();
    expect(readWalletRoute('').section).toBe('simple');
    expect(readWalletRoute('?section=overview').section).toBe('overview');
  });
  it('reads a wallet name from a shared link', () => {
    expect(readWalletRoute('?wallet=vitalik.eth').wallet).toBe('vitalik.eth');
    expect(readWalletRoute('?wallet=name.base.eth').wallet).toBe('name.base.eth');
    for (const bad of ['vitalik', 'a..eth', '.eth', 'https://a.eth', 'a.eth/x', 'a b.eth', `${'a'.repeat(255)}.eth`]) expect(readWalletRoute(`?wallet=${encodeURIComponent(bad)}`).wallet).toBeNull();
  });
  it('writes only its own keys and round-trips', () => {
    const search = walletRouteSearch('?page=other&wallet=0xold', { wallet, section: 'alerts', tokens: [{ network: 'ethereum', address: token }] });
    expect(search).toBe(`?page=other&wallet=${wallet}&section=alerts&tokens=ethereum:${token}`);
    expect(readWalletRoute(search)).toEqual({ wallet, section: 'alerts', tokens: [{ network: 'ethereum', address: token }] });
    expect(walletRouteSearch(search, { wallet: null, section: 'simple', tokens: [{ network: 'ethereum', address: token }] })).toBe('?page=other');
    expect(walletRouteSearch('', { wallet, section: 'overview', tokens: [] })).toBe(`?wallet=${wallet}&section=overview`);
  });
  it('recognises a section file removed by a new deploy', () => {
    expect(isStaleChunkError(new TypeError('Failed to fetch dynamically imported module: https://app.sberex.com/assets/NetPosition-x.js'))).toBe(true);
    expect(isStaleChunkError(new Error('Cannot read properties of undefined'))).toBe(false);
  });
});
