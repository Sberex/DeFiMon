import { decodeFunctionData, encodeFunctionResult, parseAbi, type Hex } from 'viem';
import { v2Abi } from '../../server/uniswap/abis';

const aggregate3 = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[] returnData)',
]);

/** Serves raw aggregate3 eth_calls from a viem-style `multicall` mock, read at call time so tests can swap it. */
export function callFromMulticall(client: { multicall: (args: any) => Promise<any[]> }) {
  return async ({ data, blockNumber }: { data: Hex; blockNumber: bigint }) => {
    const { args } = decodeFunctionData({ abi: aggregate3, data });
    const contracts = args[0].map(c => {
      const { functionName, args } = decodeFunctionData({ abi: v2Abi, data: c.callData });
      return { address: c.target.toLowerCase(), abi: v2Abi, functionName, args: args ?? [] };
    });
    const rows = await client.multicall({ contracts, blockNumber, allowFailure: true });
    if (rows.length !== contracts.length) return { data: '0x' as Hex };
    return {
      data: encodeFunctionResult({
        abi: aggregate3,
        functionName: 'aggregate3',
        result: rows.map((r: any, i: number) => r.status === 'success'
          ? { success: true, returnData: encodeFunctionResult({ abi: v2Abi, functionName: contracts[i].functionName as any, result: r.result }) }
          : { success: false, returnData: '0x' as Hex }),
      }),
    };
  };
}
