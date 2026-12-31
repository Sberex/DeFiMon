import { decodeFunctionResult, encodeFunctionData, formatUnits, type Abi, type Address, type ContractFunctionReturnType, type Hex } from 'viem';
import type { Asset, NetworkId, Position, ProtocolResult } from '../../src/types.js';
import { weightedPenalty, type ForcedSaleRule } from '../../src/forced-sale.js';
import { curvanceMarketAbi, curvanceReaderAbi as abi, curvanceTokenAbi } from '../abis/curvance.js';
import { createCoverTest } from '../covered-part.js';
import { CURVANCE_COVERAGE, CURVANCE_NAME, curvanceReaders } from '../deployments/curvance.js';
import { MULTICALL3, decodeAggregate3, encodeAggregate3 } from '../lean-multicall.js';
import { perSecondApr, rate } from '../rates.js';
import { liquidationPrices, riskLevel } from '../risk.js';
import type { ChainClient } from '../rpc.js';
import { counted } from './morpho.js';
/**
 * Curvance (docs/lending/lending-specification.md, "Separate market"): each market has two coins, each wallet one account in it. Its helper
 * contract answers with the interest of the last use of a market, which can be months ago. So the open interest is added first, in
 * the same request, which changes nothing on chain.
 */
const BPS = 10_000, WAD = 1e18, MOST = 2n ** 256n - 1n;
/** The answers about all markets at once need more gas than a node allows by itself, and more than about 150 million is refused. */
const GAS = 60_000_000n;
/** The limits read for each coin are used only when together they give the health factor of the lender. */
const TOLERANCE = 0.001;
const coins = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals)), usd = (raw: bigint) => raw > 0n ? Number(raw) / WAD : null;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
type Cover = ReturnType<typeof createCoverTest>;
export async function readCurvance(client: ChainClient, wallet: Address, blockNumber: bigint, network: NetworkId, coverOf: (pledgedIn: Address) => Cover = core => createCoverTest(client, network, blockNumber, core, { loansOf: async () => null, listed: async () => false })): Promise<ProtocolResult> {
  const address = curvanceReaders[network]; if (!address) throw new Error(`${CURVANCE_NAME} is not deployed on this network`);
  const result = { id: 'curvance', name: CURVANCE_NAME, coverage: CURVANCE_COVERAGE };
  const holds = (t: { userShareBalance: bigint; userDebt: bigint; userCollateral: bigint }) => t.userShareBalance > 0n || t.userDebt > 0n || t.userCollateral > 0n;
  /** One question after the other, so the later ones see what the first ones changed. */
  const ask = async (questions: { to: Address; abi: Abi; functionName: string; args?: readonly unknown[] }[]) => {
    const { data } = await client.call({ to: MULTICALL3, data: encodeAggregate3(questions.map(q => ({ target: q.to, data: encodeFunctionData(q) }))), blockNumber, gas: GAS, batch: false });
    return decodeAggregate3(data!, questions.length).map((row, i) => { const q = questions[i]!; if (!row.success) throw new Error(`Curvance gave no answer to ${q.functionName}`); return decodeFunctionResult({ abi: q.abi, functionName: q.functionName, data: row.data } as never) as unknown; });
  };
  type User = ContractFunctionReturnType<typeof abi, 'view', 'getUserData'>; type Settings = ContractFunctionReturnType<typeof abi, 'view', 'getStaticMarketData'>; type Today = ContractFunctionReturnType<typeof abi, 'view', 'getDynamicMarketData'>;
  const mineNow = { to: address, abi, functionName: 'getUserData', args: [wallet] }, [before] = await ask([mineNow]) as [User], used = before.markets.filter(m => m.tokens.some(holds));
  if (!used.length) return { ...result, status: 'ok', positions: [] };
  const [[settings, ...buffers], answers] = await Promise.all([
    ask([{ to: address, abi, functionName: 'getStaticMarketData' }, ...used.map(m => ({ to: m._address, abi: curvanceMarketAbi, functionName: 'AUCTION_BUFFER' }))]) as Promise<[Settings, ...bigint[]]>,
    ask([...used.flatMap(m => m.tokens.map(t => ({ to: t._address, abi: curvanceTokenAbi, functionName: 'exchangeRateUpdated' }))), { to: address, abi, functionName: 'getDynamicMarketData' }, mineNow]),
  ]);
  const now = answers.at(-2) as Today, account = answers.at(-1) as User, silent = new Set<string>();
  const positions = await Promise.all(used.map(async ({ _address: manager }, n): Promise<Position> => {
    const mine = account.markets.find(m => same(m._address, manager))!, facts = settings.find(m => same(m._address, manager)), today = now.find(m => same(m._address, manager));
    if (!facts || !today) throw new Error('A Curvance market is missing from its own list');
    const tokens = facts.tokens.map(t => ({ set: t, now: today.tokens.find(x => same(x._address, t._address))!, mine: mine.tokens.find(x => same(x._address, t._address))! }));
    const penalties: { usd: number | null; penalty: number | null }[] = [], first: typeof penalties = [], fullAt: typeof penalties = [], closed: typeof penalties = [], sooner = Number(buffers[n]) / BPS, limitOf = (t: typeof tokens[number]) => t.set.collReqSoft > 0n ? sooner * BPS / Number(t.set.collReqSoft) : 0;
    const read = await Promise.all(tokens.filter(t => holds(t.mine)).map(async (t): Promise<Asset & { lent: ReturnType<typeof counted> }> => {
      const { set, now: pool, mine: own } = t, decimals = set.asset.decimals, claim = coins(own.userAssetBalance, decimals), price = usd(pool.assetPrice), pledged = own.userShareBalance > 0n ? Math.min(1, Number(own.userCollateral) / Number(own.userShareBalance)) : 0;
      if (price === null) silent.add(set.asset.symbol);
      if (pledged > 0) {
        const behind = price === null ? null : claim * pledged * price, late = Number(set.liqIncBase + set.liqIncCurve) / BPS - 1;
        penalties.push({ usd: behind, penalty: late }); first.push({ usd: behind, penalty: Number(set.liqIncBase) / BPS - 1 });
        // Weighted like the penalty: how far under its limit a loan is closed as a whole, and how much of it is closed right at the limit.
        fullAt.push({ usd: behind, penalty: 1 - Number(set.collReqHard) / Number(set.collReqSoft) }); closed.push({ usd: behind, penalty: Number(set.closeFactorBase) / BPS });
      }
      const paper = rate(perSecondApr(pool.supplyRate), 'Current Curvance lending APR after its fee, without compounding or rewards.'), other = tokens.find(x => x !== t);
      // A deposit is worth what the borrowers can pay back. Coins behind a loan are lent out too, so the same is true for them.
      const part = own.userAssetBalance > 0n && pool.debt > 0n && other ? await coverOf(other.set._address)({
        id: manager.padEnd(66, '0') as Hex, claim: own.userAssetBalance, params: { loanToken: set.asset._address, collateralToken: other.set.asset._address, oracle: address, lltv: BigInt(Math.round(limitOf(other) * 1e9)) * 10n ** 9n },
        state: { totalSupplyAssets: pool.totalAssets, totalBorrowAssets: pool.debt, totalBorrowShares: pool.debt }, lenderPrice: pool.assetPrice > 0n ? other.now.assetPrice * 10n ** BigInt(36 + decimals - other.set.asset.decimals) / pool.assetPrice : null,
        closed: set.mintPaused && set.borrowPaused, loan: { decimals, priceUsd: price }, collateral: { decimals: other.set.asset.decimals, priceUsd: null },
      }) : undefined;
      const lent = counted(claim, set.asset.symbol, part, paper);
      return {
        symbol: set.asset.symbol, address: set.asset._address, supplied: claim, lent, borrowed: coins(own.userDebt, decimals), priceUsd: price,
        collateral: pledged > 0, ...(pledged > 0 && pledged < 1 ? { collateralSupplied: claim * pledged } : {}), liquidationThreshold: pledged > 0 ? limitOf(t) * pledged : null, liquidationPriceUsd: null,
        ctokens: [{ market: set._address, supplied: claim, borrowed: coins(own.userDebt, decimals) }], supplyRate: paper, borrowRate: rate(perSecondApr(pool.borrowRate), 'Current Curvance borrowing APR, without compounding or rewards.'),
      };
    }));
    // The lender's health factor counts the whole claim, so it is checked before a part that can't be paid back is taken off.
    const covered = read.find(a => a.lent.covered && a.lent.covered.part !== 1)?.lent.covered ?? read.find(a => a.lent.covered)?.lent.covered, paper = read.map(({ lent: _lent, ...a }): Asset => a);
    const total = (assets: Asset[], side: 'supplied' | 'borrowed') => assets.some(a => a[side] > 0 && a.priceUsd === null) ? null : assets.reduce((s, a) => s + a[side] * (a.priceUsd ?? 0), 0);
    const debtUsd = total(paper, 'borrowed'), owes = mine.debt > 0n || paper.some(a => a.borrowed > 0);
    const health = owes && !mine.errorCodeHit && mine.positionHealth > 0n && mine.positionHealth < MOST ? Number(mine.positionHealth) / WAD : null;
    const weighted = paper.reduce((s, a) => s + a.supplied * (a.priceUsd ?? 0) * (a.liquidationThreshold ?? 0), 0), verified = health !== null && !!debtUsd && Math.abs(weighted / debtUsd - health) <= TOLERANCE * health;
    const penalty = weightedPenalty(penalties), from = weightedPenalty(first), gap = weightedPenalty(fullAt), part = weightedPenalty(closed);
    const forcedSale: ForcedSaleRule | undefined = !owes || penalty === undefined || from === undefined || !gap || part === undefined ? undefined : { penalty, closes: 'rising', first: part, grows: { from, fullAt: 1 - gap } };
    const priced = verified && debtUsd ? liquidationPrices(paper, debtUsd, weighted) : paper, assets = priced.map((a, i): Asset => { const { supplied, uncovered, supplyRate } = read[i]!.lent; return { ...a, supplied, supplyRate, ...(uncovered ? { uncovered, ...(a.collateral ? { collateralSupplied: a.collateralSupplied ?? a.supplied } : {}) } : {}) }; });
    const suppliedUsd = covered?.part === null ? null : total(assets, 'supplied'), pair = facts.tokens.map(t => t.asset.symbol).join(' / '), lentOnly = !owes && !assets.some(a => a.collateral), wait = Number(mine.cooldown);
    return {
      id: `curvance-${manager.toLowerCase()}`, label: `${pair} market`, marketAddress: manager, suppliedUsd, debtUsd, healthFactor: health, risk: !owes ? 'no-debt' : riskLevel(1, health), liquidationModel: verified ? 'linear' : 'unavailable', ...(lentOnly ? { depositOnly: true } : {}), ...(covered ? { covered } : {}),
      collateralValueUsd: assets.some(a => a.collateral && a.priceUsd === null) ? null : assets.reduce((s, a) => s + (a.collateral ? (a.collateralSupplied ?? a.supplied) * a.priceUsd! : 0), 0), receiptTokens: facts.tokens.map(t => t._address),
      ...(forcedSale ? { forcedSale } : {}), assets,
      notes: [
        'Interest is added up to the selected block without sending a transaction. Prices come from Curvance’s own price sources. Each liquidation price assumes other prices and balances stay fixed.',
        ...(owes ? [`Curvance’s health factor is ${((1 - sooner) * 100).toFixed(1)}% lower than its limit alone would make it, because its auctions may close a loan that much sooner.`] : []),
        ...(wait * 1000 > Date.now() ? ['You borrowed or pledged coins less than 20 minutes ago. Until this time has passed, Curvance lets you neither pay back nor take coins out.'] : []),
        ...(facts.tokens.some(t => t.mintPaused && t.borrowPaused) ? ['Curvance has closed this market for new deposits and new loans.'] : []),
        ...(verified || !owes ? [] : ['Curvance’s own health factor differs from the limits of its coins, so liquidation prices are left out.']),
      ],
    };
  }));
  return { ...result, status: silent.size ? 'partial' : 'ok', balanceDiscoveryComplete: true, message: silent.size ? `Curvance’s price sources give no price for ${[...silent].join(', ')} now.` : undefined, positions };
}
