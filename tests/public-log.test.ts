import { expect, it } from 'vitest';
import { publicChecks, publicText } from '../scripts/public-log';

it('a public job log names no wallet, transaction or block', () => {
  const wallet = '0x5ca1ab1e0000000000000000000000000000beef', hash = `0x${'ab'.repeat(32)}`;
  const say = (text: string) => publicText(text, wallet, 'Wallet 2 of 5');
  expect(say(`${wallet}: rebuilding ethereum`)).toBe('Wallet 2 of 5: rebuilding ethereum');
  expect(say(`${wallet.replace('beef', 'BEEF')}: history not rebuilt`)).toBe('Wallet 2 of 5: history not rebuilt');
  expect(say(`  arbitrum: found a missing native-coin transaction in block 397635882 (${hash})`)).toBe('  arbitrum: found a missing native-coin transaction in a block');
  expect(say(`receipt of ${hash} not found`)).toBe('receipt of a transaction not found');
  expect(say('  ethereum: 2388 logs reused (blocks 22820375–26686856); scanning nothing new')).toBe('  ethereum: 2388 logs reused (blocks); scanning nothing new');
});

it('a public tracker log counts checks without naming the wallet, the position or its figures', () => {
  const wallet = '0x5ca1ab1e0000000000000000000000000000beef', watch = { address: wallet, network: 'ethereum', protocol: 'morpho', positionId: `morpho-0x${'cd'.repeat(32)}` };
  const logged = publicChecks([{ watch, status: 'ok', readings: [{ usd: 98_765 }] }, { watch, status: 'ok' }, { watch, status: 'error', message: `The wallet check of ${wallet} failed` }] as Parameters<typeof publicChecks>[0]);
  expect(logged).toEqual({ checks: { 'morpho on ethereum: ok': 2, 'morpho on ethereum: error': 1 }, errors: ['The wallet check of 0x… failed'] });
  expect(JSON.stringify(logged)).not.toMatch(/5ca1ab1e|cdcd|98765/);
});
