import type { Address } from 'viem';
import config from '../../config/config.json' with { type: 'json' };
import type { Asset, NetworkId, Position, ProtocolResult } from '../../src/types.js';
import { weightedPenalty, type ForcedSaleRule } from '../../src/forced-sale.js';
import { dolomiteAbi, dolomiteCoinAbi } from '../abis/dolomite.js';
import { DOLOMITE_COVERAGE, DOLOMITE_NAME } from '../deployments/dolomite.js';
import { coinsOf, dolomiteBalances, dolomiteMarkets, dolomiteToday, marginOf, partOf, type DolomiteBalance, type ReadDolomiteMarkets } from '../dolomite.js';
import { dolomiteAccounts, type AccountList, type DolomiteAccount, type DolomiteAccounts } from '../dolomite-accounts.js';
import { createDolomiteCover, type DolomiteCover } from '../dolomite-cover.js';
import { rate } from '../rates.js';
import { liquidationPrices, riskLevel } from '../risk.js';
import type { ChainClient } from '../rpc.js';
import { join } from './ctokens.js';
import { counted } from './morpho.js';
/**
 * Dolomite (docs/lending/lending-specification.md, "Margin account"): one contract holds all coins, and a wallet has any number of accounts
 * in it. Each account can hold and owe several coins and has its own health factor, so each one is a position of its own. A coin
 * with a vault, such as GM or staked GMX, lies in a contract that belongs to the wallet, and that contract owns the accounts with it.
 */
/** The limits read for each coin are used only when together they give the sums of the lender. */
const TOLERANCE = 0.001;
/** Until this health factor only half of a loan is closed at a time. Loans against GMX's pool shares are always closed as a whole (https://docs.dolomite.io/risk-management). */
const HALF_UNTIL = 0.95, WHOLE = /^(?:GM|GLV)(?:$| )/;
interface Options { accounts?: DolomiteAccounts; markets?: ReadDolomiteMarkets; cover?: DolomiteCover }
interface Used extends DolomiteAccount { vault: boolean; balances: DolomiteBalance[] }
export async function readDolomite(client: ChainClient, wallet: Address, blockNumber: bigint, network: NetworkId, options: Options = {}): Promise<ProtocolResult> {
  const { accounts = dolomiteAccounts, markets = dolomiteMarkets, cover = createDolomiteCover(client, network, blockNumber, { accounts, markets }) } = options;
  const { margin, ownLimits, shares } = marginOf(network), contract = { address: margin, abi: dolomiteAbi } as const, result = { id: 'dolomite', name: DOLOMITE_NAME, coverage: DOLOMITE_COVERAGE };
  const [all, list] = await Promise.all([markets(client, network, blockNumber), accounts.list(network).catch((): AccountList | null => null)]), own = all.filter(m => m.vault);
  const found = own.length ? await client.multicall({ contracts: own.map(m => ({ address: m.token, abi: dolomiteCoinAbi, functionName: 'getVaultByAccount' as const, args: [wallet] as const })), blockNumber, allowFailure: true, batchSize: 0 }) : [];
  const vaults = found.flatMap(r => r.status === 'success' && BigInt(r.result) > 0n ? [r.result as Address] : []);
  const mine = [wallet, ...vaults].flatMap((owner, i) => [0n, ...list?.of(owner) ?? []].map(number => ({ owner, number, vault: i > 0 }))), balances = await dolomiteBalances(client, network, mine, blockNumber);
  const used = mine.map((account, i): Used => ({ ...account, balances: balances[i]! })).filter(a => a.balances.length), missing = !list ? 'Dolomite’s list of borrow positions can’t be read now, so only the balance and the vaults of this wallet are shown. Its loans can be missing.' : !list.fresh ? 'Dolomite’s list of borrow positions could not be brought up to date for a while, so a new one can be missing.' : undefined;
  if (!used.length) return { ...result, status: missing ? 'partial' : 'ok', balanceDiscoveryComplete: !missing, message: missing, positions: [] };
  const today = await dolomiteToday(client, network, all.filter(m => used.some(a => a.balances.some(b => b.market === m.id))), blockNumber), marketOf = (id: bigint) => today.find(m => m.id === id)!;
  // Old accounts keep a rest too small to matter. One without a price is shown.
  const worth = (b: DolomiteBalance) => { const m = marketOf(b.market); return m.priceUsd === null ? Infinity : coinsOf(b.amount < 0n ? -b.amount : b.amount, m.decimals) * m.priceUsd; };
  const shown = used.filter(a => a.balances.filter(b => b.amount > 0n).reduce((s, b) => s + worth(b), 0) >= config.dolomite.ignoreAccountBelowUsd || a.balances.filter(b => b.amount < 0n).reduce((s, b) => s + worth(b), 0) >= config.dolomite.ignoreAccountBelowUsd);
  const key = (a: Used) => ({ owner: a.owner as Address, number: a.number }), pairs = shown.map(a => { const owed = a.balances.filter(b => b.amount < 0n); return a.balances.filter(b => b.amount > 0n).flatMap(held => owed.map(debt => ({ held: held.market, owed: debt.market }))); });
  const [common, sums, limits, ownRatios, spreads] = await Promise.all([
    client.readContract({ ...contract, functionName: 'getMarginRatio', blockNumber }),
    client.multicall({ contracts: shown.map(a => ({ ...contract, functionName: 'getAdjustedAccountValues' as const, args: [key(a)] as const })), blockNumber, allowFailure: false, batchSize: 0 }),
    ownLimits ? client.multicall({ contracts: shown.map(a => ({ ...contract, functionName: 'getMarginRatioForAccount' as const, args: [key(a)] as const })), blockNumber, allowFailure: false, batchSize: 0 }) : [],
    ownLimits ? client.multicall({ contracts: shown.map(a => ({ ...contract, functionName: 'getMarginRatioOverrideByAccount' as const, args: [key(a)] as const })), blockNumber, allowFailure: false, batchSize: 0 }) : [],
    client.multicall({ contracts: shown.flatMap((a, i) => pairs[i]!.map(p => ownLimits ? { ...contract, functionName: 'getLiquidationSpreadForAccountAndPair' as const, args: [key(a), p.held, p.owed] as const } : { ...contract, functionName: 'getLiquidationSpreadForPair' as const, args: [p.held, p.owed] as const })), blockNumber, allowFailure: false, batchSize: 0 }) as Promise<{ value: bigint }[]>,
  ]);
  const silent = new Set<string>(), tests = new Map<bigint, ReturnType<DolomiteCover>>(), test = (id: bigint) => { let running = tests.get(id); if (!running) tests.set(id, running = cover(marketOf(id))); return running; }; let next = 0;
  const positions = await Promise.all(shown.map((account, i) => ({ account, i, spread: spreads.slice(next, next += pairs[i]!.length) })).map(async ({ account, i, spread }): Promise<Position> => {
    const rows = account.balances.map(b => ({ m: marketOf(b.market), amount: coinsOf(b.amount < 0n ? -b.amount : b.amount, marketOf(b.market).decimals), owed: b.amount < 0n })), debts = rows.filter(r => r.owed), held = rows.filter(r => !r.owed), owes = debts.length > 0;
    for (const { m } of rows) if (m.priceUsd === null) silent.add(m.coin.symbol);
    // With limits of its own, an account's coins all count alike. Otherwise a coin with a premium counts less behind a loan, and more as a loan.
    const special = ownRatios[i] !== undefined && ownRatios[i].value > 0n, ratio = partOf(limits[i] ?? common), premium = (m: { marginPremium: number }) => special ? 1 : 1 + m.marginPremium;
    const value = (list: typeof rows, times: (r: typeof rows[number]) => number = () => 1) => list.some(r => r.m.priceUsd === null) ? null : list.reduce((s, r) => s + r.amount * r.m.priceUsd! * times(r), 0);
    const owedUsd = value(debts), heavier = owedUsd ? value(debts, r => premium(r.m))! / owedUsd : 1, limitOf = (r: typeof rows[number]) => 1 / ((1 + ratio) * premium(r.m) * heavier);
    const [supplied, borrowed] = sums[i]!, sum = (raw: { value: bigint }) => Number(raw.value) / 1e36, health = owes && borrowed.value > 0n ? sum(supplied) / (sum(borrowed) * (1 + ratio)) : null;
    const weighted = value(held, limitOf), verified = health !== null && !!owedUsd && weighted !== null && Math.abs(weighted / owedUsd - health) <= TOLERANCE * Math.max(1, health);
    // A deposit is worth what the borrowers can pay back. Coins behind a loan are lent out too, so the same is true for them.
    const full = await Promise.all(held.map(r => r.m.vault || !r.m.borrowed || r.amount <= r.m.free ? undefined : test(r.m.id)));
    const lent = held.map((r, n) => counted(r.amount, r.m.coin.symbol, full[n]?.part, rate(r.m.supplyApr, r.m.vault ? 'This coin lies in a vault of your own and is not lent out, so Dolomite pays nothing for it.' : 'Current Dolomite lending APR after its share, without compounding or rewards.')));
    const assets = [
      ...held.map((r, n): Asset => ({ symbol: r.m.coin.symbol, address: r.m.coin.address, supplied: lent[n]!.supplied, ...(lent[n]!.uncovered ? { uncovered: lent[n]!.uncovered } : {}), borrowed: 0, priceUsd: r.m.priceUsd, collateral: owes, ...(owes && lent[n]!.uncovered ? { collateralSupplied: r.amount } : {}), liquidationThreshold: owes ? limitOf(r) : null, liquidationPriceUsd: null, ctokens: [{ market: r.m.token, supplied: r.amount, borrowed: 0 }], supplyRate: lent[n]!.supplyRate })),
      ...debts.map((r): Asset => ({ symbol: r.m.coin.symbol, address: r.m.coin.address, supplied: 0, borrowed: r.amount, priceUsd: r.m.priceUsd, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, ctokens: [{ market: r.m.token, supplied: 0, borrowed: r.amount }], borrowRate: rate(r.m.borrowApr, 'Current Dolomite borrowing APR, without compounding or rewards.') })),
    ];
    // Liquidation prices follow from what the lender counts, so they come before a part that can't be paid back is taken off.
    const paper = held.map((r, n) => ({ ...assets[n]!, supplied: r.amount })).concat(assets.slice(held.length)), priced = verified && owedUsd && weighted !== null ? liquidationPrices(paper, owedUsd, weighted) : paper;
    const byCoin = new Map<string, Asset>(); assets.forEach((a, n) => { const row = { ...a, liquidationPriceUsd: priced[n]!.liquidationPriceUsd }, at = a.address.toLowerCase(), other = byCoin.get(at); byCoin.set(at, other ? join(other, row) : row); });
    const covered = lent.find(l => l.covered && l.covered.part !== 1)?.covered ?? lent.find(l => l.covered)?.covered, late = full.find(f => f?.late)?.late;
    const penalty = weightedPenalty(pairs[i]!.map((p, n) => { const h = marketOf(p.held), o = marketOf(p.owed), a = held.find(r => r.m === h)!.amount, b = debts.find(r => r.m === o)!.amount; return { usd: h.priceUsd === null || o.priceUsd === null || !owedUsd ? null : a * h.priceUsd * (b * o.priceUsd / owedUsd), penalty: partOf(spread[n]!) }; }));
    const forcedSale: ForcedSaleRule | undefined = !owes || penalty === undefined ? undefined : held.some(r => WHOLE.test(r.m.coin.symbol)) ? { penalty, closes: 'all' } : { penalty, closes: 'half', allBelow: HALF_UNTIL };
    const names = (list: typeof rows) => list.map(r => r.m.coin.symbol).join(' + '), main = !account.vault && account.number === 0n;
    return {
      id: `dolomite-${account.vault ? `${account.owner.toLowerCase()}-` : ''}${account.number}`, label: main ? 'Dolomite Balance' : owes ? `${names(held) || 'Nothing'} / ${names(debts)}` : `${names(held)} in ${account.vault && account.number === 0n ? 'your vault' : 'a borrow position'}`, marketAddress: margin,
      suppliedUsd: covered?.part === null ? null : value(held, r => lent[held.indexOf(r)]!.supplied / r.amount), debtUsd: owes ? owedUsd : 0, healthFactor: health, risk: !owes ? 'no-debt' : riskLevel(1, health), liquidationModel: verified ? 'linear' : 'unavailable',
      collateralValueUsd: owes ? value(held) : 0, receiptTokens: main ? held.flatMap(r => shares[r.m.token.toLowerCase()] ?? []) : [], ...(covered ? { covered } : {}), ...(forcedSale ? { forcedSale } : {}), assets: [...byCoin.values()],
      notes: [
        'Interest is added up to the selected block. Prices come from Dolomite’s own price sources. Each liquidation price assumes other prices and balances stay fixed.',
        ...(account.vault ? [`This position lies in your own Dolomite vault: ${account.owner}`] : []),
        ...(special ? [`Dolomite gives this account limits of its own: its coins must be worth at least ${((1 + ratio) * 100).toFixed(1)}% of the loan. Another coin in the account can end that.`] : []),
        ...(late ? [`${(late.part * 100).toFixed(0)}% of all ${covered?.symbol ?? names(held)} loans at Dolomite are past their limit and still open. Behind them: ${late.behind.join(', ')}.`] : []),
        ...(verified || !owes ? [] : ['Dolomite’s own sums for this account differ from the limits of its coins, so liquidation prices are left out.']),
      ],
    };
  }));
  const message = [missing, silent.size ? `Dolomite’s price sources give no price for ${[...silent].join(', ')} now.` : undefined].filter(Boolean).join(' ') || undefined;
  return { ...result, status: message ? 'partial' : 'ok', balanceDiscoveryComplete: !missing, message, positions };
}
