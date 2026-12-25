import type { Asset, MerklAprQuote, MerklOpportunity, MerklRewards, Portfolio, Position, ProtocolResult } from './types';
import { chainNumbers as chainIds, chainOfNumber, type MerklMatchResult } from './merkl-wallet';
/**
 * Merkl rewards of wallet checks that were saved before 25 December 2026. Their rules were stored with the rewards, so History
 * still needs this file to read them. New checks use merkl-wallet.ts, and new kinds of programme are never added here.
 */
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
interface MerklMatch { id: string; positions: number }
interface MerklUnapplied { id: string; name: string; reason: string }
function add(asset: Asset, side: 'LEND' | 'BORROW', opportunity: MerklOpportunity, appliedApr: number, note: string) {
  if (!Number.isFinite(appliedApr) || appliedApr < 0) throw new Error('Invalid rebate');
  const key = side === 'LEND' ? 'merklSupplyRate' : 'merklBorrowRate';
  const previous = asset[key];
  const components = [...(previous?.components ?? []), { id: opportunity.id, name: opportunity.name, listedApr: opportunity.apr, appliedApr, note }];
  const apr = components.reduce((sum, c) => sum + c.appliedApr, 0);
  if (!Number.isFinite(apr)) throw new Error('Invalid combined rebate');
  asset[key] = { apr, estimated: true, note: 'Estimated Merkl incentives, paid separately from protocol interest. Headline rates, eligibility, caps and future earnings can change.', components } satisfies MerklAprQuote;
}
const sideAssets = (p: Position, side: 'LEND' | 'BORROW') => p.assets.filter(a => (side === 'LEND' ? a.supplied : a.borrowed) > 0);
function fluid(protocol: ProtocolResult, op: MerklOpportunity): Set<Position> {
  if (op.rules?.kind !== 'fluid-vault' || protocol.id !== 'fluid') return new Set();
  const vault = op.rules.vault;
  const positions = protocol.positions.filter(p => p.marketAddress && same(p.marketAddress, vault) && !p.id.startsWith('fluid-lending-'));
  const candidates = positions.filter(p => {
    const assets = sideAssets(p, op.action === 'LEND' ? 'LEND' : 'BORROW');
    return assets.length > 0 && assets.length === op.tokens.length && assets.every(a => op.tokens.some(t => same(t, a.address)));
  });
  for (const p of candidates) for (const a of sideAssets(p, op.action === 'LEND' ? 'LEND' : 'BORROW')) add(a, op.action === 'LEND' ? 'LEND' : 'BORROW', op, op.apr, 'Applies only to this vault and this lending side. The same APR on each pool leg allocates one side-wide reward budget across its USD value; it does not duplicate the pool reward.');
  return new Set(candidates);
}
function morphoCollateral(protocol:ProtocolResult,op:MerklOpportunity):Set<Position>{
 if(op.rules?.kind!=='morpho-collateral'||protocol.id!=='morpho')return new Set();
 const rules=op.rules;if(!rules.core)throw Error('Native Morpho campaign identity has not been verified.');
 const matched=new Set<Position>();
 for(const p of protocol.positions){
  if(p.id.toLowerCase()!==`morpho-market-${rules.market}`)continue;
  if(!p.morphoMarket||p.morphoMarket.supplyOnly||!p.morphoMarket.collateralAsset||!same(p.morphoMarket.collateralAsset.address,rules.collateral)||!same(p.morphoMarket.loanAsset.address,rules.loan))continue;
  const assets=p.assets.filter(a=>a.collateral&&same(a.address,rules.collateral));
  if(assets.length!==1)continue;
  const asset=assets[0],quantity=asset.collateralSupplied??asset.supplied;
  if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(asset.supplied)||asset.supplied<=0||quantity>asset.supplied||!Number.isFinite(asset.liquidationThreshold)||asset.liquidationThreshold===null||Math.abs(asset.liquidationThreshold-Number(rules.lltv)/1e18)>1e-12)continue;
  // MORPHOCOLLATERAL is labelled BORROW by Merkl, but pays on collateral.
  // Unrelated curator/owner vault discovery does not invalidate this checked market.
  add(asset,'LEND',op,op.apr*quantity/asset.supplied,'Verified collateral incentive for the full Morpho market ID, underlying contracts and native LLTV. Applies only to pledged collateral; loan-token deposits and vault shares are excluded. Rewards are paid separately and current balances approximate the campaign’s time-weighted score.');
  matched.add(p);
 }
 return matched;
}
function aaveV3Rates(protocol:ProtocolResult,op:MerklOpportunity):Set<Position>{
 if(op.rules?.kind!=='aave-v3'||!['aave-v3','aave-horizon'].includes(protocol.id))return new Set();
 const rules=op.rules;
 if(!rules.pool)throw Error('Native Aave receipt identities are unavailable.');
 if(protocol.status!=='ok'||protocol.balanceDiscoveryComplete===false)throw Error('Aave pool coverage is incomplete; reward eligibility cannot be verified.');
 const positions=protocol.positions.filter(p=>p.marketAddress&&same(p.marketAddress,rules.pool!));
 if(!positions.length)return new Set();
 if(positions.length!==1)throw Error('Ambiguous Aave pool positions.');
 const p=positions[0];
 for(const a of p.assets)if(!Number.isFinite(a.supplied)||!Number.isFinite(a.borrowed)||a.supplied<0||a.borrowed<0)throw Error('Aave reward balances are unavailable.');
 if(rules.maximumHealthFactor!==undefined){
  if(p.debtUsd===null||!Number.isFinite(p.debtUsd))throw Error('Aave campaign borrowing balance is unavailable.');
  if(p.debtUsd<=0||!p.assets.some(a=>a.borrowed>0))return new Set();
  if(p.healthFactor===null||!Number.isFinite(p.healthFactor)||p.healthFactor<=0)throw Error('Aave campaign health factor is unavailable.');
  if(p.healthFactor>rules.maximumHealthFactor)return new Set();
 }
 const variableDebt=(a:Asset)=>{
  if(a.borrowed===0)return 0;
  const value=a.aaveVariableBorrowed;
  if(value===undefined||!Number.isFinite(value)||value<0||value>a.borrowed+Math.max(1e-9,a.borrowed*1e-9))throw Error('Native Aave variable debt is unavailable for receipt-based rewards.');
  return Math.min(value,a.borrowed);
 };
 if(p.assets.some(a=>rules.excludedBorrowings.some(t=>same(t.underlying,a.address))&&variableDebt(a)>0))return new Set();
 const asset=p.assets.find(a=>same(a.address,rules.target.underlying));
 if(!asset)return new Set();
 const amount=rules.side==='LEND'?asset.supplied:variableDebt(asset);if(amount<=0)return new Set();
 let factor=1;
 if(rules.net){
  if(asset.priceUsd===null||!Number.isFinite(asset.priceUsd)||asset.priceUsd<=0)throw Error('Aave reward USD valuation is unavailable.');
  const gross=amount*asset.priceUsd;let offset=0;
  for(const a of p.assets)if(rules.offsets.some(t=>same(t.underlying,a.address))){
   const quantity=rules.side==='LEND'?variableDebt(a):a.supplied;
   if(quantity>0){if(a.priceUsd===null||!Number.isFinite(a.priceUsd)||a.priceUsd<=0)throw Error('Aave reward offset valuation is unavailable.');offset+=quantity*a.priceUsd;}
  }
  factor=Math.max(0,gross-offset)/gross;
 }
 if(!Number.isFinite(factor)||factor<0||factor>1)throw Error('Aave net reward valuation is unavailable.');
 add(asset,rules.side,op,op.apr*factor*(rules.side==='BORROW'?amount/asset.borrowed:1),`Verified Aave pool and native receipt contracts. ${rules.net?`Net ${rules.side==='BORROW'?'borrowing':'lending'} eligible share: ${(factor*100).toFixed(2)}%. Offsetting balances in this pool reduce rewards.`:'Supply incentive paid separately from protocol interest.'}${rules.maximumHealthFactor===undefined?'':` Requires borrowing and health factor at or below ${rules.maximumHealthFactor}.`}${rules.excludedBorrowings.length?' Excluded borrowing-token conditions were checked.':''} Current balances approximate time-weighted eligibility.`);
 return new Set([p]);
}
function aaveNetRates(protocol: ProtocolResult, op: MerklOpportunity): Set<Position> {
  if (!op.rules || op.rules.kind === 'fluid-vault' || op.rules.kind === 'aave-v3' || op.rules.kind === 'morpho-collateral' || protocol.id !== 'aave-v4') return new Set();
  if (protocol.status !== 'ok') throw new Error('Aave v4 coverage is incomplete; offsetting balances may be missing.');
  const rules = op.rules;
  const lending = rules.kind === 'aave-v4-net-lend';
  if (lending) for (const hook of rules.healthFactorHooks) {
    const targets = protocol.positions.filter(p => p.marketAddress && same(p.marketAddress, hook.spoke));
    if (targets.length !== 1) throw new Error('The Aave lending campaign’s required Spoke health factor could not be verified.');
    const target = targets[0];
    if (target.healthFactor === null || !Number.isFinite(target.healthFactor) || target.healthFactor <= 0 || target.debtUsd === null || !Number.isFinite(target.debtUsd)) throw new Error('The Aave lending campaign’s required Spoke health factor could not be verified.');
    if (target.debtUsd <= 0 || !target.assets.some(a => a.borrowed > 0) || target.healthFactor > hook.maximum) return new Set();
  }
  const eligible: { position: Position; asset: Asset; quantity: number }[] = [];
  let borrowUsd = 0, suppliedUsd = 0;
  for (const position of protocol.positions) for (const asset of position.assets) {
    const relevantToken = rules.hubs.some(h => [...h.borrowAssets, ...h.supplyAssets].some(t => same(t.token, asset.address)));
    if (!relevantToken) continue;
    if (!asset.v4Reserves?.length) throw new Error('Aave hub/reserve balances needed for net-position eligibility are missing.');
    if (asset.v4Reserves.some(r => !Number.isFinite(r.supplied) || !Number.isFinite(r.borrowed) || r.supplied < 0 || r.borrowed < 0)) throw new Error('Aave reserve balances are invalid.');
    const sumSupply = asset.v4Reserves.reduce((s, r) => s + r.supplied, 0), sumBorrow = asset.v4Reserves.reduce((s, r) => s + r.borrowed, 0);
    if (Math.abs(sumSupply - asset.supplied) > Math.max(1e-9, asset.supplied * 1e-9) || Math.abs(sumBorrow - asset.borrowed) > Math.max(1e-9, asset.borrowed * 1e-9)) throw new Error('Aave reserve exposures do not reconcile with balances.');
    let matchedDebt = 0, matchedSupply = 0;
    for (const reserve of asset.v4Reserves) {
      const hub = rules.hubs.find(h => same(h.address, reserve.hub)); if (!hub) continue;
      const borrowing = hub.borrowAssets.some(a => a.id === reserve.assetId && same(a.token, asset.address));
      const supplying = hub.supplyAssets.some(a => a.id === reserve.assetId && same(a.token, asset.address));
      if ((borrowing && reserve.borrowed > 0) || (supplying && reserve.supplied > 0)) {
        if (asset.priceUsd === null || !Number.isFinite(asset.priceUsd) || asset.priceUsd <= 0) throw new Error('A qualifying Aave supply or borrowing USD price is unavailable.');
        if (borrowing) { borrowUsd += reserve.borrowed * asset.priceUsd; matchedDebt += reserve.borrowed; }
        if (supplying) { suppliedUsd += reserve.supplied * asset.priceUsd; matchedSupply += reserve.supplied; }
      }
    }
    const quantity = lending ? matchedSupply : matchedDebt;
    if (quantity > 0) eligible.push({ position, asset, quantity });
  }
  const grossUsd = lending ? suppliedUsd : borrowUsd, offsetUsd = lending ? borrowUsd : suppliedUsd;
  if (!grossUsd) return new Set();
  const factor = Math.max(0, grossUsd - offsetUsd) / grossUsd;
  if (!Number.isFinite(factor) || factor > 1) throw new Error('Aave net-reward valuation is unavailable.');
  for (const entry of eligible) {
    const note = lending
      ? `Headline ${(op.apr * 100).toFixed(2)}% applies to net supply after borrowing the same configured token across the listed hubs. Estimated eligible share: ${(factor * 100).toFixed(2)}%. ${rules.kind === 'aave-v4-net-lend' && rules.healthFactorHooks.length ? 'Required Spoke borrowing and maximum health-factor conditions were checked. ' : ''}Allocated across matching supplies; current balances approximate the campaign’s time-weighted score.`
      : `Headline ${(op.apr * 100).toFixed(2)}% applies to net borrowing after eligible stablecoin supplies across the listed hubs. Estimated eligible share: ${(factor * 100).toFixed(2)}%. Allocated proportionally across matching debt; current balances approximate the campaign’s time-weighted score.`;
    add(entry.asset, lending ? 'LEND' : 'BORROW', op, op.apr * factor * entry.quantity / (lending ? entry.asset.supplied : entry.asset.borrowed), note);
  }
  return new Set(eligible.map(e => e.position));
}
export function applySavedMerkl(portfolio: Portfolio, rewards: MerklRewards | null): MerklMatchResult {
  if (!rewards || !same(portfolio.address, rewards.address) || !rewards.opportunities?.length) return { portfolio, matches: [], unapplied: [], lines: [] };
  const result = structuredClone(portfolio);
  // Reapplying a response must never compound the same reward APR.
  result.protocols.forEach(p => p.positions.forEach(p => p.assets.forEach(a => { delete a.merklSupplyRate; delete a.merklBorrowRate; })));
  const matches: MerklMatch[] = [], unapplied: MerklUnapplied[] = [], seen = new Set<string>();
  const counts = new Map<string, number>(); rewards.opportunities.forEach(o => counts.set(o.id, (counts.get(o.id) ?? 0) + 1));
  for (const opportunity of rewards.opportunities) {
    if (counts.get(opportunity.id)! > 1) { if (!seen.has(opportunity.id)) unapplied.push({ id: opportunity.id, name: opportunity.name, reason: 'Duplicate opportunity identity could not be verified.' }); seen.add(opportunity.id); continue; }
    if (seen.has(opportunity.id)) { unapplied.push({ id: opportunity.id, name: opportunity.name, reason: 'Duplicate opportunity was not counted twice.' }); continue; }
    seen.add(opportunity.id);
    if (opportunity.status !== 'ready' || !opportunity.rules) { unapplied.push({ id: opportunity.id, name: opportunity.name, reason: opportunity.reason ?? 'Campaign rules could not be verified.' }); continue; }
    const protocols = result.protocols.filter(p => {
      const chain = p.chain ?? (portfolio.chain in chainIds ? portfolio.chain as keyof typeof chainIds : undefined);
      return chain && chainIds[chain] === opportunity.chainId && ['ok', 'partial'].includes(p.status) && ((p.id==='morpho'&&opportunity.protocol==='morpho') || (p.id === 'fluid' && opportunity.protocol === 'fluid') || (['aave-v4','aave-v3','aave-horizon'].includes(p.id) && opportunity.protocol === 'aave'));
    });
    const previous = structuredClone(result.protocols);
    try {
      const matched = new Set<Position>();
      for (const protocol of protocols) {
        const rows = opportunity.rules.kind === 'morpho-collateral' ? morphoCollateral(protocol,opportunity) : opportunity.rules.kind === 'fluid-vault' ? fluid(protocol, opportunity) : opportunity.rules.kind === 'aave-v3' ? aaveV3Rates(protocol,opportunity) : aaveNetRates(protocol, opportunity);
        rows.forEach(p => matched.add(p));
      }
      if (matched.size) matches.push({ id: opportunity.id, positions: matched.size });
      else unapplied.push({ id: opportunity.id, name: opportunity.name, reason: 'No matching checked position, vault, hub, asset and lending side was found on this network.' });
    } catch (error) {
      result.protocols = previous;
      // Matching failures contain only our fixed public explanations, never provider/API errors.
      unapplied.push({ id: opportunity.id, name: opportunity.name, reason: error instanceof Error ? error.message : 'The position could not be verified.' });
    }
  }
  return { portfolio: result, matches, unapplied, lines: rewards.opportunities.filter((o, i, all) => all.findIndex(x => x.id === o.id) === i).map(o => {
    const positions = matches.find(m => m.id === o.id)?.positions ?? 0;
    return { id: o.id, name: o.name, chain: chainOfNumber(o.chainId), side: o.type === 'MORPHOCOLLATERAL' ? 'Collateral' : o.action === 'LEND' ? 'Supply' : o.action === 'BORROW' ? 'Borrow' : 'Other', apr: o.apr, positions, ...(positions ? {} : { reason: unapplied.find(u => u.id === o.id)?.reason ?? 'No matching checked position.' }) };
  }) };
}
