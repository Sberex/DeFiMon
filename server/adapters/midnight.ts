import { formatUnits, parseAbi, type Address, type Hex } from 'viem';
import { hasEnded, termNote, valueToday, type FixedTerm } from '../../src/fixed-term.js';
import { weightedPenalty } from '../../src/forced-sale.js';
import type { Asset, NetworkId, Position, ProtocolResult } from '../../src/types.js';
import { EXITS } from '../../src/exits.js';
import { sellOnExchanges, type Sell } from '../collateral-sale.js';
import { MIDNIGHT_COVERAGE, MIDNIGHT_NAME, midnightContracts } from '../deployments/midnight.js';
import { termCover } from '../midnight-cover.js';
import { morphoApi, type MidnightBid, type MidnightHolding, type MorphoApi } from '../morpho-api.js';
import { networks } from '../networks.js';
import { rate } from '../rates.js';
import { liquidationPrices, riskLevel } from '../risk.js';
import type { ChainClient } from '../rpc.js';
import { counted } from './morpho.js';
/**
 * Morpho Midnight: money lent or borrowed at a fixed rate until a fixed day (DeFiMon Manifest rules 97 and 98). Morpho's
 * lookup service names the wallet's markets, the rate it locked in and the offers of others. All balances, prices and
 * limits are read from the contract at one block.
 */
const abi = parseAbi([
  'struct Collateral { address token; uint256 lltv; uint256 liquidationCursor; address oracle; }',
  'struct Market { uint256 chainId; address midnight; address loanToken; Collateral[] collateralParams; uint256 maturity; uint256 rcfThreshold; address enterGate; address liquidatorGate; }',
  'function toMarket(bytes32 id) view returns (Market)', 'function updatePositionView(Market market, bytes32 id, address user) view returns (uint128 credit, uint128 pendingFee, uint128 accruedFee)',
  'function debt(bytes32 id, address user) view returns (uint128)', 'function collateral(bytes32 id, address user, uint256 index) view returns (uint128)', 'function withdrawable(bytes32 id) view returns (uint128)', 'function totalUnits(bytes32 id) view returns (uint128)', 'function settlementFee(bytes32 id, uint256 timeToMaturity) view returns (uint256)',
  'function price() view returns (uint256)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
]);
interface Coin { symbol: string; decimals: number; priceUsd: number | null }
interface Market { loanToken: Address; collateralParams: readonly { token: Address; lltv: bigint; liquidationCursor: bigint; oracle: Address }[] }
const whole = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals));
const WAD = 10n ** 18n, YEAR = 365 * 86_400, same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** `1 ÷ (1 − cursor × (1 − limit)) − 1`: what a forced sale takes on top of the part that it closes. */
export const midnightPenalty = (limit: number, cursor: number) => 1 / (1 - cursor * (1 - limit)) - 1;
/**
 * What others pay for this many units, best offers first, without the wallet's own offers: the average price of one unit
 * and the part that finds a buyer. `fee` is what the contract takes from the seller for each unit.
 */
export function saleOf(units: number, bids: readonly MidnightBid[], wallet: string, fee: number): { price: number; part: number } {
  let left = units, paid = 0;
  for (const b of bids.filter(b => !same(b.maker, wallet) && b.price > fee).sort((a, b) => b.price - a.price)) { const taken = Math.min(b.units, left); paid += taken * (b.price - fee); left -= taken; }
  return { price: left < units ? paid / (units - left) : 0, part: (units - left) / units };
}
/** The simple yearly rate of a unit that costs this much now and pays one coin after so many seconds. */
export const rateOf = (price: number, seconds: number) => price > 0 && seconds > 0 ? (1 / price - 1) * YEAR / seconds : null;

export async function readMidnight(client: ChainClient, wallet: Address, blockNumber: bigint, network: NetworkId, api: Pick<MorphoApi, 'midnightPositions' | 'midnightBids' | 'midnightLoans' | 'price'> = morphoApi(), sell: Sell = sellOnExchanges): Promise<ProtocolResult> {
  const midnight = midnightContracts[network]; if (!midnight) throw new Error(`${MIDNIGHT_NAME} is not deployed on this network`);
  const chainId = networks[network].id, [{ rows, complete }, block] = await Promise.all([api.midnightPositions(wallet, chainId), client.getBlock({ blockNumber })]);
  const now = Number(block.timestamp), core = { address: midnight, abi } as const, warnings = new Set<string>();
  if (!complete) warnings.add('Morpho’s list of this wallet’s positions was cut off, so some may be missing.');
  const names = new Map<string, Promise<Coin>>();
  const coin = (token: Address) => {
    const key = token.toLowerCase(), known = names.get(key); if (known) return known;
    const read = Promise.all([client.readContract({ address: token, abi, functionName: 'symbol', blockNumber }), client.readContract({ address: token, abi, functionName: 'decimals', blockNumber }), api.price(chainId, token)]).then(([symbol, decimals, priceUsd]) => ({ symbol, decimals, priceUsd }));
    names.set(key, read); return read;
  };
  /**
   * The part of all claims on this market that its borrowers can pay back (Manifest rule 88). Tested only where something points to
   * a loss: a price source is silent or far above the market, or loans are still open after the last day.
   */
  async function cover(id: Hex, market: Market, loan: Coin, paper: number, free: number, ended: boolean): Promise<number | null | undefined> {
    if (loan.priceUsd !== null && paper * loan.priceUsd < EXITS.minimumUsd) return undefined;
    const coins = await Promise.all(market.collateralParams.map(async c => ({ ...c, coin: await coin(c.token), lender: await client.readContract({ address: c.oracle, abi, functionName: 'price', blockNumber }).catch(() => 0n) })));
    const apart = (c: typeof coins[number]) => c.coin.priceUsd !== null && loan.priceUsd !== null && Number(formatUnits(c.lender, 36 + loan.decimals - c.coin.decimals)) * Number(c.lltv) / 1e18 > c.coin.priceUsd / loan.priceUsd;
    if (!ended && !coins.some(c => !c.lender || apart(c))) return undefined;
    if (loan.priceUsd === null) return null;
    const known = new Map(coins.map(c => [c.token.toLowerCase(), c])), debtor = { token: market.loanToken, usd: loan.priceUsd };
    try {
      const [loans, total] = await Promise.all([api.midnightLoans(id), client.readContract({ ...core, functionName: 'totalUnits', args: [id], blockNumber })]);
      return await termCover({
        claims: whole(total, loan.decimals), free, loans: loans.map(l => ({ debt: whole(l.debt, loan.decimals), coins: l.coins.flatMap(c => { const k = known.get(c.token.toLowerCase()); return k ? [{ token: c.token, amount: whole(c.amount, k.coin.decimals) }] : []; }) })), loanUsd: loan.priceUsd,
        penalty: token => { const c = known.get(token.toLowerCase())!; return midnightPenalty(Number(c.lltv) / 1e18, Number(c.liquidationCursor) / 1e18); }, guess: token => known.get(token.toLowerCase())?.coin.priceUsd ?? null,
      }, (token, amount) => sell(client, network, midnight!, token, amount, debtor));
    } catch { return null; }
  }
  async function readOne({ id, lockedApr }: MidnightHolding): Promise<Position | null> {
    const market = await client.readContract({ ...core, functionName: 'toMarket', args: [id], blockNumber });
    if (!same(market.midnight, midnight!) || market.chainId !== BigInt(chainId)) throw new Error('Wrong Midnight market');
    const params = market.collateralParams, endsAt = Number(market.maturity), secondsLeft = Math.max(0, endsAt - now);
    const [[credit, pendingFee], debt, withdrawable, fee, ...pledged] = await Promise.all([
      client.readContract({ ...core, functionName: 'updatePositionView', args: [market, id, wallet], blockNumber }), client.readContract({ ...core, functionName: 'debt', args: [id, wallet], blockNumber }),
      client.readContract({ ...core, functionName: 'withdrawable', args: [id], blockNumber }), client.readContract({ ...core, functionName: 'settlementFee', args: [id, BigInt(secondsLeft)], blockNumber }),
      ...params.map((_, i) => client.readContract({ ...core, functionName: 'collateral', args: [id, wallet, BigInt(i)], blockNumber })),
    ]);
    const held = params.flatMap((c, i) => pledged[i]! > 0n ? [{ ...c, amount: pledged[i]! }] : []), claim = credit - pendingFee, due = debt || claim;
    if (!due && !held.length) return null;
    const loan = await coin(market.loanToken), ended = now > endsAt;
    // The same offers tell what a claim sells for and what a new loan until that day would cost.
    const bids = due && !ended ? await api.midnightBids(id).catch(() => null) : null, sale = bids && saleOf(Number(debt || credit), bids, wallet, Number(fee) / 1e18);
    const term: FixedTerm | null = due ? {
      kind: debt ? 'loan' : 'claim', symbol: loan.symbol, due: whole(due, loan.decimals), endsAt, readAt: now, lockedApr, marketApr: sale && sale.part === 1 ? rateOf(sale.price, secondsLeft) : null,
      ...(debt ? {} : ended ? { ready: whole(withdrawable < claim ? withdrawable : claim, loan.decimals) } : { sellable: sale ? sale.part : null }),
    } : null;
    const paper = term ? valueToday(term) : 0, earned = ended ? 0 : lockedApr, part = debt || !claim || claim <= withdrawable ? undefined : await cover(id, market, loan, paper, whole(withdrawable, loan.decimals), ended);
    const { supplied: lent, covered, uncovered, supplyRate } = counted(paper, loan.symbol, part, rate(earned, ended ? 'The last day has passed, so this money earns nothing until you take it out.' : 'The rate you locked in, as a simple yearly rate. It stays the same until the last day.')), today = debt ? paper : lent;
    // What can leave today: coins that borrowers have paid back already, and what others pay for the rest of the claim.
    const free = !term || debt ? undefined : ended ? Math.min(today, term.ready!) : sale ? Math.min(today, whole(withdrawable < claim ? withdrawable : claim, loan.decimals) + sale.part * today) : null;
    const loanAsset: Asset = {
      symbol: loan.symbol, address: market.loanToken, supplied: debt ? 0 : today, borrowed: debt ? today : 0, ...(uncovered ? { uncovered } : {}), priceUsd: loan.priceUsd, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null,
      ...(term && !debt ? { supplyRate, supplyRate30d: supplyRate.apr, poolFree: free } : {}),
      ...(debt ? { borrowRate: rate(earned, ended ? 'The last day has passed. No more interest is added, but anybody may close this loan.' : 'The rate you locked in, as a simple yearly rate. It stays the same until the last day.'), borrowRate30d: earned, ...(earned === null ? { loanRate: null } : { loanRate: { model: 'locked', pool: `midnight:${network}:${id}`.toLowerCase(), borrowed: 0, supplied: 0, today: earned, curve: [{ a: earned }] } }) } : {}),
    };
    const assets: Asset[] = due ? [loanAsset] : [], checks: NonNullable<Position['collateralOracleChecks']> = [], penalties: { usd: number | null; penalty: number | null }[] = [];
    let most: bigint | null = 0n;
    for (const c of held) {
      const { symbol, decimals, priceUsd } = await coin(c.token), amount = whole(c.amount, decimals), limit = Number(c.lltv) / 1e18;
      const price = await client.readContract({ address: c.oracle, abi, functionName: 'price', blockNumber }).catch(() => null);
      checks.push({ asset: symbol, oracle: c.oracle, status: price === null ? 'unavailable' : price ? 'ok' : 'zero' });
      if (price === null) most = null; else if (most !== null) most += c.amount * price / 10n ** 36n * c.lltv / WAD;
      // One coin at the lender's own price, in dollars. The price itself is in the smallest units of both coins.
      const own = price === null || loan.priceUsd === null ? null : Number(formatUnits(price, 36 + loan.decimals - decimals)) * loan.priceUsd;
      if (debt) penalties.push({ usd: own === null ? null : amount * own, penalty: midnightPenalty(limit, Number(c.liquidationCursor) / 1e18) });
      const still = rate(0, 'Collateral stays in the contract. Midnight does not lend it out, so it earns no lending interest. The coin’s own growth is separate.');
      // The loan's own coin can back the loan too. Both sides are one row then.
      if (same(c.token, market.loanToken) && due) Object.assign(loanAsset, debt ? { supplied: amount, collateral: true, liquidationThreshold: limit, supplyRate: still }
        : { supplied: today + amount, collateral: true, collateralSupplied: amount, lltv: limit, liquidationThreshold: limit * amount / (today + amount), supplyRate: rate(supplyRate.apr === null ? null : supplyRate.apr * today / (today + amount), 'The rate you locked in on the claim. The same coin as collateral earns nothing.') });
      else assets.push({ symbol, address: c.token, supplied: amount, borrowed: 0, priceUsd: own ?? priceUsd, collateral: true, liquidationThreshold: limit, liquidationPriceUsd: null, supplyRate: still });
    }
    const total = (side: 'supplied' | 'borrowed') => assets.some(a => a[side] > 0 && a.priceUsd === null) ? null : assets.reduce((s, a) => s + a[side] * (a.priceUsd ?? 0), 0);
    const suppliedUsd = covered?.part === null ? null : total('supplied'), debtUsd = total('borrowed'), owedUsd = debt && loan.priceUsd !== null ? whole(debt, loan.decimals) * loan.priceUsd : debt ? null : 0;
    if (assets.some(a => (a.supplied > 0 || a.borrowed > 0) && a.priceUsd === null)) warnings.add('Some prices are missing, so these positions have no dollar value now.');
    if (checks.some(c => c.status !== 'ok')) warnings.add('A price source of the lender does not answer. Nobody can close or change such a loan until it does.');
    // The whole amount due counts against the collateral from the first day on.
    const health = debt && most !== null ? Number(most) / Number(debt) : null, closable = debt > 0n && ended, penalty = debt ? weightedPenalty(penalties) : undefined, threshold = loan.priceUsd === null ? undefined : whole(market.rcfThreshold, loan.decimals) * loan.priceUsd;
    const weighted = assets.reduce((s, a) => s + (a.collateral ? (a.collateralSupplied ?? a.supplied) * (a.priceUsd ?? 0) * (a.lltv ?? a.liquidationThreshold ?? 0) : 0), 0), behind = await Promise.all((held.length ? held : params).filter(c => !same(c.token, market.loanToken) || params.length === 1).slice(0, 3).map(c => coin(c.token).then(x => x.symbol, () => 'a coin')));
    const day = new Date(endsAt * 1000).toISOString().slice(0, 10), pair = `${behind.join(', ') || loan.symbol}${params.length > behind.length + 1 && !held.length ? ' and others' : ''} / ${loan.symbol}`;
    return {
      id: `midnight-${id}`, label: `${debt ? 'Fixed-rate loan' : claim ? 'Fixed-rate deposit' : 'Collateral'} · ${pair} · until ${day}`, marketAddress: midnight, suppliedUsd, debtUsd, protocolDebtUsd: owedUsd, healthFactor: health,
      risk: closable ? 'liquidatable' : debt ? riskLevel(1, health) : 'no-debt', ...(closable ? { closableAnyTime: true } : {}), ...(debt || held.length ? {} : { depositOnly: true }), ...(covered ? { covered } : {}), ...(term ? { term } : {}),
      liquidationModel: 'linear', collateralOracleChecks: checks, collateralValueUsd: assets.some(a => a.collateral && a.priceUsd === null) ? null : assets.reduce((s, a) => s + (a.collateral ? (a.collateralSupplied ?? a.supplied) * a.priceUsd! : 0), 0),
      ...(penalty === undefined ? {} : { forcedSale: closable ? { penalty, closes: 'all' as const } : { penalty, closes: 'needed' as const, target: 1, ...(threshold ? { allUnderUsd: threshold } : {}) } }),
      // Each price is the one at which the whole amount due is no longer covered.
      assets: owedUsd ? liquidationPrices(assets.map(a => a === loanAsset && debt ? { ...a, borrowed: term!.due } : a), owedUsd, weighted).map(a => a.borrowed > 0 ? { ...a, borrowed: today } : a) : assets,
      notes: [
        ...(term ? [termNote(term)] : ['This collateral backs no loan now. It can be taken out.']),
        ...(debt ? [`The whole amount due counts against the collateral from the first day on. Before the last day only as much is closed as brings the loan back to its limit, or all of it when little would be left. After the last day anybody may close all of it, whatever the health factor is.`, 'Morpho lets you arrange in advance that the loan moves to one of its markets with a changing rate. Whether you did is not shown here, and somebody still has to start that move before the last day.'] : []),
        ...(claim ? ['When a forced sale leaves a debt, it is taken off all lenders of this market at once. The amount due here is after that.'] : []),
        'Each market stands alone: its loans, collateral and last day have nothing to do with your other markets.',
        'Balances, prices and limits are read from the contract at one block. The rate you locked in and the offers of others come from Morpho’s lookup service.',
        `Midnight market: ${id}`,
      ],
    };
  }
  const positions = (await Promise.all(rows.map(async row => {
    try { return await readOne(row); } catch {
      warnings.add('Some Midnight markets could not be read. Their balances are unknown.');
      return { id: `midnight-${row.id}`, label: `Midnight market · ${row.id.slice(0, 10)}…`, suppliedUsd: null, debtUsd: null, healthFactor: null, risk: 'unknown', assets: [], notes: ['This position could not be read. Its balance and risk are unknown, not zero.'] } satisfies Position;
    }
  }))).filter((p): p is Position => p !== null);
  return { id: 'midnight', name: MIDNIGHT_NAME, coverage: MIDNIGHT_COVERAGE, status: warnings.size ? 'partial' : 'ok', ...(warnings.size ? { message: [...warnings].join(' ') } : {}), balanceDiscoveryComplete: complete, positions };
}
