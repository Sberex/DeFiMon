import { expect, it } from 'vitest';
import { encodeAbiParameters, encodeFunctionResult, keccak256, parseAbi, parseAbiParameters } from 'viem';
import { readPools, withPools } from '../server/position-pools';
import type { ChainClient } from '../server/rpc';
import { fullPool } from '../src/loan-rate';
import type { Asset, Position, ProtocolResult } from '../src/types';
// Manifest rules 35 to 38: the pool behind every loan and every deposit that is lent on.
const A = `0x${'a'.repeat(40)}` as const, B = `0x${'b'.repeat(40)}` as const, USDC = `0x${'c'.repeat(40)}` as const, WETH = `0x${'d'.repeat(40)}` as const, RAY = 10n ** 27n;
const raw = (coins: number) => BigInt(coins) * 10n ** 6n;
const asset = (address: string, more: Partial<Asset>): Asset => ({ symbol: address === USDC ? 'USDC' : 'WETH', address, supplied: 0, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, ...more });
const protocol = (id: string, position: Partial<Position>, assets: Asset[]): ProtocolResult => ({ id, name: id, chain: 'Ethereum', status: 'ok', coverage: '', positions: [{ id: 'p', label: 'p', suppliedUsd: 0, debtUsd: 0, healthFactor: null, risk: 'lower', notes: [], assets, ...position }] });
const chain = (answers: Record<string, unknown>, more: object = {}) => ({ readContract: async ({ functionName }: { functionName: string }) => { if (!(functionName in answers)) throw Error(`no answer for ${functionName}`); return answers[functionName]; }, ...more } as unknown as ChainClient);
const read = async (client: ChainClient, p: ProtocolResult) => withPools(p, await readPools(client, 'ethereum', 1n, [p], month)).positions[0]!.assets;

const month = async () => 0.06;
const aave = { getPoolDataProvider: A, decimals: 6, symbol: 'USDC', getReserveData: [0n, 0n, raw(1000), 0n, raw(800), 0n, RAY * 4n / 100n, 0n, 0n, 0n, 0n, 0], getInterestRateStrategyAddress: B, getInterestRateDataBps: { target: 9000, start: 0, slope1: 450, slope2: 4000 }, getVirtualUnderlyingBalance: raw(200) };
const loan = (apr: number) => protocol('aave-v3', { id: 'aave-v3-main', marketAddress: B }, [asset(WETH, { supplied: 5, collateral: true }), asset(USDC, { borrowed: 100, borrowRate: { apr, note: '' } })]);
it('Aave: the curve of the loan, and what the deposit’s pool could pay out', async () => {
  const [weth, usdc] = await read(chain(aave), loan(0.04)); expect(weth).toMatchObject({ poolFree: 200 }); expect(weth).not.toHaveProperty('loanRate');
  expect(usdc!.loanRate).toMatchObject({ borrowed: 800, supplied: 1000, today: 0.04 }); expect(fullPool(0.04, usdc!.loanRate!)!.highest).toBeCloseTo(0.445, 9); expect(usdc).not.toHaveProperty('poolFree');
  expect(usdc!.borrowRate30d).toBe(0.06); expect(weth).not.toHaveProperty('borrowRate30d'); expect(weth!.supplyRate30d).toBe(0.06); expect(usdc).not.toHaveProperty('supplyRate30d');
});
it('without a wallet, the pool’s own rate is the loan’s rate (History, past blocks)', async () => {
  const facts = await readPools(chain(aave), 'ethereum', 1n, [loan(0.09)], null), [found] = [...facts.values()].filter(f => f.loanRate); expect(found!.loanRate).toMatchObject({ today: 0.04, borrowed: 800 }); expect(found!.borrowRate30d).toBeNull();
});
it('a loan on terms of its own does not follow the pool, so its future rate is not known', async () => { const [, usdc] = await read(chain(aave), loan(0.09)); expect(usdc).toMatchObject({ loanRate: null, borrowRate30d: null }); });
it('what can’t be read stays unknown, and the balances stay as they were', async () => {
  const [weth, usdc] = await read(chain({}), loan(0.04)); expect(usdc).toMatchObject({ borrowed: 100, loanRate: null }); expect(weth).toEqual(loan(0.04).positions[0]!.assets[0]);
  // A protocol without lending pools is left alone.
  const other = protocol('pendle', {}, [asset(USDC, { supplied: 1 })]); expect(await read(chain({}), other)).toEqual(other.positions[0]!.assets);
});
it('Morpho: collateral is never lent out, a deposit is', async () => {
  const params = { loanToken: USDC, collateralToken: WETH, oracle: A, irm: `0x${'0'.repeat(40)}`, lltv: 86n * 10n ** 16n } as const, id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'), [params.loanToken, params.collateralToken, params.oracle, params.irm, params.lltv]));
  const market = encodeAbiParameters(parseAbiParameters('uint128,uint128,uint128,uint128,uint128,uint128'), [raw(1000), 1n, raw(990), 1n, 0n, 0n]);
  const client = chain({ idToMarketParams: params, decimals: 6, symbol: 'USDC' }, { call: async () => ({ data: encodeFunctionResult({ abi: parseAbi(['struct Result { bool success; bytes returnData; }', 'function aggregate3() returns (Result[])']), functionName: 'aggregate3', result: [{ success: true, returnData: '0x' }, { success: true, returnData: market }] }) }) });
  const [weth, usdc] = await read(client, protocol('morpho', { id: `morpho-market-${id}` }, [asset(WETH, { supplied: 5, collateral: true }), asset(USDC, { supplied: 40 })]));
  expect(usdc).toMatchObject({ poolFree: 10, supplyRate30d: 0.06 }); expect(weth).not.toHaveProperty('poolFree'); expect(weth).not.toHaveProperty('supplyRate30d');
});
it('a deposit’s average comes from its own counter: the share of a vault, or every vault that holds a part of it', async () => {
  const asked: unknown[] = [], average = async (_: string, counter: unknown) => { asked.push(counter); return asked.length === 1 ? 0.04 : 0.08; };
  const vault = protocol('morpho', { id: `morpho-vault-${A}`, vault: { address: A, version: 1, roles: [], totalAssets: null, totalAssetsUsd: null } }, [asset(USDC, { supplied: 40 })]);
  const one = async (p: ProtocolResult, answers = {}) => withPools(p, await readPools(chain(answers), 'ethereum', 1n, [p], average as never)).positions[0]!.assets[0]!;
  expect(await one(vault)).toMatchObject({ supplyRate30d: 0.04 }); expect(asked).toEqual([{ kind: 'shares', vault: A }]);
  asked.length = 0; expect(await one(protocol('sky', { marketAddress: B, depositOnly: true }, [asset(USDC, { supplied: 40 })]))).toMatchObject({ supplyRate30d: 0.04 }); expect(asked).toEqual([{ kind: 'shares', vault: B }]);
  // A coin that is its own share already carries its growth.
  asked.length = 0; expect(await one(protocol('sky', { marketAddress: USDC, depositOnly: true }, [asset(USDC, { supplied: 40 })]))).not.toHaveProperty('supplyRate30d');
});
