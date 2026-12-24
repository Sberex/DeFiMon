import { parseAbi } from 'viem';
import { matchesSupply, matchesBorrow, marketPair, option, type Reader } from './market-readers.js';
import { LIDO_LEND as d } from './deployments/lido-lend.js';
import { verifiedLidoLendMarket } from './lido-lend.js';
import { lidoLoanRate } from './loan-rate-models.js';
import { marketTerms } from './deposit-rate.js';
import { asksDeposit, rateFacts } from './rate-facts.js';
import { createMorphoRates } from './morpho-rates.js';
import { liquidityQuote } from './market-liquidity.js';
export const readLidoLendMarkets: Reader = async (client,network,block,targets,warn) => {
  if(network!=='ethereum') return [];
  const {params,state}=await verifiedLidoLendMarket(client,block);
  const rates=await createMorphoRates(client,block,d.core).market(params,state);
  const available=state.totalSupplyAssets>state.totalBorrowAssets?state.totalSupplyAssets-state.totalBorrowAssets:0n;
  const liquidity=liquidityQuote(available,18,'WETH',d.loan,'Accrued Lido Lend WETH supply minus borrowing. Borrow/deposit access also depends on controller permissions and collateral activation.');
  const result=[],loanRate=rates.borrowRate.apr!==null&&(targets.some(t=>t.borrowed&&matchesBorrow(t,d.loan.toLowerCase()))||asksDeposit(targets,t=>matchesSupply(t,d.loan.toLowerCase())))?await lidoLoanRate(client,state,rates.borrowRate.apr,block):null;
  for(const t of targets){
    const borrow=!!t.borrowed;
    if(!matchesSupply(t,(borrow?d.collateral:d.loan).toLowerCase())||borrow&&!matchesBorrow(t,d.loan.toLowerCase())) continue;
    if(borrow){
      const oracle=await client.readContract({address:d.oracle,abi:parseAbi(['function price() view returns(uint256)']),functionName:'price',blockNumber:block});
      if(oracle<=0n){warn('Lido Lend collateral oracle is unavailable.');continue;}
    }
    if(borrow?rates.borrowRate.apr===null:rates.supplyRate.apr===null){warn('Lido Lend current lending rates are unavailable.');continue;}
    result.push({...option(marketPair(t,borrow?d.collateral:d.loan,borrow?d.loan:undefined),'Lido Lend',network,block,d.id,'Lido Lend · wstETH / WETH',borrow?0:rates.supplyRate.apr!,borrow?rates.borrowRate.apr:null,borrow?.98:null,'Ethereum Lido Lend market. Only eligible active wstETH supports borrowing. Current lending rates exclude staking yield and reward incentives.'),url:d.url,liquidity,...(borrow?{loanRate}:{}),...rateFacts(t,{kind:borrow?'morpho':'morpho-lent',core:d.core,id:d.id},marketTerms(loanRate))});
  }
  return result;
};
