import { expect, it } from 'vitest';
import { networkNetValues } from '../src/NetworksBreakdown';
import { combinedExample, example } from '../src/example';
import { uniswapTotals, type UniswapResult } from '../src/uniswap';

it('reconciles network values with checked wallet, lending and Uniswap totals, hiding zero networks', () => {
  const p = structuredClone(combinedExample);
  p.uniswap = [{ network: 'base', chain: 'Base', status: 'partial', version: 3, positions: [{ netValueUsd: 250 }, { netValueUsd: null }] }] as UniswapResult[];
  p.wallets!.push({ chain: 'Monad', status: 'ok', tokens: [], pricedValueUsd: 0, unpricedCount: 0, coverage: '' });
  const rows = networkNetValues(p);
  const lending = p.protocols.filter(r => ['ok', 'partial'].includes(r.status)).flatMap(r => r.positions).filter(v => v.suppliedUsd !== null && v.debtUsd !== null).reduce((sum,v) => sum + v.suppliedUsd! - v.debtUsd!, 0);
  const wallet = p.wallets!.reduce((sum,w) => sum + (w.pricedValueUsd ?? 0),0);
  expect(rows.reduce((sum,r) => sum + r.netValueUsd,0)).toBeCloseTo(lending + wallet + uniswapTotals(p.uniswap).valueUsd);
  expect(rows.find(r => r.chain === 'Base')?.netValueUsd).toBe(250);
  expect(rows.find(r => r.chain === 'Monad')).toBeUndefined();
  expect(rows.map(r => r.netValueUsd)).toEqual(rows.map(r => r.netValueUsd).sort((a,b) => b-a));
});
it('supports single-chain legacy snapshots, incomplete prices and negative values without treating failed reads as holdings', () => {
  const p = structuredClone(example); p.protocols = [p.protocols[0]];
  p.protocols[0].positions = [{ ...p.protocols[0].positions[0], suppliedUsd: null }, { ...p.protocols[0].positions[0], suppliedUsd: 100, debtUsd: 150 }];
  p.protocols.push({ ...p.protocols[0], chain: 'Monad', status: 'error', positions: [{ ...p.protocols[0].positions[1], suppliedUsd: 10000 }] });
  p.wallets = [{ chain: 'Base', status: 'ok', pricedValueUsd: 10, unpricedCount: 0, coverage: '', tokens: [] }, { chain: 'Plasma', status: 'partial', pricedValueUsd: null, unpricedCount: 1, coverage: '', tokens: [] }];
  expect(networkNetValues(p)).toEqual([{ chain: 'Base', netValueUsd: 10 }, { chain: 'Ethereum', netValueUsd: -50 }]);
});
