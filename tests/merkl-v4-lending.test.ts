import { expect, it } from 'vitest';
import { parseMerklOpportunity, readMerklApr, resolveMerklRules } from '../server/merkl-apr';
import { applyMerklApr } from '../src/merkl-rates';
import { supplyApr, totalMonthlyInterest } from '../src/monthly-interest';
import { rewards, wallet } from './fixtures/merkl-apr';
import { v4LendingFixture, ethenaHub, usde } from './fixtures/merkl-v4-lending';

function fixture() {
  const f = v4LendingFixture();
  const op = resolveMerklRules(parseMerklOpportunity(f.raw)!, f.campaign, wallet);
  const r = rewards(); r.opportunities = [op];
  return { ...f, op, r };
}
it('loads the live net-lending campaign type and verifies its exact hub and health-factor hook', async () => {
  const { raw, campaign } = fixture();
  const fetcher = (async (url: unknown) => new Response(JSON.stringify(String(url).includes('active-opportunities') ? [raw] : campaign))) as typeof fetch;
  const result = await readMerklApr(wallet, fetcher);
  expect(result.aprStatus).toBe('ok');
  expect(result.opportunities![0]).toMatchObject({ status: 'ready', apr: .0525, rules: { kind: 'aave-v4-net-lend', hubs: [{ address: ethenaHub, supplyAssets: [{ id: '3', token: usde }] }], healthFactorHooks: [{ maximum: 2 }] } });
});
it('adds the USDe incentive once to supply APR, monthly income and NPL without changing debt costs', () => {
  const { p, r } = fixture(), before = totalMonthlyInterest(p.protocols);
  const result = applyMerklApr(p, r), a = result.portfolio.protocols[0].positions[0].assets[0];
  expect(result.matches).toHaveLength(1);
  expect(supplyApr(a.supplyRate, undefined, a.merklSupplyRate)).toBeCloseTo(.0525153);
  const after = totalMonthlyInterest(result.portfolio.protocols);
  expect(after.nplUsd! - before.nplUsd!).toBeCloseTo(10000 * .0525 / 12);
  expect(after.paidUsd).toBe(before.paidUsd);
  expect(applyMerklApr(result.portfolio, r).portfolio).toEqual(result.portfolio);
});
it.each([2, 1.01])('accepts the campaign maximum health factor inclusively (%s)', hf => {
  const { p, r } = fixture(); p.protocols[0].positions[0].healthFactor = hf;
  expect(applyMerklApr(p, r).matches).toHaveLength(1);
});
it.each(['high-hf', 'no-debt', 'missing-hf', 'wrong-spoke', 'wrong-hub', 'wrong-token', 'partial', 'reconcile'])('withholds lending rewards for unverified or ineligible %s', change => {
  const { p, r } = fixture(), protocol = p.protocols[0], position = protocol.positions[0], asset = position.assets[0];
  if (change === 'high-hf') position.healthFactor = 2.01;
  if (change === 'no-debt') { position.debtUsd = 0; position.assets.forEach(a => { a.borrowed = 0; a.v4Reserves?.forEach(r => { r.borrowed = 0; }); }); }
  if (change === 'missing-hf') position.healthFactor = null;
  if (change === 'wrong-spoke') position.marketAddress = ethenaHub;
  if (change === 'wrong-hub') asset.v4Reserves![0].hub = usde;
  if (change === 'wrong-token') asset.address = ethenaHub;
  if (change === 'partial') protocol.status = 'partial';
  if (change === 'reconcile') asset.v4Reserves![0].supplied = 999;
  expect(applyMerklApr(p, r).matches).toHaveLength(0);
});
it('subtracts USDe debt across spokes and allocates the remaining net-supply incentive without double counting', () => {
  const { p, r } = fixture(), protocol = p.protocols[0], position = protocol.positions[0];
  const other = structuredClone(position); other.id = 'other'; other.marketAddress = usde;
  other.assets = [structuredClone(position.assets[0])];
  Object.assign(other.assets[0], { supplied: 0, borrowed: 2500, v4Reserves: [{ hub: ethenaHub, assetId: '3', supplied: 0, borrowed: 2500 }] });
  protocol.positions.push(other);
  expect(applyMerklApr(p, r).portfolio.protocols[0].positions[0].assets[0].merklSupplyRate?.apr).toBeCloseTo(.0525 * .75);
  other.assets[0].borrowed = 12000; other.assets[0].v4Reserves![0].borrowed = 12000;
  expect(applyMerklApr(p, r).portfolio.protocols[0].positions[0].assets[0].merklSupplyRate?.apr).toBe(0);
});
it.each(['missing-hooks', 'hook-type', 'hook-chain', 'hook-protocol', 'hook-target', 'hook-threshold', 'forwarder', 'token', 'asset-id', 'score', 'blacklist'])('rejects unsupported campaign rules: %s', change => {
  const { raw, campaign } = fixture(), params = campaign.campaigns[0].params, hook = params.hooks[0];
  if (change === 'missing-hooks') delete params.hooks;
  if (change === 'hook-type') hook.hookType = 18;
  if (change === 'hook-chain') hook.chainId = 42161;
  if (change === 'hook-protocol') hook.protocol = 2;
  if (change === 'hook-target') hook.targetBytesLike = 'invalid';
  if (change === 'hook-threshold') hook.healthFactorThreshold = 'NaN';
  if (change === 'forwarder') params.forwarders = [wallet];
  if (change === 'token') params.hubs[0].assets[0].underlyingToken = ethenaHub;
  if (change === 'asset-id') params.hubs[0].lendingAssetIds = ['4'];
  if (change === 'score') params.computeScoreParameters.computeMethod = 'custom';
  if (change === 'blacklist') params.blacklist = [wallet];
  expect(resolveMerklRules(parseMerklOpportunity(raw)!, campaign, wallet).status).toBe('unsupported');
});
