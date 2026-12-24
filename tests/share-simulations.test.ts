import { expect, it, vi } from 'vitest';
import { decodeFunctionData, decodeFunctionResult, encodeFunctionData, encodeFunctionResult, type Address, type Hex } from 'viem';
import { shareSimulations } from '../server/morpho-rates';
import { morphoMulticallAbi as abi } from '../server/abis/morpho';
import type { ChainClient } from '../server/rpc';

const to = '0xcA11bde05977b3631167028862bE2a173976CA11' as Address, target = '0x1111111111111111111111111111111111111111' as Address;
const ask = (...callData: Hex[]) => ({ to, blockNumber: 1n, data: encodeFunctionData({ abi, functionName: 'aggregate3', args: [callData.map(data => ({ target, allowFailure: false, callData: data }))] }) });
const answer = (data: Hex | undefined) => decodeFunctionResult({ abi, functionName: 'aggregate3', data: data! });
/** Returns what each call sent, and fails the call 0xbad0 on its own. */
const provider = () => vi.fn(async ({ data }: { data: Hex }) => ({ data: encodeFunctionResult({ abi, functionName: 'aggregate3', result: decodeFunctionData({ abi, data }).args[0].map(c => ({ success: c.callData !== '0xbad0', returnData: c.callData })) }) }));

it('sends simulations that start together as one request and gives each its own results', async () => {
  const call = provider(), client = shareSimulations({ call } as unknown as ChainClient);
  const [a, bad, c] = await Promise.all([client.call(ask('0xaa01', '0xaa02')), client.call(ask('0xbad0')), client.call(ask('0xcc01'))]);
  expect(call).toHaveBeenCalledTimes(1);
  expect(answer(a.data).map(r => r.returnData)).toEqual(['0xaa01', '0xaa02']); expect(answer(c.data)[0]).toEqual({ success: true, returnData: '0xcc01' });
  // One market that fails does not take the others with it.
  expect(answer(bad.data)[0]!.success).toBe(false);
  await Promise.all(Array.from({ length: 45 }, () => client.call(ask('0xaa01')))); expect(call).toHaveBeenCalledTimes(1 + 3);
});
it('says for every simulation that the provider did not answer', async () => {
  const client = shareSimulations({ call: async () => { throw new Error('429'); } } as unknown as ChainClient);
  expect((await Promise.allSettled([client.call(ask('0xaa01')), client.call(ask('0xaa02'))])).map(r => r.status)).toEqual(['rejected', 'rejected']);
});
