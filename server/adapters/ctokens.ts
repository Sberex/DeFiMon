import type { Address } from 'viem';
import type { Asset, NetworkId, Position, ProtocolResult } from '../../src/types.js';
import { weightedPenalty } from '../../src/forced-sale.js';
import { ctokenAbi, ctokenMarkets, inCoins, readCTokens, sameAddress, type CTokenMarket } from '../ctokens.js';
import { ctokenCoverage, ctokenLender } from '../deployments/ctoken-lenders.js';
import { readCTokenRewards } from '../ctoken-rewards.js';
import { blocksPerYear } from '../block-time.js';
import { rate, weightedRate } from '../rates.js';
import { liquidationPrices, riskLevel } from '../risk.js';
import type { ChainClient } from '../rpc.js';

/** The limits read for each coin are used only when together they give the limit that the lender uses for the account. */
const TOLERANCE = 0.001;
/** A coin that the wallet has in two markets of the lender, as at Compound v2 with its two WBTC markets. */
export function join(a: Asset, b: Asset): Asset {
  const supplied = a.supplied + b.supplied, pledged = (x: Asset) => x.collateral ? x.collateralSupplied ?? x.supplied : 0, behind = pledged(a) + pledged(b);
  return {
    ...a, symbol: a.symbol, supplied, borrowed: a.borrowed + b.borrowed, collateral: a.collateral || b.collateral, ...(behind > 0 && behind < supplied ? { collateralSupplied: behind } : {}),
    // The limit counts for all coins of the row, so coins that back nothing lower it.
    liquidationThreshold: behind > 0 ? ((a.liquidationThreshold ?? 0) * a.supplied + (b.liquidationThreshold ?? 0) * b.supplied) / supplied : null,
    supplyRate: weightedRate(a.supplyRate, a.supplied, b.supplyRate, b.supplied), borrowRate: weightedRate(a.borrowRate, a.borrowed, b.borrowRate, b.borrowed), ctokens: [...a.ctokens ?? [], ...b.ctokens ?? []],
    lltvNote: 'This coin is in two markets of the lender. The limit is the average of both, by size.',
  };
}
/** The account of a wallet at a lender with Compound v2's code: one for all markets of the lender, so one health factor. */
export async function readCTokenLender(client: ChainClient, wallet: Address, blockNumber: bigint, network: NetworkId, protocol: string): Promise<ProtocolResult> {
  const lender = ctokenLender(protocol, network); if (!lender) throw new Error(`${protocol} is not deployed on this network`);
  const { comptroller, name, ownCoin } = lender, controller = { address: comptroller, abi: ctokenAbi } as const;
  const [all, entered, vai] = await Promise.all([
    ctokenMarkets(client, lender, blockNumber), client.readContract({ ...controller, functionName: 'getAssetsIn', args: [wallet], blockNumber }),
    ownCoin ? client.readContract({ ...controller, functionName: 'vaiController', blockNumber }) : null,
  ]);
  const [snapshots, vaiRows, perYear] = await Promise.all([
    client.multicall({ contracts: all.map(address => ({ address, abi: ctokenAbi, functionName: 'getAccountSnapshot' as const, args: [wallet] as const })), blockNumber, allowFailure: false, batchSize: 0 }),
    vai ? client.multicall({ contracts: [{ address: vai, abi: ctokenAbi, functionName: 'accrueVAIInterest' as const }, { address: vai, abi: ctokenAbi, functionName: 'getVAIRepayAmount' as const, args: [wallet] as const }, { address: vai, abi: ctokenAbi, functionName: 'getVAIRepayRatePerBlock' as const }] as never[], blockNumber, allowFailure: true, batchSize: 0 }) as Promise<{ status: string; result?: unknown }[]> : null,
    vai ? blocksPerYear(client, network, blockNumber) : 0,
  ]);
  if (vaiRows && vaiRows[1]?.status !== 'success') throw new Error(`The ${ownCoin!.symbol} loan could not be read`);
  const used = all.filter((_, i) => snapshots[i]![1] > 0n || snapshots[i]![2] > 0n), vaiOwed = vaiRows ? vaiRows[1]!.result as bigint : 0n;
  const [{ markets, room }, rewards] = await Promise.all([used.length ? readCTokens(client, lender, used, blockNumber, wallet) : { markets: [], room: null }, readCTokenRewards(client, lender, wallet, used, blockNumber)]);
  const penalties: { usd: number | null; penalty: number | null }[] = [], backs = (m: CTokenMarket) => m.held > 0n && m.saleLimit > 0 && entered.some(e => sameAddress(e, m.market));
  const rows = markets.map((m): Asset => {
    const supplied = inCoins(m.held, m.decimals), borrowed = inCoins(m.owed, m.decimals), collateral = backs(m);
    if (collateral) penalties.push({ usd: m.price === null ? null : supplied * m.price, penalty: m.penalty });
    return {
      symbol: m.symbol, address: m.token, supplied, borrowed, priceUsd: m.price, collateral, liquidationThreshold: collateral ? m.saleLimit : null, liquidationPriceUsd: null, ctokens: [{ market: m.market, supplied, borrowed }],
      supplyRate: rate(m.supplyApr, `Current ${name} lending APR, without compounding or reward coins${lender.clock === 'block' ? '. The rate per block counts with the blocks that the network really makes' : ''}.`), borrowRate: rate(m.borrowApr, `Current ${name} borrowing APR, without compounding or reward coins${lender.clock === 'block' ? '. The rate per block counts with the blocks that the network really makes' : ''}.`),
    };
  });
  // Venus counts its own dollar coin at $1, whatever its market price is.
  if (vaiOwed > 0n) rows.push({ symbol: ownCoin!.symbol, address: ownCoin!.token, supplied: 0, borrowed: inCoins(vaiOwed, ownCoin!.decimals), priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: rate(vaiRows![2]?.status === 'success' ? Number(vaiRows![2].result as bigint) / 1e18 * perYear : null, 'Current rate of a VAI loan. It moves with the price of VAI.') });
  const byCoin = new Map<string, Asset>(); for (const row of rows) { const key = row.address.toLowerCase(), held = byCoin.get(key); byCoin.set(key, held ? join(held, row) : row); }
  const assets = [...byCoin.values()], total = (side: 'supplied' | 'borrowed') => assets.some(a => a[side] > 0 && a.priceUsd === null) ? null : assets.reduce((s, a) => s + a[side] * (a.priceUsd ?? 0), 0);
  const suppliedUsd = total('supplied'), debtUsd = total('borrowed'), weighted = assets.reduce((s, a) => s + a.supplied * (a.priceUsd ?? 0) * (a.liquidationThreshold ?? 0), 0);
  // The lender's own figure for the account counts. The limits of the coins only say what a price fall does.
  const counted = debtUsd !== null && room !== null ? debtUsd + room : null, verified = counted !== null && Math.abs(weighted - counted) <= TOLERANCE * Math.max(counted, 1);
  const health = debtUsd ? counted === null ? null : counted / debtUsd : null, closable = markets.some(m => m.closable && m.owed > 0n), penalty = debtUsd ? weightedPenalty(penalties) : undefined;
  const group = lender.limits === 'account' && used.length ? await client.readContract({ ...controller, functionName: 'userPoolId', args: [wallet], blockNumber }).then(async id => id ? (await client.readContract({ ...controller, functionName: 'pools', args: [id], blockNumber }))[0] : '').catch(() => '') : '';
  const idle = markets.filter(m => m.held > 0n && !backs(m)).map(m => m.symbol);
  const position: Position = {
    id: `${protocol}-main`, label: group ? `${lender.title} · ${group} mode` : lender.title, marketAddress: comptroller, suppliedUsd, debtUsd, healthFactor: health, risk: closable ? 'liquidatable' : debtUsd === null ? 'unknown' : riskLevel(debtUsd, health), ...(closable ? { closableAnyTime: true } : {}),
    liquidationModel: verified ? 'linear' : 'unavailable', collateralValueUsd: assets.some(a => a.collateral && a.priceUsd === null) ? null : assets.reduce((s, a) => s + (a.collateral ? (a.collateralSupplied ?? a.supplied) * a.priceUsd! : 0), 0), receiptTokens: used,
    // These lenders close half of a loan at a time, however late it is.
    ...(penalty === undefined ? {} : { forcedSale: closable ? { penalty, closes: 'all' as const } : { penalty, closes: 'half' as const, allBelow: 0 } }), assets: verified && debtUsd ? liquidationPrices(assets, debtUsd, weighted) : assets,
    notes: [
      `Interest is added up to the selected block without sending a transaction. Prices come from ${name}’s own price source. Each liquidation price assumes other prices and balances stay fixed.`,
      ...(closable ? [`${name} has closed a market that this loan is from, and lets anybody close loans in it at any time, whatever the health factor is. The one who does it takes ${penalty === undefined ? 'more collateral than the loan is worth' : `collateral worth ${(penalty * 100).toFixed(0)}% more than the loan`}. Pay it back to avoid that.`] : []),
      ...(idle.length && debtUsd ? [`${idle.join(', ')} ${idle.length === 1 ? 'does' : 'do'} not back this loan: ${name} counts a coin only after the wallet switched it on as collateral, and only when the coin has a limit.`] : []),
      ...(verified || !debtUsd ? [] : [`${name}’s own figure for this account differs from the limits of its coins, so liquidation prices are left out.`]),
      ...used.map(m => `${name} market: ${m}`),
    ],
  };
  const silent = assets.filter(a => a.priceUsd === null).map(a => a.symbol);
  return { id: protocol, name, coverage: ctokenCoverage(lender), status: silent.length ? 'partial' : 'ok', balanceDiscoveryComplete: true, message: silent.length ? `${name}’s price source gives no price for ${silent.join(', ')} now.` : undefined, positions: assets.some(a => a.supplied > 0 || a.borrowed > 0) ? [position] : [], ...(rewards === undefined ? {} : { rewards }) };
}
