import { expect, it } from 'vitest';
import { merklBalanceTotals } from '../src/merkl-totals';
import { merklExample } from '../src/merkl-example';
import { combinedExample } from '../src/example';
import { networkNetValues } from '../src/NetworksBreakdown';

it('counts unclaimed plus pending once and reconciles the network breakdown', () => {
  const totals = merklBalanceTotals(merklExample, combinedExample.address);
  expect(totals).toMatchObject({ unclaimedUsd: 95, pendingUsd: 14.5, valueUsd: 109.5, hasKnown: true, partial: false });
  const sum = (rewards?: typeof merklExample) => networkNetValues(combinedExample, rewards).reduce((s, n) => s + n.netValueUsd, 0);
  expect(sum(merklExample) - sum()).toBe(109.5);
  expect(merklBalanceTotals(structuredClone(merklExample), combinedExample.address)).toEqual(totals);
});
it('ignores another wallet and unavailable network records', () => {
  expect(merklBalanceTotals(merklExample, '0x2222222222222222222222222222222222222222')).toMatchObject({ valueUsd: 0, partial: true, hasKnown: false });
  const rewards = structuredClone(merklExample);
  rewards.networks[0].status = 'error';
  expect(merklBalanceTotals(rewards, rewards.address)).toMatchObject({ valueUsd: 24.5, partial: true });
  expect(merklBalanceTotals(null, rewards.address)).toMatchObject({ valueUsd: 0, partial: true, hasKnown: false });
});
it('preserves verified components of partial networks without guessing unpriced balances', () => {
  const rewards = structuredClone(merklExample);
  rewards.networks[0].status = 'partial';
  rewards.networks[0].unclaimedUsd = null;
  rewards.networks[0].pendingUsd = null;
  rewards.networks[0].rewards[0].pendingUsd = null;
  expect(merklBalanceTotals(rewards, rewards.address)).toMatchObject({ valueUsd: 99.5, partial: true });
  rewards.networks[0].rewards[0].unclaimedUsd = Number.NaN;
  expect(merklBalanceTotals(rewards, rewards.address)).toMatchObject({ valueUsd: 24.5, partial: true });
});
it('does not double count repeated chain or token records', () => {
  const rewards = structuredClone(merklExample);
  rewards.networks[0].rewards.push({ ...rewards.networks[0].rewards[0], address: rewards.networks[0].rewards[0].address.toUpperCase() });
  rewards.networks.push(structuredClone(rewards.networks[0]));
  expect(merklBalanceTotals(rewards, rewards.address.toUpperCase())).toMatchObject({ valueUsd: 109.5, partial: true });
});
