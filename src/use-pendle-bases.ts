import { useEffect } from 'react';
import { useSafetyScores } from './SafetyScore';
import type { ChainName, Portfolio } from './types';
/** The coins inside the wallet's Pendle parts. They are asked for once per network and shared by every section. */
export function usePendleBases(portfolio: Portfolio) {
  const { pendleBases, ensurePendle } = useSafetyScores(false);
  const chains = [...new Set((portfolio.wallets ?? []).filter(w => w.tokens.some(t => t.pendle || t.pendleLp)).map(w => w.chain).concat(portfolio.protocols.filter(p => p.chain && p.positions.some(x => x.assets.some(a => a.pendleReference))).map(p => p.chain!)))].join('|');
  useEffect(() => { for (const c of chains.split('|').filter(Boolean)) void ensurePendle(c as ChainName); }, [chains, ensurePendle]);
  return pendleBases;
}
