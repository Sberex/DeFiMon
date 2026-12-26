import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { classifyContract, contractUses, displayName, protocolsUsed, type ContractIdentity, type ContractUse } from '../server/tx-history/protocols';
import type { ChainReads } from '../server/tx-history/chain-reads';
import type { ChainTx } from '../server/tx-history/types';
import { MonthsReport } from '../src/WalletMonths';
import { WALLET_MONTHS_VERSION, type WalletMonthsReport } from '../src/wallet-months';

const W = '0x5ca1ab1e0000000000000000000000000000beef', pad = (a: string) => `0x${a.slice(2).padStart(64, '0')}`;
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', VAULT = '0x1111111111111111111111111111111111111111', ROUTER = '0x2222222222222222222222222222222222222222';
const reads = { token: async () => ({ address: USDC, symbol: 'USDC', decimals: 6 }) } as unknown as ChainReads;
const tx = (logs: ChainTx['receipt']['logs']): ChainTx => ({
  network: 'ethereum', hash: '0xabc', block: 1, index: 0, timestamp: 1_765_000_000,
  tx: { hash: '0xabc', from: W, to: ROUTER, value: '0x0', input: '0x12345678', transactionIndex: '0x0', blockNumber: '0x1' },
  receipt: { transactionHash: '0xabc', status: '0x1', gasUsed: '0x1', logs, blockNumber: '0x1', transactionIndex: '0x0', from: W, to: ROUTER },
});
const log = (address: string, topics: string[], data = '0x') => ({ address, topics, data, logIndex: '0x0', transactionHash: '0xabc', blockNumber: '0x1' });

describe('protocols the wallet used', () => {
  it('finds the contract called, the other side of token transfers and contracts whose events name the wallet', async () => {
    const uses = await contractUses(tx([
      log(USDC, [TRANSFER, pad(W), pad(VAULT)], `0x${(250_000_000n).toString(16)}`),
      log(VAULT, ['0x' + 'ab'.repeat(32), pad(W)]),
      log(USDC, [TRANSFER, pad('0x9999999999999999999999999999999999999999'), pad(W)], '0x1'),
    ]), 'ethereum', W, reads, t => t === USDC && false);
    const byAddress = new Map(uses.map(u => [u.address, u]));
    expect(byAddress.get(ROUTER)?.flows).toEqual([]);
    expect(byAddress.get(VAULT)?.flows).toEqual([{ token: USDC, amount: -250 }]);
    expect(byAddress.has('0x9999999999999999999999999999999999999999')).toBe(true);
  });
  it('names protocols from verified source names and token symbols', () => {
    const id = (name: string | null, symbol: string | null = null): ContractIdentity => ({ contract: true, name, symbol });
    expect(classifyContract(id('PendleRouterV4'), VAULT)).toMatchObject({ protocol: 'Pendle', status: 'overview' });
    expect(classifyContract(id(null, 'PT-sUSDE-26MAR2026'), VAULT)).toMatchObject({ protocol: 'Pendle' });
    // Morpho's official deposit/withdraw bundle (morpho-org/bundles VaultBundlesV1, Ethereum 0x0291…650B).
    expect(classifyContract(id('VaultBundlesV1'), VAULT)).toMatchObject({ protocol: 'Morpho', status: 'rebuilt' });
    expect(classifyContract(id('MetaAggregationRouterV2'), VAULT)).toMatchObject({ protocol: 'KyberSwap', status: 'route' });
    expect(classifyContract(id('PoolInstance'), VAULT)).toMatchObject({ protocol: 'Aave', status: 'rebuilt' });
    expect(classifyContract(id('Permit2'), VAULT).status).toBe('infrastructure');
    // Places of the years before 2025 that the engine rebuilds, and those it does not.
    for (const [name, symbol, protocol] of [['FraxlendPair', 'FraxlendV1 - WBTC/FRAX', 'Frax'], ['FraxUnifiedFarm_ERC20_Fraxlend', null, 'Frax'], ['StakedFrax', 'sFRAX', 'Frax'], ['LendingPoolCore', null, 'Aave'], ['LendingPool', null, 'Aave'], ['StakeToken', 'stkGHO', 'Aave'], ['RewardEscrowV2', null, 'Synthetix'], [null, 'FRcrvUSD-f-gauge', 'Curve gauges']] as const) expect(classifyContract(id(name, symbol ?? undefined), VAULT)).toMatchObject({ protocol, status: 'rebuilt' });
    for (const [name, symbol, protocol] of [['CErc20Delegator', 'cDAI', 'Compound v2'], ['VBep20Delegator', 'vDAI', 'Venus'], ['QiErc20Delegator', 'qiUSDC', 'BENQI'], ['MErc20Delegator', 'mUSDC', 'Moonwell']] as const) expect(classifyContract(id(name, symbol), VAULT)).toMatchObject({ protocol, status: 'overview' });
    expect(classifyContract(id('CErc20DelegatorKYC', 'fUSDC'), '0x465a5a630482f3abD6d3b84B39B29b07214d19e5', 'ethereum')).toMatchObject({ protocol: 'Flux Finance', status: 'overview' });
    expect(classifyContract(id(null), '0x471686c42792F93528B000beF54bC10E3aa2045f', 'ethereum')).toMatchObject({ protocol: 'Morpho Midnight', status: 'overview' });
    for (const [name, symbol, protocol] of [[null, 'yvSNX', 'Yearn'], ['PancakePair', 'Cake-LP', 'PancakeSwap'], ['FraxCCFarmV4_cvxLP', null, 'FraxCCFarmV4_cvxLP']] as const) expect(classifyContract(id(name, symbol ?? undefined), VAULT)).toMatchObject({ protocol, status: 'unsupported' });
    expect(classifyContract(id(null, 'FRAX3CRV-f'), VAULT)).toMatchObject({ protocol: 'Curve', status: 'route' }); expect(classifyContract(id('CometWithExtendedAssetList', 'cUSDCv3'), VAULT)).toMatchObject({ protocol: 'Compound', status: 'rebuilt' });
    expect(classifyContract(id('OAdapterUpgradeable'), VAULT)).toMatchObject({ protocol: 'LayerZero', status: 'route' });
    expect(classifyContract(id('BurnWithFromMintTokenPool'), VAULT)).toMatchObject({ protocol: 'Chainlink CCIP' });
    expect(classifyContract(id('InsuranceCapitalLayer'), VAULT)).toMatchObject({ protocol: 'InsuranceCapitalLayer', status: 'unsupported' });
    expect(displayName(id('TransparentUpgradeableProxy', 'sUSDx'), VAULT)).toBe('sUSDx');
    expect(displayName(id(null), VAULT)).toBe('Unknown contract 0x1111…1111');
  });
  it('groups contracts into protocols, leaves out people, plumbing, routes to rebuilt positions and contracts with no money moved', async () => {
    let n = 0;
    const use = (address: string, flows: ContractUse['flows'], handled = false): ContractUse => ({ network: 'ethereum', address, hash: `0x${++n}`, time: 1_765_000_000, flows, handled });
    const ids: Record<string, ContractIdentity> = {
      [VAULT]: { contract: true, name: 'InsuranceCapitalLayer', symbol: null }, [ROUTER]: { contract: true, name: 'BlueBundlesV1', symbol: null },
      '0x3333333333333333333333333333333333333333': { contract: false, name: null, symbol: null }, '0x4444444444444444444444444444444444444444': { contract: true, name: 'Permit2', symbol: null },
      '0x5555555555555555555555555555555555555555': { contract: true, name: 'FiatTokenV2_2', symbol: 'USDC' }, '0x6666666666666666666666666666666666666666': { contract: true, name: 'PendleRouterV4', symbol: null },
    };
    const rows = await protocolsUsed([
      use(VAULT, [{ token: USDC, amount: -1000 }]), use(VAULT, [{ token: USDC, amount: 200 }]),
      use(ROUTER, [{ token: USDC, amount: -500 }], true), use('0x3333333333333333333333333333333333333333', [{ token: USDC, amount: -5 }]),
      use('0x4444444444444444444444444444444444444444', []), use('0x5555555555555555555555555555555555555555', []),
      use('0x6666666666666666666666666666666666666666', [{ token: 'unpriced', amount: -1 }]),
    ], async (_n, a) => ids[a]!, (_n, token) => token === USDC ? 1 : null);
    expect(rows.map(r => r.protocol)).toEqual(['InsuranceCapitalLayer', 'Pendle']);
    expect(rows[0]).toMatchObject({ status: 'unsupported', transactions: 2, sentUsd: 1000, receivedUsd: 200 });
    expect(rows[1]).toMatchObject({ status: 'overview', unpricedFlows: 1 });
  });
  it('shows the list on History, grouped by DeFiMon support, with explorer links', () => {
    const report: WalletMonthsReport = {
      version: WALLET_MONTHS_VERSION, address: W, generatedAt: '', from: '2026-11-01T00:00:00.000Z', to: '2026-12-16T00:00:00.000Z', anchor: { savedAt: '', file: null }, networks: ['ethereum'],
      columns: ['2026-11-01T00:00:00.000Z', '2026-12-16T00:00:00.000Z'], netValueByChain: [], months: [], holdings: [], positionRates: [],
      protocols: [
        { protocol: 'InsuranceCapitalLayer', kind: 'Unknown', status: 'unsupported', networks: ['ethereum'], contracts: [{ network: 'ethereum', address: VAULT, name: 'InsuranceCapitalLayer' }], transactions: 4, sentUsd: 1172147, receivedUsd: 0, unpricedFlows: 0, firstTime: '2026-11-02T00:00:00.000Z', lastTime: '2026-12-02T00:00:00.000Z', exampleHash: '0x1' },
        { protocol: 'Pendle', kind: 'Yield', status: 'overview', networks: ['ethereum'], contracts: [], transactions: 65, sentUsd: 1, receivedUsd: 1, unpricedFlows: 0, firstTime: '2026-11-02T00:00:00.000Z', lastTime: '2026-12-02T00:00:00.000Z', exampleHash: '0x2' },
        { protocol: 'Morpho', kind: 'Lending', status: 'rebuilt', networks: ['ethereum'], contracts: [], transactions: 9, sentUsd: 1, receivedUsd: 1, unpricedFlows: 0, firstTime: '2026-11-02T00:00:00.000Z', lastTime: '2026-12-02T00:00:00.000Z', exampleHash: '0x3' },
      ],
      transactions: { total: 0, byCategory: {}, spamRemoved: 0, byNetwork: {} }, bridges: { pairs: 0, byMethod: {}, costUsd: 0, unmatched: [] },
      coverage: { notRebuilt: [], priceGaps: [], rateSources: {}, unmodeledRates: [], unpricedTokens: [], nativeCheck: {}, notes: [] },
    };
    const html = renderToStaticMarkup(createElement(MonthsReport, { report }));
    expect(html).toContain('Protocols DeFiMon does not support');
    expect(html).toContain('Not supported by DeFiMon (1)');
    expect(html).toContain('Shown in Wallet overview, not yet in this history (1)');
    expect(html).toContain('$1,172,147');
    expect(html).toContain(`https://etherscan.io/address/${VAULT}`);
    expect(html).toContain('Also used and fully rebuilt: Morpho.');
    // Reports made before the list existed say when it appears.
    expect(renderToStaticMarkup(createElement(MonthsReport, { report: { ...report, protocols: undefined } }))).toContain('This list appears after the next daily rebuild.');
  });
});

it('discovers Plasma lending contracts without source names and distinguishes the same address on other networks', async () => {
  const addresses = ['0x52aa899454998be5b000ad077a46bbe360f4e497', '0x767d33217e7d2670695ffe2a104548b780f4f5d8'];
  const unknown = { contract: true, name: null, symbol: null };
  const rows = await protocolsUsed(addresses.map(address => ({
    network: 'plasma', address, hash: '0xabc', time: 1765000000, flows: [{ token: USDC, amount: 1 }],
  })), async () => unknown, () => 1);
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ protocol: 'Fluid', status: 'rebuilt' }),
    expect.objectContaining({ protocol: 'Euler', status: 'rebuilt' }),
  ]));
  expect(classifyContract(unknown, addresses[0]!, 'ethereum').status).toBe('unsupported');
});
