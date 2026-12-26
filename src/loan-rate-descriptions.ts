import type { LoanRateDescription, ProtocolRisk } from '../server/protocol-descriptions.js';
/**
 * How the lenders that DeFiMon suggests set their loan rates, from their descriptions (config/protocols/*.json). The files
 * are named here because the others hold no loan rates; a test checks that none is missing.
 */
const names = import.meta.glob<string>('../config/protocols/{aave-v3,aave-v4,benqi,compound-v2,compound-v3,curve-lending,euler,fluid,flux,hyperlend,lido-lend,lista,moonwell,morpho,spark,venus}.json', { eager: true, import: 'name' });
const risks = import.meta.glob<ProtocolRisk>('../config/protocols/{aave-v3,aave-v4,benqi,compound-v2,compound-v3,curve-lending,euler,fluid,flux,hyperlend,lido-lend,lista,moonwell,morpho,spark,venus}.json', { eager: true, import: 'risk' });
const rates = import.meta.glob<LoanRateDescription[]>('../config/protocols/{aave-v3,aave-v4,benqi,compound-v2,compound-v3,curve-lending,euler,fluid,flux,hyperlend,lido-lend,lista,moonwell,morpho,spark,venus}.json', { eager: true, import: 'loanRates' });
export const describedLenders = Object.values(names);
const byName = new Map(Object.entries(rates).flatMap(([file, list]) => [names[file]!, ...(risks[file]?.alsoNamed ?? [])].map(name => [name.toLowerCase(), list] as const)));
/** `model` is the id in the market's rate model. Aave Horizon works as Aave v3 does, and Spark's isolated markets are Morpho markets. */
export function describedLoanRate(protocol: string, model: string): Pick<LoanRateDescription, 'name' | 'how'> | null {
  for (const name of [protocol, ...(/^aave/i.test(protocol) ? ['Aave v3'] : []), ...(/^spark/i.test(protocol) ? ['Morpho'] : [])]) {
    const found = byName.get(name.toLowerCase())?.find(r => r.id === model);
    if (found) return found;
  }
  return null;
}
