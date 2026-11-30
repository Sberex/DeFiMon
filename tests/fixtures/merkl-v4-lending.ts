import { detail, portfolio, rawOpportunity } from './merkl-apr';
// Public identities from the live USDe Ethena Liquid Leverage campaign.
export const usde = '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3';
export const ethenaSpoke = '0xba1B3D55D249692b669A164024A838309B7508AF';
export const ethenaHub = '0x06002e9c4412CB7814a791eA3666D905871E536A';
export function v4LendingFixture() {
  const raw = rawOpportunity(0);
  Object.assign(raw.opportunity, { id: '5823100896258797331', type: 'AAVE_V4_HUB_NET_LENDING', action: 'LEND', name: 'Lend USDe on Aave V4 (looping required)', apr: 5.25, tokens: [{ address: usde, chainId: 1, type: 'TOKEN', isTest: false }] });
  const campaign: any = detail(0);
  Object.assign(campaign, { id: raw.opportunity.id, type: raw.opportunity.type });
  Object.assign(campaign.campaigns[0], { opportunityId: raw.opportunity.id, type: raw.opportunity.type, subType: 0 });
  campaign.campaigns[0].params.hubs = [{ hubAddress: ethenaHub, assets: [{ assetId: '3', underlyingToken: usde }], borrowAssetIds: ['3'], lendingAssetIds: ['3'] }];
  campaign.campaigns[0].params.hooks = [{ chainId: 1, protocol: 1, hookType: 17, targetBytesLike: ethenaSpoke, healthFactorThreshold: '2' }];
  campaign.campaigns[0].params.forwardingEnabled = true;
  const p = portfolio(); p.chain = 'Ethereum'; p.protocols = [p.protocols[0]];
  const position = p.protocols[0].positions[0];
  Object.assign(position, { marketAddress: ethenaSpoke, suppliedUsd: 10000, debtUsd: 9000, healthFactor: 1.03 });
  Object.assign(position.assets[0], { address: usde, symbol: 'USDe', collateral: true, supplied: 10000, borrowed: 0, supplyRate: { apr: .0000153, note: 'Hub supply interest' }, v4Reserves: [{ hub: ethenaHub, assetId: '3', supplied: 10000, borrowed: 0 }] });
  Object.assign(position.assets[1], { collateral: false, supplied: 0, borrowed: 9000, v4Reserves: [{ hub: ethenaHub, assetId: '6', supplied: 0, borrowed: 9000 }] });
  return { raw, campaign, p };
}
