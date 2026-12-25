import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, multicall3Abi, type Abi, type Address, type Hex } from 'viem';
import type { ChainClient } from '../../server/rpc';
export type Answer = bigint | string | boolean | number | readonly unknown[] | Record<string, unknown> | null;
/** Says what a contract answers at a block. `undefined` and `null` are a refusal. */
export type Say = (target: string, fn: string, args: readonly unknown[], block: bigint) => Answer | undefined;
/** A chain made of answers, asked through the same multicall as a real one. Functions with several forms are told apart by the length of the answer. */
export function fakeChain(abi: Abi, say: Say, timeOf: (block: bigint) => number): ChainClient & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked, getBlock: async ({ blockNumber = 1n }: { blockNumber?: bigint } = {}) => ({ number: blockNumber, timestamp: BigInt(timeOf(blockNumber)) }),
    call: async ({ data, blockNumber }: { data: Hex; blockNumber: bigint }) => {
      const calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as readonly { target: Address; callData: Hex }[];
      const rows = calls.map(c => {
        const { functionName, args = [] } = decodeFunctionData({ abi, data: c.callData }) as { functionName: string; args?: readonly unknown[] }, target = c.target.toLowerCase(), value = say(target, functionName, args, blockNumber); asked.push(`${functionName}@${target}`);
        if (value === null || value === undefined) return { success: false, returnData: '0x' as Hex };
        const forms = abi.filter(x => x.type === 'function' && x.name === functionName && x.inputs.length === args.length) as { outputs: readonly unknown[] }[], form = forms.find(f => f.outputs.length === (Array.isArray(value) ? value.length : 1)) ?? forms[0]!;
        return { success: true, returnData: encodeFunctionResult({ abi: [form], functionName, result: value } as never) as Hex };
      });
      return { data: encodeAbiParameters(multicall3Abi[0].outputs, [rows]) };
    },
  } as unknown as ChainClient & { asked: string[] };
}
export const either = (...all: Say[]): Say => (...x) => { for (const f of all) { const v = f(...x); if (v !== undefined) return v; } return undefined; };
