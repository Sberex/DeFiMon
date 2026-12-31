import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mergeUnsupportedProtocols, supportFromNames } from '../server/tx-history/unsupported-registry';
import { publicUnsupportedProtocols, parseUnsupportedProtocols } from '../src/unsupported-protocols';
import { WALLET_MONTHS_VERSION, type ProtocolUseRow, type WalletMonthsReport } from '../src/wallet-months';
import { createApp } from '../server/app';
import type { WalletMonthsStore } from '../server/wallet-months-store';

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ICL = '0x1111111111111111111111111111111111111111', ICL2 = '0x2222222222222222222222222222222222222222', BUNDLES = '0x3333333333333333333333333333333333333333';
const row = (protocol: string, address: string, over: Partial<ProtocolUseRow> = {}): ProtocolUseRow => ({
  protocol, kind: 'Unknown', status: 'unsupported', networks: ['ethereum'], contracts: [{ network: 'ethereum', address, name: protocol }],
  transactions: 2, sentUsd: 100, receivedUsd: 10, unpricedFlows: 0, firstTime: '2026-10-01T00:00:00.000Z', lastTime: '2026-11-01T00:00:00.000Z', exampleHash: '0xabc', exampleNetwork: 'ethereum', ...over,
});
const report = (address: string, generatedAt: string, protocols: ProtocolUseRow[]) => ({
  version: WALLET_MONTHS_VERSION, address, generatedAt, from: '2026-09-01T00:00:00.000Z', to: generatedAt, protocols,
} as unknown as WalletMonthsReport);
const none = () => null;

describe('unsupported protocols list', () => {
  it('lists a protocol used by two wallets once, with one line per wallet and totals', () => {
    const file = mergeUnsupportedProtocols(null, [
      report(A, '2026-12-17T01:00:00.000Z', [row('InsuranceCapitalLayer', ICL), row('Aave', '0x9999999999999999999999999999999999999999', { status: 'rebuilt' })]),
      report(B, '2026-12-17T02:00:00.000Z', [row('InsuranceCapitalLayer', ICL2, { networks: ['arbitrum'], contracts: [{ network: 'arbitrum', address: ICL2, name: 'InsuranceCapitalLayer' }], sentUsd: 50 })]),
    ], none, '2026-12-17T03:00:00.000Z');
    expect(file.protocols).toHaveLength(1);
    const p = file.protocols[0]!;
    expect(p).toMatchObject({ protocol: 'InsuranceCapitalLayer', status: 'unsupported', networks: ['ethereum', 'arbitrum'], firstRecordedAt: '2026-12-17T03:00:00.000Z' });
    expect(p.contracts).toHaveLength(2);
    expect(p.totals).toMatchObject({ wallets: 2, transactions: 4, sentUsd: 150, receivedUsd: 20 });
    expect(file.wallets.map(w => w.address)).toEqual([A, B]);
  });

  it('replaces a wallet\'s line on its next rebuild instead of counting it twice, and keeps the first-recorded date', () => {
    const first = mergeUnsupportedProtocols(null, [report(A, '2026-12-16T01:00:00.000Z', [row('StakedUSDx', ICL)])], none, '2026-12-16T02:00:00.000Z');
    const second = mergeUnsupportedProtocols(first, [report(A, '2026-12-17T01:00:00.000Z', [row('StakedUSDx', ICL, { transactions: 3, sentUsd: 120 })])], none, '2026-12-17T02:00:00.000Z');
    expect(second.protocols).toHaveLength(1);
    expect(second.protocols[0]!.totals).toMatchObject({ wallets: 1, transactions: 3, sentUsd: 120 });
    expect(second.protocols[0]!.firstRecordedAt).toBe('2026-12-16T02:00:00.000Z');
  });

  it('joins an unknown contract that later gets a verified name, by its address', () => {
    const first = mergeUnsupportedProtocols(null, [report(A, '2026-12-16T01:00:00.000Z', [row('Unknown contract 0x1111…1111', ICL, { contracts: [{ network: 'ethereum', address: ICL, name: null }] })])], none);
    const second = mergeUnsupportedProtocols(first, [report(B, '2026-12-17T01:00:00.000Z', [row('TokenizedVault', ICL)])], none);
    expect(second.protocols).toHaveLength(1);
    expect(second.protocols[0]!.protocol).toBe('TokenizedVault');
    expect(second.protocols[0]!.contracts[0]!.name).toBe('TokenizedVault');
  });

  it('marks a protocol resolved when DeFiMon now recognises it, and keeps it in the list', () => {
    const first = mergeUnsupportedProtocols(null, [report(A, '2026-12-16T01:00:00.000Z', [row('VaultBundlesV1', BUNDLES), row('StakedUSDx', ICL)])], none, '2026-12-16T02:00:00.000Z');
    // A newer rebuild files the contract under Morpho.
    const viaReport = mergeUnsupportedProtocols(first, [report(A, '2026-12-17T01:00:00.000Z', [row('Morpho', BUNDLES, { status: 'rebuilt' }), row('StakedUSDx', ICL)])], none, '2026-12-17T02:00:00.000Z');
    const resolved = viaReport.protocols.find(p => p.protocol === 'VaultBundlesV1')!;
    expect(resolved).toMatchObject({ status: 'resolved', resolvedAt: '2026-12-17T02:00:00.000Z', supportedAs: { protocol: 'Morpho', status: 'rebuilt' } });
    expect(viaReport.protocols.map(p => p.status)).toEqual(['unsupported', 'resolved']);
    // Or today's name rules match the saved contract name (Pendle is read by Wallet overview).
    const viaNames = mergeUnsupportedProtocols(first, [], supportFromNames({ [`ethereum:${ICL}`]: { contract: true, name: 'PendleRouterV4', symbol: null } }));
    expect(viaNames.protocols.find(p => p.protocol === 'StakedUSDx')).toMatchObject({ status: 'resolved', supportedAs: { protocol: 'Pendle', status: 'overview' } });
    // Morpho's VaultBundlesV1, recorded as unsupported before its rule existed, resolves from its saved name.
    expect(mergeUnsupportedProtocols(first, [], supportFromNames({ [`ethereum:${BUNDLES}`]: { contract: true, name: 'VaultBundlesV1', symbol: null } }))
      .protocols.find(p => p.protocol === 'VaultBundlesV1')).toMatchObject({ status: 'resolved', supportedAs: { protocol: 'Morpho', status: 'rebuilt' } });
    // Resolved stays resolved with its first date on later runs.
    const later = mergeUnsupportedProtocols(viaReport, [], none, '2026-12-18T00:00:00.000Z');
    expect(later.protocols.find(p => p.protocol === 'VaultBundlesV1')!.resolvedAt).toBe('2026-12-17T02:00:00.000Z');
  });

  it('leaves private wallets out of the page, their sums and their networks too', () => {
    const file = mergeUnsupportedProtocols(null, [
      report(A, '2026-12-17T01:00:00.000Z', [row('InsuranceCapitalLayer', ICL), row('Bundles', BUNDLES)]),
      report(B, '2026-12-17T02:00:00.000Z', [row('InsuranceCapitalLayer', ICL2, { networks: ['arbitrum'], contracts: [{ network: 'arbitrum', address: ICL2, name: 'InsuranceCapitalLayer' }], sentUsd: 50 })]),
    ], none), pub = publicUnsupportedProtocols(file, new Set([A]));
    expect(pub.wallets.map(w => w.address)).toEqual(['0xbbbb…bbbb']); expect(pub.protocols.map(p => p.protocol)).toEqual(['InsuranceCapitalLayer']);
    expect(pub.protocols[0]).toMatchObject({ networks: ['arbitrum'], contracts: [{ address: ICL2 }], totals: { wallets: 1, transactions: 2, sentUsd: 50, receivedUsd: 10 } }); expect(JSON.stringify(pub)).not.toContain('0xaaaa');
  });
  it('serves the page a copy with shortened wallet addresses', async () => {
    const file = mergeUnsupportedProtocols(null, [report(A, '2026-12-17T01:00:00.000Z', [row('StakedUSDx', ICL)])], none);
    expect(parseUnsupportedProtocols(JSON.parse(JSON.stringify(file)))).not.toBeNull();
    const pub = publicUnsupportedProtocols(file);
    expect(JSON.stringify(pub)).not.toContain(A);
    expect(pub.protocols[0]!.wallets[0]!.address).toBe('0xaaaa…aaaa');
    const store: WalletMonthsStore = { months: async () => null, ledger: async () => null, unsupportedProtocols: async () => file };
    const app = createApp(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, null, null, store);
    const server = app.listen(0); const port = (server.address() as { port: number }).port;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/unsupported-protocols`);
      expect(r.status).toBe(200);
      const body = await r.json();
      expect(body.protocols[0].protocol).toBe('StakedUSDx');
      expect(JSON.stringify(body)).not.toContain(A);
    } finally { server.close(); }
  });

  it('renders the hidden page shell', async () => {
    const { ProtocolsPage } = await import('../src/ProtocolsPage');
    const html = renderToStaticMarkup(createElement(ProtocolsPage));
    expect(html).toContain('Protocols DeFiMon does not support');
    expect(html).toContain('unsupported-protocols.json');
  });
});

it('resolves generic diamonds only when every address is covered, even without cached names', () => {
  const velora = '0x6a000f20005980200259b80c5102003040001068';
  const lifi = '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae';
  const check = supportFromNames({});
  expect(check('ethereum', velora.toUpperCase())?.protocol).toBe('Velora (ParaSwap)');
  expect(check('base', velora)).toBeNull();
  const group = (second: string) => row('DiamondCutFacet', velora, {
    contracts: [velora, second].map(address => ({ network: 'ethereum', address, name: 'DiamondCutFacet' })),
  });
  const refresh = (second: string) => mergeUnsupportedProtocols(null, [report(A, '2026-12-17', [group(second)])], check);
  expect(refresh(ICL).protocols[0]?.status).toBe('unsupported');
  const full = refresh(lifi);
  expect(full.protocols[0]).toMatchObject({ status: 'resolved', supportedAs: { protocol: 'Velora (ParaSwap) / LI.FI', status: 'route' } });
  expect(mergeUnsupportedProtocols(full, [], check).protocols).toEqual(full.protocols);
});

it('classifies independent UniswapX fillers as swap routes only', () => {
  expect(supportFromNames({})('ethereum', '0xbee3211ab312a8d065c4fef0247448e17a8da000'))
    .toEqual({ protocol: 'UniswapX fillers', status: 'route' });
});
