import type { IntrinsicRate, NetworkId, ProtocolResult, WalletBalances, WalletToken } from '../src/types.js';
import { fromImpliedApy } from '../src/simple-rate.js';
import { intrinsicTokenRate } from './intrinsic-rates.js';
import { lidoStakingApr, LIDO_WSTETH } from './lido-rates.js';
import { networkNames } from '../src/networks.js';
import { configuredSavingsGroup } from './token-registry.js';
export async function applyWalletInterest(wallet: WalletBalances, network: NetworkId, protocols: ProtocolResult[], loadSavings = intrinsicTokenRate, loadLido = lidoStakingApr): Promise<WalletBalances> {
  const eligible = (t: WalletToken) => configuredSavingsGroup(network, t.address) !== undefined || t.address.toLowerCase() === LIDO_WSTETH[network] || t.pendle?.kind === 'PT';
  const tokens = await Promise.all(wallet.tokens.map(async token => {
    if (!eligible(token)) return token;
    const t: WalletToken = { ...token, interestBearing: true };
    // A configured savings receipt may show its own verified rate for reference.
    // Its value and income remain excluded here and counted by its protocol.
    if (t.balance === 0 || (t.excludedReason && configuredSavingsGroup(network, t.address) === undefined)) return t;
    if (t.pendle?.kind === 'PT') {
      const p = t.pendle;
      t.intrinsicSupplyRate = { ...(p.matured === true || p.impliedApy === null ? { apr: p.matured === true ? 0 : null } : fromImpliedApy(p.impliedApy)), estimated: true, note: 'Pendle’s Implied APY as a simple yearly rate, as for PT collateral. Monthly earnings = wallet USD value × this rate ÷ 12. This estimates PT value growth toward expiry; it is not a token interest payment. Expired PT has zero future accretion APR.', source: { chain: networkNames[network], oracle: p.oracleAddress, kind: 'pendle', label: 'Pendle PT Implied APY used as APR', url: `https://app.pendle.finance/trade/markets/${p.marketAddress}/swap?view=pt&chain=${network}`, blockNumber: p.blockNumber } };
      return t;
    }
    const existing = protocols.flatMap(p => p.positions.flatMap(p => p.assets)).find(a => a.address.toLowerCase() === t.address.toLowerCase() && a.intrinsicSupplyRate)?.intrinsicSupplyRate;
    if (existing) { t.intrinsicSupplyRate = existing; return t; }
    try { t.intrinsicSupplyRate = t.address.toLowerCase() === LIDO_WSTETH[network] ? await loadLido() : await loadSavings(network, t.address); }
    catch { /* A failed source must never manufacture zero wallet income. */ }
    if (!t.intrinsicSupplyRate) t.intrinsicSupplyRate = { apr: null, estimated: true, note: 'Wallet intrinsic APR could not be verified. Monthly earnings are unknown, not zero.', source: { chain: networkNames[network], oracle: '', kind: 'unavailable', label: 'Wallet intrinsic APR unavailable' } };
    return t;
  }));
  const missingRates = tokens.some(t => eligible(t) && !t.excludedReason && t.balance !== 0 && !Number.isFinite(t.intrinsicSupplyRate?.apr));
  const missingTableRates = tokens.some(t => !t.pendle && !t.pendleLp && eligible(t) && !t.excludedReason && t.balance !== 0 && !Number.isFinite(t.intrinsicSupplyRate?.apr));
  const table = wallet.tokensStatus === undefined ? {} : { tokensStatus: wallet.tokensStatus === 'ok' && missingTableRates ? 'partial' as const : wallet.tokensStatus, tokensMessage: [wallet.tokensMessage, missingTableRates ? 'Some wallet intrinsic APRs are unavailable; those monthly earnings are unknown.' : undefined].filter(Boolean).join(' ') || undefined };
  return { ...wallet, tokens, ...table, status: wallet.status === 'ok' && missingRates ? 'partial' : wallet.status, message: [wallet.message, missingRates ? 'Some wallet intrinsic APRs are unavailable; those monthly earnings are unknown.' : undefined].filter(Boolean).join(' ') || undefined, interestDiscoveryComplete: wallet.status !== 'error' && wallet.interestDiscoveryComplete !== false };
}
