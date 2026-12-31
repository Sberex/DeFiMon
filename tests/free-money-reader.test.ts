import { expect, it, vi } from 'vitest';
import { encodeAbiParameters, encodeFunctionResult, keccak256, parseAbiParameters } from 'viem';
import { createFreeMoneyReader, type FreeMoneyWatch } from '../server/free-money-reader';
import { morphoCoreAbi, morphoMulticallAbi, morphoIrmAbi } from '../server/abis/morpho';
import type { ChainClient } from '../server/rpc';
import { midnightContracts } from '../server/deployments/midnight';
const token = '0x1111111111111111111111111111111111111111', zero = '0x0000000000000000000000000000000000000000';
const params = { loanToken: token, collateralToken: token, oracle: token, irm: zero, lltv: 800000000000000000n } as const;
const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'), [params.loanToken, params.collateralToken, params.oracle, params.irm, params.lltv]));
const watch: FreeMoneyWatch = { address: token, network: 'ethereum', protocol: 'morpho', positionId: `morpho-market-${id}`, ruleUpdatedAt: '2026-11-22T10:00:00.000Z' };
function fixture(fail = false, inactive = false) {
  const call = vi.fn(async ({ blockNumber }: any) => {
    expect(blockNumber).toBe(100n); if (fail) throw Error('private-provider-url');
    const state = { totalSupplyAssets: 1000000000n, totalSupplyShares: 1000000000n, totalBorrowAssets: 700000000n, totalBorrowShares: 700000000n, lastUpdate: 1n, fee: 0n };
    return { data: encodeFunctionResult({ abi: morphoMulticallAbi, functionName: 'aggregate3', result: [{ success: true, returnData: '0x' }, { success: true, returnData: encodeFunctionResult({ abi: morphoCoreAbi, functionName: 'market', result: state }) }] }) };
  });
  const client = { getChainId: async () => 1, getBlockNumber: async () => 100n, call, readContract: async ({ functionName, blockNumber }: any) => {
    expect(blockNumber).toBe(100n);
    if (functionName === 'position') return { supplyShares: inactive ? 0n : 1n, borrowShares: 0n, collateral: 0n };
    if (functionName === 'idToMarketParams') return params;
    if (functionName === 'symbol') return 'USDC'; if (functionName === 'decimals') return 6;
    throw Error('Unexpected read');
  } } as unknown as ChainClient;
  return { client, call };
}
it('reads pinned, accrued Morpho liquidity exactly and shares market reads across watched wallets', async () => {
  const f = fixture(), reader = createFreeMoneyReader(() => f.client);
  const first = await reader(watch), second = await reader({ ...watch, address: '0x2222222222222222222222222222222222222222' });
  expect(first.status).toBe('ok'); expect(first.readings[0]).toMatchObject({ rawAmount: '300000000', decimals: 6, market: id, symbol: 'USDC', label: 'USDC / USDC', borrowApr: 0 });
  // The fixture's deposit is one share, a millionth of a millionth of a coin.
  expect(first.readings[0]).toMatchObject({ side: 'lent', own: 0 }); expect(second.readings).toEqual(first.readings); expect(f.call).toHaveBeenCalledTimes(1);
});
it('separates unreadable liquidity and inactive positions from real zero and never leaks RPC details', async () => {
  expect((await createFreeMoneyReader(() => fixture(false, true).client)(watch)).status).toBe('inactive');
  const failure = await createFreeMoneyReader(() => fixture(true).client)(watch);
  expect(failure.status).toBe('error'); expect(failure.readings).toEqual([]); expect(JSON.stringify(failure)).not.toContain('private-provider-url');
});

it('reads Fluid vault availability while verifying NFT ownership', async () => {
  const market = '0x2222222222222222222222222222222222222222';
  const client = { getChainId: async () => 1, getBlockNumber: async () => 100n, readContract: async ({ functionName, blockNumber }: any) => {
    expect(blockNumber).toBe(100n);
    if (functionName === 'positionByNftId') return [{ owner: token, supply: 1n, borrow: 1n }, { vault: market, isSmartDebt: false, constantVariables: { vaultId: 7n, borrow: market, borrowToken: { token0: token, token1: zero } }, limitsAndAvailability: { borrowable: 123456789n } }];
    if (functionName === 'decimals') return 6; if (functionName === 'symbol') return 'USDC'; throw Error('Unexpected read');
  } } as unknown as ChainClient;
  const reader = createFreeMoneyReader(() => client);
  expect((await reader({ ...watch, protocol: 'fluid', positionId: 'fluid-nft-7' })).readings[0]).toMatchObject({ market, rawAmount: '123456789', decimals: 6, side: 'borrowed', own: 0.000001 });
  expect((await reader({ ...watch, address: market, protocol: 'fluid', positionId: 'fluid-nft-7' })).status).toBe('inactive');
});
/** One Aave reserve of USDC: 100 coins are borrowed and 800 are not, the borrowing cap is 500 and the target 90%. */
function aave(debt: bigint, bits = 0n, cap = 500n) {
  const market = '0x2222222222222222222222222222222222222222';
  return { market, client: { getChainId: async () => 1, getBlockNumber: async () => 100n, readContract: async ({ functionName, blockNumber }: any) => {
    expect(blockNumber).toBe(100n);
    switch (functionName) {
      case 'getPool': case 'getPoolDataProvider': case 'getPriceOracle': return market;
      case 'getUserAccountData': return [100000000n, debt * 100n, 0n, 8500n, 8000n, 1700000000000000000n];
      case 'getUserEMode': return 0n;
      case 'getAllReservesTokens': return [{ symbol: 'USDC', tokenAddress: token }];
      case 'BASE_CURRENCY_UNIT': return 100000000n;
      case 'getUserReserveData': return [1000000n, 0n, debt, 0n, 0n, 0n, 0n, 0n, true];
      case 'getReserveConfigurationData': return [6n, 8000n, 8500n, 10500n, 1000n, true, true, false, true, false];
      case 'getAssetPrice': return 100000000n;
      case 'getConfiguration': return { data: (cap << 80n) | (1n << 56n) | (1n << 58n) | bits };
      case 'getInterestRateStrategyAddress': return market; case 'getInterestRateDataBps': return { target: 9000, start: 0, slope1: 360, slope2: 6000 };
      case 'getReserveData': return [0n, 0n, 0n, 0n, 100000000n, 0n, 4444444444444444444444444n, 0n, 0n, 0n, 0n, 1n];
      case 'getReserveTokensAddresses': return [market, market, market];
      case 'balanceOf': return 1000000000n;
      case 'getVirtualUnderlyingBalance': return 800000000n;
      case 'decimals': return 6;
      case 'symbol': return 'USDC';
      default: throw Error('Unsupported read');
    }
  } } as unknown as ChainClient };
}
it('reads for an Aave loan what can still be borrowed under the cap, and for a deposit what can be taken out', async () => {
  const read = async ({ market, client }: ReturnType<typeof aave>) => { const r = await createFreeMoneyReader(() => client)({ ...watch, protocol: 'aave-v3', positionId: 'aave-main' }); expect(r.status).toBe('ok'); expect(r.readings).toHaveLength(1); expect(r.readings[0].market).toBe(market); return r.readings[0]; };
  expect(await read(aave(500000n))).toMatchObject({ rawAmount: '400000000', side: 'borrowed', own: 0.5 });
  expect(await read(aave(0n))).toMatchObject({ rawAmount: '800000000', side: 'lent', own: 1 });
  const FROZEN = 1n << 57n, PAUSED = 1n << 60n;
  // Nobody can borrow from a frozen reserve, but its lenders can leave.
  expect(await read(aave(500000n, FROZEN))).toMatchObject({ rawAmount: '0' }); expect(await read(aave(0n, FROZEN))).toMatchObject({ rawAmount: '800000000' }); expect(await read(aave(0n, PAUSED))).toMatchObject({ rawAmount: '0' });
});
it('reads for the alert "You can borrow more" how far the market of a loan is from its target, and nothing for a deposit', async () => {
  const read = async (f: ReturnType<typeof aave>, more = true) => (await createFreeMoneyReader(() => f.client)({ ...watch, protocol: 'aave-v3', positionId: 'aave-main', borrowMore: more })).readings[0];
  // 100 of 900 are lent out. 710 more bring it to 90%, but the cap leaves 400.
  const capped = (await read(aave(500000n))).room!; expect(capped).toMatchObject({ target: .9, amount: 400, limited: true }); expect(capped.use).toBeCloseTo(100 / 900, 10);
  const open = (await read(aave(500000n, 0n, 0n))).room!; expect(open.limited).toBe(false); expect(open.amount).toBeCloseTo(710, 6); expect(open.apr).toBeCloseTo(.036, 6);
  expect((await read(aave(500000n), false)).room).toBeUndefined(); expect((await read(aave(0n))).room).toBeUndefined();
  // A rate that can't be worked out leaves the rest of the reading as it is.
  const broken = aave(500000n), ask = broken.client.readContract as any; broken.client.readContract = (async (a: any) => { if (a.functionName === 'getInterestRateDataBps') throw Error('No answer'); return ask(a); }) as any;
  expect(await read(broken)).toMatchObject({ rawAmount: '400000000', room: null });
});
/** A vault with 5 idle coins that lent `shares` to the market of the fixture, where 300 are free. */
function vault(shares: bigint, adapter?: (name: string) => unknown) {
  const f = fixture(), address = '0x3333333333333333333333333333333333333333', market = '0x2222222222222222222222222222222222222222';
  return { address, client: { ...f.client, readContract: (async (args: any) => {
    switch (args.functionName) {
      case 'symbol': return args.address === address ? 'steakUSDC' : 'USDC';
      case 'asset': return token; case 'withdrawQueueLength': if (adapter) throw Error('Not a V1 vault'); return 1n; case 'adaptersLength': return 1n; case 'adapters': return market; case 'parentVault': return address; case 'realAssets': return 90000000n;
      case 'midnight': case 'morpho': case 'morphoVaultV1': case 'marketIdsLength': case 'marketIds': case 'expectedSupplyAssets': { const value = adapter!(args.functionName); if (value === undefined) throw Error('Reverted'); return value; } case 'withdrawQueue': return id; case 'MORPHO': return '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb';
      case 'balanceOf': return args.address === token ? 5000000n : 200000000n; case 'convertToAssets': return args.args[0] * 2n;
      case 'position': return { supplyShares: args.args[1].toLowerCase() === address ? shares : 0n, borrowShares: 0n, collateral: 0n };
      default: return (f.client.readContract as any)(args);
    }
  }) as any } as unknown as ChainClient };
}
it('adds up what a vault could pay out: its idle coins, and of each market no more than it lent and no more than is free', async () => {
  const read = async (shares: bigint) => { const v = vault(shares), r = await createFreeMoneyReader(() => v.client)({ ...watch, protocol: 'morpho', positionId: `morpho-vault-${v.address}` }); expect(r).toMatchObject({ status: 'ok' }); expect(r.readings).toHaveLength(1); return r.readings[0]; };
  expect(await read(500000000n)).toMatchObject({ rawAmount: '305000000', label: 'steakUSDC vault', side: 'lent', own: 400 });
  expect(Number((await read(100000000n)).rawAmount) / 1e6).toBeCloseTo(104.9, 1);
});
it('reads the markets of a newer vault, counts loans that end on a fixed day as nothing, and refuses a part that it does not know', async () => {
  const read = async (adapter: Record<string, unknown>) => { const v = vault(0n, name => adapter[name]); return createFreeMoneyReader(() => v.client)({ ...watch, protocol: 'morpho', positionId: `morpho-vault-${v.address}` }); };
  const morpho = '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb';
  expect((await read({ morpho, marketIdsLength: 1n, marketIds: id, expectedSupplyAssets: 90000000n })).readings).toMatchObject([{ rawAmount: '95000000', own: 400 }]);
  expect((await read({ midnight: midnightContracts.ethereum })).readings).toMatchObject([{ rawAmount: '5000000' }]);
  expect(await read({ midnight: morpho })).toMatchObject({ status: 'error', readings: [] }); expect((await read({})).status).toBe('error');
});

it('captures Morpho instantaneous borrowing APR at the liquidity block and keeps liquidity readable if its rate fails', async () => {
  for (const unavailable of [false, true]) {
    const f = fixture(), marketParams = { ...params, irm: token } as const;
    const marketId = keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'), [marketParams.loanToken, marketParams.collateralToken, marketParams.oracle, marketParams.irm, marketParams.lltv]));
    const originalRead = f.client.readContract;
    f.client.readContract = (async (args: any) => args.functionName === 'idToMarketParams' ? marketParams : originalRead(args)) as any;
    f.call.mockImplementationOnce(f.call.getMockImplementation()!).mockImplementationOnce(async ({blockNumber}:any) => {
      expect(blockNumber).toBe(100n); if (unavailable) throw Error('private-provider-url');
      return {data: encodeFunctionResult({abi:morphoMulticallAbi,functionName:'aggregate3',result:[{success:true,returnData:'0x'},{success:true,returnData:encodeFunctionResult({abi:morphoIrmAbi,functionName:'borrowRateView',result:1000000000n})}]})};
    });
    const reader=createFreeMoneyReader(()=>f.client), result=await reader({...watch,positionId:`morpho-market-${marketId}`});
    expect(result.status).toBe('ok');expect(result.readings[0]).toMatchObject({rawAmount:'300000000',borrowApr:unavailable?null:.031536});
    expect(f.call).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result)).not.toContain('private-provider-url');
  }
});
it('reads the Lido Lend market on Lido\'s own core and refuses other Lido Lend market ids', async () => {
  const LIDO_ID = '0xe4af8961b4e5a779b85d8c461be1007e4b78a7933976e0a5f23121682020de29', f = fixture(), cores: string[] = [];
  const client = { ...f.client, readContract: async (args: any) => { if (args.functionName === 'position') cores.push(args.address.toLowerCase()); return (f.client.readContract as any)(args); } } as unknown as ChainClient;
  const reader = createFreeMoneyReader(() => client);
  const ok = await reader({ ...watch, protocol: 'lido-lend', positionId: `lido-lend-market-${LIDO_ID}` });
  // The fixture's market params do not hash to the pinned id, so the hash check fails; what matters is the core used.
  expect(ok.status).not.toBe('unsupported'); expect(cores).toEqual(['0x026a770badc7126c7252ef8d407e5b9c56147491']);
  expect((await reader({ ...watch, protocol: 'lido-lend', positionId: `lido-lend-market-${id}` })).status).toBe('error');
});
