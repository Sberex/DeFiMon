import { expect, it } from 'vitest';
import { decodeFunctionData, encodeFunctionData, encodeFunctionResult, parseAbi, type Hex } from 'viem';
import { decodeAggregate3, encodeAggregate3, leanMulticall } from '../server/lean-multicall';
import type { ChainClient } from '../server/rpc';

const abi = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[] returnData)',
]);
const calls = [
  { target: '0x1111111111111111111111111111111111111111', data: '0x70a08231000000000000000000000000b47c72be8a2968dec42d3b9d8c6f464224605bfd' },
  { target: '0x2222222222222222222222222222222222222222', data: '0x574f2ba3' },
  { target: '0x3333333333333333333333333333333333333333', data: '0x' },
] as const;

it('encodes aggregate3 exactly like viem and decodes its results', () => {
  expect(encodeAggregate3([...calls])).toBe(encodeFunctionData({ abi, functionName: 'aggregate3', args: [calls.map(c => ({ target: c.target, allowFailure: true, callData: c.data }))] }));
  const result = encodeFunctionResult({ abi, functionName: 'aggregate3', result: [
    { success: true, returnData: `0x${'00'.repeat(31)}05` },
    { success: false, returnData: '0x08c379a0' },
    { success: true, returnData: '0x' },
  ] });
  expect(decodeAggregate3(result, 3)).toEqual([{ success: true, data: `0x${'00'.repeat(31)}05` }, { success: false, reason: '0x08c379a0' }, { success: true, data: '0x' }]);
});

it('rejects truncated, miscounted or malformed results instead of guessing', () => {
  const result = encodeFunctionResult({ abi, functionName: 'aggregate3', result: [{ success: true, returnData: `0x${'00'.repeat(32)}` }] });
  expect(() => decodeAggregate3(result, 2)).toThrow();
  expect(() => decodeAggregate3(result.slice(0, -64) as Hex, 1)).toThrow();
  expect(() => decodeAggregate3('0x1234', 1)).toThrow();
  expect(() => encodeAggregate3([{ target: '0x12' as any, data: '0x' }])).toThrow();
});

it('splits calls into requests pinned to one block and keeps their order', async () => {
  const seen: { count: number; blockNumber: bigint; batch: boolean }[] = [];
  const client = { call: async ({ data, blockNumber, batch }: any) => {
    const [items] = decodeFunctionData({ abi, data }).args;
    seen.push({ count: items.length, blockNumber, batch });
    return { data: encodeFunctionResult({ abi, functionName: 'aggregate3', result: items.map(c => ({ success: true, returnData: `0x${c.callData.slice(10)}` as Hex })) }) };
  } } as unknown as ChainClient;
  const many = Array.from({ length: 5 }, (_, i) => ({ target: calls[0].target as `0x${string}`, data: `0x1e3dd18b${(i + 1).toString(16).padStart(64, '0')}` as Hex }));
  const rows = await leanMulticall(client, many, 77n, 2);
  expect(seen.map(s => s.count)).toEqual([2, 2, 1]);
  expect(seen.every(s => s.blockNumber === 77n && s.batch === false)).toBe(true);
  expect(rows.map(r => r.success && Number(BigInt(r.data)))).toEqual([1, 2, 3, 4, 5]);
});
