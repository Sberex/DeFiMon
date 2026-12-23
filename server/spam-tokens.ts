import { configuredTokenRegistry, configuredTokenCategory } from './token-registry.js';
import type { NetworkId } from '../src/types.js';


/**
 * Spam filter for wallet transaction history ("priced or known token" rule).
 *
 * A token transfer counts in history only when its contract is known (DeFiMon's token registry, or a receipt/debt/position
 * token a protocol reader recognises) or it has a verified price. Everything else is either:
 * - `spam`: positive evidence of a fake token (look-alike of a known symbol, a web address or emoji in the name, or a
 *   zero-amount transfer that a third party pushed through the wallet), excluded from history and totals; or
 * - `unpriced`: an unknown token without spam signs. It is listed but has no USD value, and totals that touch it are partial
 *   (unknown is never zero).
 */
export type TokenVerdict = 'known' | 'priced' | 'spam' | 'unpriced';
export interface TransferToken { network: NetworkId | string; address: string; symbol?: string | null; name?: string | null }
export interface TokenCheck { verdict: TokenVerdict; reason: string }

/** Letters from other scripts that scam tokens use to imitate Latin tickers (Cyrillic, Greek, Armenian, Cherokee, Lisu, Ethiopic, Coptic, currency signs). */
const confusables: Record<string, string> = {
  'А': 'A', 'В': 'B', 'С': 'C', 'Е': 'E', 'Н': 'H', 'І': 'I', 'Ј': 'J', 'К': 'K', 'М': 'M', 'О': 'O', 'Р': 'P', 'Ѕ': 'S', 'Т': 'T', 'Х': 'X', 'У': 'Y',
  'а': 'A', 'с': 'C', 'е': 'E', 'о': 'O', 'р': 'P', 'ѕ': 'S', 'т': 'T', 'х': 'X', 'у': 'Y', 'і': 'I',
  'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Η': 'H', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P', 'Τ': 'T', 'Χ': 'X', 'Υ': 'Y', 'Ζ': 'Z',
  'Ս': 'U', 'Տ': 'S', 'Օ': 'O', 'Ꭰ': 'D', 'Ꭲ': 'T', 'Ꮪ': 'S', 'Ꮯ': 'C', 'Ꭼ': 'E', 'ꓴ': 'U', 'ꓢ': 'S', 'ꓓ': 'D', 'ꓚ': 'C', 'ꓔ': 'T', 'ꓮ': 'A', 'ꓰ': 'E',
  'ሀ': 'U', '꒤': 'U', 'ᗞ': 'D', 'ᑕ': 'C', 'Ⲧ': 'T', 'Ⲥ': 'C', 'Ⲟ': 'O', '₮': 'T', '$': 'S', '€': 'E', '5': 'S',
};
/** Format characters (zero-width joiners, invisible separators, U+FFF0…) and combining marks are dropped before comparing. */
const invisible = /[\p{Cf}\p{Mn}\p{Me}ᅟᅠ឴឵ㅤﾠ￰-￸]/gu;

/** Reduces a ticker to the Latin letters it imitates: "U⁯S⁯DΤ" → "USDT", "Ս‍Տ‍D‍₮‌0" → "USDT0", "ÚSDT" → "USDT". */
export function tickerSkeleton(text: string): string {
  return [...text.normalize('NFKD').replace(invisible, '')].map(c => confusables[c] ?? c).join('').toUpperCase().replace(/\s+/g, '');
}

const webAddress = /(?:https?:\/\/|www[._]|t\.me\/)/i;
const domain = /\b[a-z0-9-]+[._](?:com|io|org|net|xyz|top|cfd|sbs|site|app|fun|vip|club|info|live|click|link|claims?)\b/i;
const lure = /[\p{Extended_Pictographic}\u2705\u2611]|\b(?:reward|airdrop|claim|visit|bonus|voucher|inside)\b/iu;
/** A web address, or a domain name together with an emoji or a reward/airdrop lure. A plain ".fun" project name alone is not enough. */
const scamLabel = (label: string) => webAddress.test(label) || (domain.test(label) && lure.test(label));
/** Ticker names that real tokens use on chain but are not registry group keys. */
const extraProtected = ['USDT0', 'USD₮0', 'WETH', 'WBTC', 'ETH', 'USDC.E'];
const protectedTickers = new Set([...Object.keys(configuredTokenRegistry).map(group => tickerSkeleton(group.split('#')[0])), ...extraProtected.map(tickerSkeleton)]);

/**
 * Classifies one token contract. `priceUsd` is a verified price at the transfer time (null when none);
 * `knownContracts` holds `network:address` keys of receipt, debt and position tokens recognised by protocol readers.
 */
export function checkTransferToken(token: TransferToken, priceUsd: number | null, knownContracts: ReadonlySet<string> = new Set()): TokenCheck {
  const key = `${token.network}:${token.address.toLowerCase()}`;
  if (configuredTokenCategory(token.network as NetworkId, token.address) || knownContracts.has(key)) return { verdict: 'known', reason: 'Contract is in DeFiMon’s token list or a protocol reader recognises it.' };
  const label = `${token.symbol ?? ''} ${token.name ?? ''}`;
  if (scamLabel(label)) return { verdict: 'spam', reason: 'Token name carries a web address or emoji, a common scam pattern.' };
  const symbol = token.symbol ?? '';
  if (symbol && symbol !== symbol.normalize('NFKD').replace(invisible, '') && protectedTickers.has(tickerSkeleton(symbol))) return { verdict: 'spam', reason: `Look-alike of ${tickerSkeleton(symbol)} written with hidden or accented characters.` };
  if (priceUsd !== null && Number.isFinite(priceUsd) && priceUsd > 0) return { verdict: 'priced', reason: 'Unknown contract with a verified price.' };
  if (symbol && protectedTickers.has(tickerSkeleton(symbol))) return { verdict: 'spam', reason: `Uses the ticker ${tickerSkeleton(symbol)} without a price, and is not that token’s contract on this network.` };
  return { verdict: 'unpriced', reason: 'Unknown contract without a price. Listed without a dollar value.' };
}

export interface HistoryTransfer { token: TransferToken; from: string; to: string; amount: bigint }

/**
 * Unsolicited airdrops: an unpriced unknown token that only ever arrived in transactions other addresses sent, and that
 * the wallet never used, is spam. Used means moved in a transaction the wallet sent, or sent on together with a real
 * token (an order filled by someone else). A lone transfer "from" the wallet in somebody else's transaction is not a
 * use: fake look-alike tokens (UCDC, UTDC) write such events to plant an address in the wallet's history. Scammers push hundreds of such tokens (often Chinese or emoji names, minted
 * straight to the wallet or sent through a multisender) so that people look them up or try to sell them. They have no
 * price, so keeping them only marks totals partial and, since today's check does not hold them, shows them as negative
 * balances when history is rebuilt backward. Changes `verdicts` in place and returns the tokens it re-labelled.
 */
export function markUnsolicitedTokens(wallet: string, txs: { sender: string; transfers: HistoryTransfer[] }[], verdicts: Map<string, TokenVerdict>): string[] {
  const W = wallet.toLowerCase(), used = new Set<string>(), received = new Set<string>();
  for (const t of txs) for (const x of t.transfers) {
    const key = `${x.token.network}:${x.token.address.toLowerCase()}`, from = x.from.toLowerCase(), to = x.to.toLowerCase();
    if (from !== W && to !== W) continue;
    const real = () => t.transfers.some(y => (y.from.toLowerCase() === W || y.to.toLowerCase() === W) && ['known', 'priced'].includes(verdicts.get(`${y.token.network}:${y.token.address.toLowerCase()}`) ?? ''));
    if (t.sender.toLowerCase() === W || (from === W && real())) used.add(key); else received.add(key);
  }
  const marked: string[] = [];
  for (const key of received) if (!used.has(key) && verdicts.get(key) === 'unpriced') { verdicts.set(key, 'spam'); marked.push(key); }
  return marked;
}
/**
 * A token with a well-known ticker at another address is not a copy when the wallet itself exchanged real money for it: an
 * older version of the coin (sFRAX before its upgrade), or a mistake that really cost money. It then counts, as `unpriced`.
 * Changes `verdicts` in place and returns the tokens it re-labelled.
 */
export function keepExchangedTokens(wallet: string, txs: { sender: string; value?: bigint; transfers: HistoryTransfer[] }[], verdicts: Map<string, TokenVerdict>): string[] {
  const W = wallet.toLowerCase(), kept: string[] = [], keyOf = (x: HistoryTransfer) => `${x.token.network}:${x.token.address.toLowerCase()}`;
  for (const t of txs) {
    if (t.sender.toLowerCase() !== W) continue;
    const real = (x: HistoryTransfer) => ['known', 'priced'].includes(verdicts.get(keyOf(x)) ?? '') && x.amount > 0n;
    const paid = (t.value ?? 0n) > 0n || t.transfers.some(x => x.from.toLowerCase() === W && x.to.toLowerCase() !== W && real(x));
    if (paid) for (const x of t.transfers) if (x.to.toLowerCase() === W && x.amount > 0n && verdicts.get(keyOf(x)) === 'spam') { verdicts.set(keyOf(x), 'unpriced'); kept.push(keyOf(x)); }
  }
  return kept;
}
export interface TransactionCheck { spam: boolean; reason?: string }

/**
 * A transaction is spam when the wallet did not send it and either every token it moved is spam, or it only moved
 * zero amounts (address poisoning: a third party calls transferFrom(wallet, lookalike, 0) to plant a look-alike address
 * in the wallet's history). Transactions the wallet sent itself are never spam: their gas is real.
 */
export function checkTransaction(wallet: string, sender: string, transfers: HistoryTransfer[], verdicts: ReadonlyMap<string, TokenVerdict>): TransactionCheck {
  if (sender.toLowerCase() === wallet.toLowerCase()) return { spam: false };
  const own = transfers.filter(t => t.from.toLowerCase() === wallet.toLowerCase() || t.to.toLowerCase() === wallet.toLowerCase());
  if (!own.length) return { spam: false };
  if (own.every(t => t.amount === 0n)) return { spam: true, reason: 'Zero-amount transfers pushed by another address (address poisoning).' };
  if (own.every(t => verdicts.get(`${t.token.network}:${t.token.address.toLowerCase()}`) === 'spam')) return { spam: true, reason: 'Only spam tokens moved, by another address.' };
  return { spam: false };
}
