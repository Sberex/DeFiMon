import { expect, it } from 'vitest';
import { configuredTokenRegistry as registry, isFiatPeg, parseTokenRegistry } from '../server/token-registry';
import { isPeggedPosition } from '../server/risk';
import { peggedTo } from '../src/losses';
import { readSource, type Snapshot } from '../server/savings-rates';
import type { Asset } from '../src/types';

it('classifies non-USD fiat assets by holder yield even when a rate feed is unavailable', () => {
  for (const [name, token] of Object.entries(registry)) {
    if (!token.peg || !isFiatPeg(token.peg)) continue;
    expect(['Stablecoin', 'Savings stablecoin'], name).toContain(token.category);
    if (token.intrinsicOracles?.length) expect(token.category, name).toBe('Savings stablecoin');
  }
  for (const name of ['ZCHF', 'REUR', 'tBRL', 'iTRY']) expect(registry[name].category, name).toBe('Stablecoin');
  for (const name of ['stBRL', 'wiTRY', 'A7A5', 'WEEUR', 'BC3M', 'CETES']) {
    expect(registry[name].category, name).toBe('Savings stablecoin');
  }
});

it('separates fiat currencies by contract for both lending risk and History', () => {
  const address = (k: string) => registry[k].addresses.ethereum!;
  const pair = (supply: string, debt: string) => [
    { address: address(supply), supplied: 10, collateral: true, borrowed: 0 },
    { address: address(debt), supplied: 0, borrowed: 5 },
  ] as Asset[];
  expect(isPeggedPosition(pair('EURC', 'USDC'), 'ethereum')).toBe(false);
  expect(isPeggedPosition(pair('EURC', 'EURCV'), 'ethereum')).toBe(true);
  expect(isPeggedPosition(pair('steakEURCV', 'USDC'), 'ethereum')).toBe(false);
  expect(isPeggedPosition(pair('wiTRY', 'iTRY'), 'ethereum')).toBe(true);
  expect(isPeggedPosition(pair('KAG', 'XAGM'), 'ethereum')).toBe(false);
  expect(peggedTo('Ethereum', address('GYEN'))).toBe('JPY');
  expect(peggedTo('Ethereum', address('PAR'))).toBe('EUR');
  expect(registry.KAG.peg).toBe('SILVER');
  expect(registry.XAGM.peg).toBe('SILVER');
  expect(registry.JitoSOL.peg).toBe('Savings SOL');
  expect(registry.cbXRP.peg).toBe('XRP');
});

const block = { number: 123n, timestamp: 2000000n };
const source = (k: string) => registry[k].intrinsicOracles![0];
const mock = (values: Record<string, unknown>) => ({
  readContract: async ({ functionName, blockNumber }: { functionName: string; blockNumber: bigint }) => {
    expect(blockNumber).toBe(block.number);
    if (!(functionName in values)) throw Error(functionName);
    return values[functionName];
  },
}) as unknown as Snapshot['client'];

it('pins the staking controller and router share to the right token', async () => {
  const pol = source('sPOL'), km = source('kmHYPE');
  await expect(readSource(mock({ sPOLController: km.address }), pol, block)).rejects.toThrow('controller');
  await expect(readSource(mock({ exLST: pol.token }), km, block)).rejects.toThrow('identity');
  expect(await readSource(mock({ exLST: km.token, exLstToTokenOut: 102n * 10n ** 16n }), km, block)).toBeCloseTo(1.02);
  expect(() => parseTokenRegistry({ bad: { hyperevm: km.token, _intrinsicOracles: [{ ...km, manager: undefined }] } })).toThrow();
});

it('checks the Hyperbeat rate scale and Looped HYPE accountant freshness', async () => {
  const lst = source('lstHYPE'), loop = source('LHYPE');
  expect(await readSource(mock({ getRate: 105000000n, decimals: 8 }), lst, block)).toBeCloseTo(1.05);
  await expect(readSource(mock({ getRate: 105000000n, decimals: 18 }), lst, block)).rejects.toThrow();
  const rate = 10n ** 18n;
  const read = (time: bigint, paused: boolean) => readSource(mock({
    vault: loop.token, base: loop.underlying, decimals: 18, getRateSafe: rate,
    accountantState: [loop.token, 0n, 1n, rate, 0n, 0n, time, paused, 0n, 0n],
  }), loop, block);
  expect(await read(block.timestamp, false)).toBe(1);
  await expect(read(1n, false)).rejects.toThrow();
  await expect(read(block.timestamp, true)).rejects.toThrow();
});
