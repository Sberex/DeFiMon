/**
 * Whether the alert monitor has a verified on-chain reading of a position's market liquidity and utilization
 * (server/liquidity-alert-reader.ts and server/utilization-alert-reader.ts). Keep the two in step: a rule saved for a
 * position without a reader can never be checked, and makes every monitor run fail.
 * A Midnight market has a fixed rate and pays out on a fixed day, so it has nothing of this kind to watch.
 * Savings and staking positions (Sky, Ethena, Re Protocol, Axis, 3Jane, Spark savings vaults that are not Morpho vaults) have no borrowing market.
 */
const LIDO_LEND_MARKET = '0xe4af8961b4e5a779b85d8c461be1007e4b78a7933976e0a5f23121682020de29', LIDO_LEND_VAULT = '0xd8765fa896be3d30a49b9a7d95453e34e2c7a056';
export function marketAlertsSupported(network: string, protocol: string, positionId: string): boolean {
  const id = positionId.toLowerCase();
  switch (protocol) {
    case 'morpho': return /^morpho-(market-0x[\da-f]{64}|vault-0x[\da-f]{40})$/.test(id);
    case 'lista': return ['ethereum', 'bsc', 'robinhood'].includes(network) && /^lista-(market-0x[\da-f]{64}|vault-0x[\da-f]{40})$/.test(id);
    case 'lido-lend': return network === 'ethereum' && (id === `lido-lend-market-${LIDO_LEND_MARKET}` || id === `lido-lend-vault-${LIDO_LEND_VAULT}`);
    // SparkLend on Ethereum, and Spark savings vaults that are Morpho vaults (their lending markets); not sUSDS-style savings.
    case 'spark': return network === 'ethereum' && id === 'spark-main' || /^morpho-vault-0x[\da-f]{40}$/.test(id);
    case 'aave-v3': return id === 'aave-main' || network === 'ethereum' && id === 'aave-horizon-main';
    case 'hyperlend': return network === 'hyperevm' && /^hyperlend-(main|loop-0x[\da-f]{40})$/.test(id);
    // Lenders with Compound v2's code: one account for all markets (server/deployments/ctoken-lenders.ts).
    case 'venus': case 'benqi': case 'compound-v2': case 'flux': case 'moonwell': return id === `${protocol}-main`;
    case 'aave-v4': return /^aave-v4-0x[\da-f]{40}$/.test(id);
    case 'curve-llamalend': return /^curve-(loan|vault)-0x[\da-f]{40}$/.test(id);
    case 'compound': case 'euler': return true;
    case 'fluid': return /^fluid-(nft-\d+|lending-0x[\da-f]{40})$/.test(id);
    default: return false;
  }
}
