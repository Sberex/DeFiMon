import { formatUnits, type Address } from 'viem';
import type { Asset, InterestRate, NetworkId, Position, ProtocolResult } from '../../src/types.js';
import type { ChainClient } from '../rpc.js';
import { LIDO_LEND as d, LIDO_LEND_COVERAGE } from '../deployments/lido-lend.js';
import { lidoLendControllerAbi, lidoLendGuardianAbi, lidoLendVaultAbi, verifiedLidoLendMarket } from '../lido-lend.js';
import { morphoCoreAbi, morphoOracleAbi } from '../abis/morpho.js';
import { createMorphoRates } from '../morpho-rates.js';
import { counted, morphoHealth, morphoSharesToAssets } from './morpho.js';
import { createCoverTest } from '../covered-part.js';
import { rate, unavailableRate } from '../rates.js';
import { walletPrices } from '../wallet-prices.js';
import { riskLevel } from '../risk.js';
import { morphoPenalty } from '../../src/forced-sale.js';
const units = (raw: bigint) => Number(formatUnits(raw,18));
const unknown = (id: string, label: string, receiptTokens?: string[]): Position => ({id,label,receiptTokens,assets:[],suppliedUsd:null,debtUsd:null,healthFactor:null,risk:'unknown',notes:['This Lido Lend balance could not be checked. Its balance is unknown, not zero.']});
const renameRate = (r: InterestRate): InterestRate => ({...r,note:r.note.replaceAll('Morpho','Lido Lend')});
export async function readLidoLend(client: ChainClient, wallet: Address, block: bigint, network: NetworkId = 'ethereum'): Promise<ProtocolResult> {
  if(network !== 'ethereum') throw Error('Lido Lend is supported on Ethereum only');
  const warnings = new Set<string>();
  let complete = true;
  // One verified accrued state is shared by both independent holdings families.
  const market = verifiedLidoLendMarket(client,block);
  // Attach a rejection handler immediately, including when the wallet has no vault shares.
  void market.catch(() => {});
  const prices = walletPrices(client,network,block,[{address:d.loan,decimals:18},{address:d.collateral,decimals:18}]).catch(() => new Map<string,number>());
  const rates = market.then(async q => {
    const r = await createMorphoRates(client,block,d.core).market(q.params,q.state);
    return {supplyRate:renameRate(r.supplyRate),borrowRate:renameRate(r.borrowRate)};
  });
  void rates.catch(() => {});
  /** One contract holds the collateral of this one market, so what it holds is what stands behind the loans. */
  const cover = createCoverTest(client,network,block,d.core,{loansOf:async()=>null,listed:async()=>true});
  const paidBack = async (claim: bigint, lenderPrice?: bigint | null) => { const [q,p] = await Promise.all([market,prices]), coin = (a: string) => ({decimals:18,priceUsd:p.get(a.toLowerCase())??null}); return claim === 0n ? undefined : cover({id:d.id,claim,params:q.params,state:q.state,...(lenderPrice===undefined?{}:{lenderPrice}),loan:coin(d.loan),collateral:coin(d.collateral)}); };
  const [loan,vault] = await Promise.all([
    (async (): Promise<Position | null> => {
      const [q, corePosition, position, values] = await Promise.all([
        market,
        client.readContract({address:d.core,abi:morphoCoreAbi,functionName:'position',args:[d.id,wallet],blockNumber:block}),
        client.readContract({address:d.controller,abi:lidoLendControllerAbi,functionName:'positionOf',args:[wallet],blockNumber:block}),
        prices,
      ]);
      const collateral = position.active + position.activating + position.dust;
      const supplied = morphoSharesToAssets(corePosition.supplyShares,q.state.totalSupplyAssets,q.state.totalSupplyShares);
      if (supplied === 0n && collateral === 0n && position.debtAssets === 0n && corePosition.borrowShares === 0n) return null;
      // Controller debt is the protocol's public borrower view, including accrued settlement debt.
      const debt = position.debtAssets;
      if(corePosition.supplyShares > q.state.totalSupplyShares || corePosition.borrowShares > q.state.totalBorrowShares) throw Error('Invalid Lido Lend accounting');
      if(corePosition.borrowShares > 0n && debt === 0n) throw Error('Inconsistent Lido Lend debt');
      let active = position.active, activeKnown = true;
      if(position.activating > 0n) {
        try {
          const [head,frozen,config,frontier] = await Promise.all([
            client.getBlock({blockNumber:block}),
            client.readContract({address:d.controller,abi:lidoLendControllerAbi,functionName:'isFrozen',blockNumber:block}),
            client.readContract({address:d.controller,abi:lidoLendControllerAbi,functionName:'collateralActivationConfig',blockNumber:block}),
            client.readContract({address:d.guardian,abi:lidoLendGuardianAbi,functionName:'getQuorumFrontier',blockNumber:block}),
          ]);
          // Same matured-activation rule as Lido's production application.
          if(!frozen && head.timestamp >= position.unlockTime && (position.unlockTime <= BigInt(frontier) || head.timestamp >= position.unlockTime + BigInt(config.maxGuardiansQuorumDelay))) active += position.activating;
        } catch { activeKnown=false; warnings.add('Lido Lend activation eligibility is unavailable. Collateral balances, health and liquidation estimates remain visible; borrow capacity is unknown.'); }
      }
      let oracle: bigint | null = null;
      try { oracle=await client.readContract({address:d.oracle,abi:morphoOracleAbi,functionName:'price',blockNumber:block}); }
      catch { warnings.add('Lido Lend collateral oracle is unavailable. Health and liquidation estimates are unknown.'); }
      if(oracle !== null && oracle <= 0n) warnings.add('Lido Lend collateral oracle returned zero.');
      const loanPrice = values.get(d.loan.toLowerCase()) ?? null, collateralPrice = values.get(d.collateral.toLowerCase()) ?? null;
      const quotes = await rates.catch(() => ({supplyRate:unavailableRate(),borrowRate:unavailableRate()}));
      const {covered,uncovered,...lent}=counted(units(supplied),'WETH',await paidBack(supplied,oracle),quotes.supplyRate);
      const assets: Asset[] = [{address:d.loan,symbol:'WETH',borrowed:units(debt),priceUsd:loanPrice,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,...quotes,...lent,...(uncovered?{uncovered}:{})}];
      if(collateral > 0n) assets.push({address:d.collateral,symbol:'wstETH',supplied:units(collateral),borrowed:0,priceUsd:collateralPrice,collateral:true,collateralSupplied:activeKnown?units(active):undefined,lltv:.98,liquidationThreshold:.98,liquidationPriceUsd:debt>0n&&loanPrice!==null?units(debt)/units(collateral)/.98*loanPrice:null,supplyRate:rate(0,'Lido Lend collateral earns no lending interest. Intrinsic wstETH staking yield is added separately.'),lltvNote:'All deposited collateral, including collateral still activating, protects against liquidation at the 98% LLTV. Only eligible active collateral raises the borrow limit.'});
      // Lido Lend: every deposit protects from liquidation immediately; activation only gates new borrowing.
      const health = oracle !== null && oracle > 0n ? morphoHealth(collateral,debt,oracle,d.lltv) : null;
      const suppliedUsd = covered?.part===null||assets.some(a=>a.supplied>0&&a.priceUsd===null)?null:assets.reduce((s,a)=>s+a.supplied*(a.priceUsd??0),0);
      const debtUsd = debt===0n?0:loanPrice===null?null:units(debt)*loanPrice;
      if(suppliedUsd===null||debtUsd===null) warnings.add('Some Lido Lend USD prices are unavailable. Known token balances remain visible.');
      if((supplied>0n&&quotes.supplyRate.apr===null)||(debt>0n&&quotes.borrowRate.apr===null)) warnings.add('Some Lido Lend current lending rates are unavailable.');
      return {...(covered?{covered}:{}),id:`lido-lend-market-${d.id}`,label:'Lido Lend · wstETH / WETH',marketAddress:d.core,depositOnly:supplied>0n&&collateral===0n&&debt===0n,assets,suppliedUsd,debtUsd,healthFactor:health,risk:debt>0n?riskLevel(debtUsd??1,health):'no-debt',liquidationModel:'oracle-ratio',...(debt>0n?{forcedSale:{penalty:morphoPenalty(units(d.lltv)),closes:'all' as const}}:{}),...(collateral>0n&&debt>0n&&oracle!==null&&oracle>0n?{liquidationQuote:{current:Number(oracle)/1e36,threshold:units(debt)/units(collateral)/.98,unit:'WETH per wstETH'}}:{}),collateralOracleChecks:[{asset:'wstETH',oracle:d.oracle,status:oracle===null?'unavailable':oracle<=0n?'zero':'ok'}],notes:[`Controller collateral: ${units(position.active)} active; ${units(position.activating)} activating; ${units(position.dust)} dust. Total collateral is counted once.`, 'Balances, debt and rates are read at one Ethereum block. Health factor and liquidation use Lido Lend’s own oracle and all deposited collateral (active, activating and dust), as Lido’s app does; only active collateral raises the borrow limit. Reporting USD prices are separate.',...(position.banned?['The controller has flagged this position as banned; settlement restrictions apply.']:[]),...(position.isNextToSettle?['This position is next in the protocol settlement queue.']:[])]};
    })().catch(() => {complete=false;warnings.add('Lido Lend borrowing/direct lending balances could not be checked.');return unknown('lido-lend-market-unavailable','Lido Lend lending market');}),
    (async (): Promise<Position | null> => {
      const shares=await client.readContract({address:d.vault,abi:lidoLendVaultAbi,functionName:'balanceOf',args:[wallet],blockNumber:block});
      if(shares===0n) return null;
      const [asset,id,amount,values] = await Promise.all([
        client.readContract({address:d.vault,abi:lidoLendVaultAbi,functionName:'asset',blockNumber:block}),
        client.readContract({address:d.vault,abi:lidoLendVaultAbi,functionName:'marketId',blockNumber:block}),
        client.readContract({address:d.vault,abi:lidoLendVaultAbi,functionName:'convertToAssets',args:[shares],blockNumber:block}),prices,
      ]);
      if(asset.toLowerCase()!==d.loan.toLowerCase()||id.toLowerCase()!==d.id) throw Error('Lido Lend vault identity mismatch');
      const price=values.get(d.loan.toLowerCase())??null;
      const quote=await rates.then(r=>({...r.supplyRate,estimated:true,note:'Current Lido Lend market lending APR after its protocol fee. Estimated vault yield; excludes reward incentives. Shares are valued using on-chain convertToAssets.'})).catch(()=>unavailableRate('Lido Lend vault current lending rate is unavailable.'));
      const {covered,uncovered,...lent}=counted(units(amount),'WETH',await paidBack(amount),quote);
      if(price===null||quote.apr===null) warnings.add('Lido Lend vault price or current lending rate is unavailable. Known deposits remain visible.');
      return {...(covered?{covered}:{}),id:`lido-lend-vault-${d.vault}`,label:'Lido Lend · WETH lending vault',marketAddress:d.vault,depositOnly:true,receiptTokens:[d.vault],assets:[{address:d.loan,symbol:'WETH',borrowed:0,priceUsd:price,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,...lent,...(uncovered?{uncovered}:{})}],suppliedUsd:price===null||covered?.part===null?null:lent.supplied*price,debtUsd:0,healthFactor:null,risk:'no-debt',notes:['Directly held ERC-4626 vault shares are converted to underlying WETH at the same block. Receipt shares are excluded from wallet totals. No separate Lido staking yield applies to WETH.']};
    })().catch(()=>{complete=false;warnings.add('Lido Lend WETH vault balances could not be checked.');return unknown(`lido-lend-vault-${d.vault}`,'Lido Lend WETH vault',[d.vault]);}),
  ]);
  return {id:'lido-lend',name:'Lido Lend',status:warnings.size?'partial':'ok',coverage:LIDO_LEND_COVERAGE,balanceDiscoveryComplete:complete,message:warnings.size?[...warnings].join(' '):undefined,positions:[loan,vault].filter((p): p is Position => p!==null)};
}
