import { hexToString, parseAbi, type Address, type Hex } from 'viem';
import type { NetworkId } from '../src/types.js';
import { blocksPerYear } from './block-time.js';
import type { CTokenLender } from './deployments/ctoken-lenders.js';
import { networks } from './networks.js';
import { YEAR_SECONDS } from './rates.js';
import type { ChainClient } from './rpc.js';
/**
 * The markets of a lender with Compound v2's code. Such a market adds interest only when somebody uses it, which can be days
 * ago. So one request first asks it to add the interest up to this block and then reads it: a simulation, nothing is sent.
 */
export const ctokenAbi = parseAbi([
  'function getAllMarkets() view returns (address[])', 'function getAssetsIn(address account) view returns (address[])', 'function oracle() view returns (address)', 'function closeFactorMantissa() view returns (uint256)', 'function liquidationIncentiveMantissa() view returns (uint256)',
  'function getAccountLiquidity(address account) view returns (uint256 code, uint256 liquidity, uint256 shortfall)', 'function markets(address market) view returns (bool isListed, uint256 collateralFactor)',
  'function getEffectiveLtvFactor(address account, address market, uint8 forLiquidation) view returns (uint256)', 'function getEffectiveLiquidationIncentive(address account, address market) view returns (uint256)',
  'function borrowCaps(address market) view returns (uint256)', 'function supplyCaps(address market) view returns (uint256)', 'function mintGuardianPaused(address market) view returns (bool)', 'function borrowGuardianPaused(address market) view returns (bool)', 'function actionPaused(address market, uint8 action) view returns (bool)',
  'function isDeprecated(address market) view returns (bool)', 'function isForcedLiquidationEnabled(address market) view returns (bool)', 'function isForcedLiquidationEnabledForUser(address account, address market) view returns (bool)',
  'function userPoolId(address account) view returns (uint96)', 'function lastPoolId() view returns (uint96)', 'function pools(uint96 id) view returns (string label, bool isActive, bool allowCorePoolFallback)', 'function getPoolVTokens(uint96 id) view returns (address[])',
  'function vaiController() view returns (address)', 'function accrueVAIInterest() view', 'function getVAIRepayAmount(address account) view returns (uint256)', 'function getVAIRepayRatePerBlock() view returns (uint256)',
  'function underlying() view returns (address)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function accrueInterest() view returns (uint256)', 'function getAccountSnapshot(address account) view returns (uint256 code, uint256 balance, uint256 borrowed, uint256 exchangeRate)',
  'function getCash() view returns (uint256)', 'function totalBorrows() view returns (uint256)', 'function totalReserves() view returns (uint256)', 'function badDebt() view returns (uint256)', 'function interestRateModel() view returns (address)', 'function exchangeRateStored() view returns (uint256)',
  'function supplyRatePerBlock() view returns (uint256)', 'function borrowRatePerBlock() view returns (uint256)', 'function supplyRatePerTimestamp() view returns (uint256)', 'function borrowRatePerTimestamp() view returns (uint256)', 'function getUnderlyingPrice(address market) view returns (uint256)',
]);
/** The same functions with a longer answer at some of the lenders. */
const twoLimits = parseAbi(['function markets(address market) view returns (bool isListed, uint256 collateralFactor, uint256 liquidationThreshold)']);
/** Venus on BNB Chain: `poolId` 0 is the core pool, the others are groups of similar coins with limits of their own. */
const poolLimits = parseAbi(['function poolMarkets(uint96 id, address market) view returns (bool isListed, uint256 collateralFactor, bool isVenus, uint256 liquidationThreshold, uint256 liquidationIncentive, uint96 poolId, bool isBorrowAllowed)']);
const bytesSymbol = parseAbi(['function symbol() view returns (bytes32)']);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export interface CTokenCoin { token: Address; symbol: string; decimals: number }
/** What a market lends never changes, so it is asked once. */
const coins = new Map<string, CTokenCoin>();
async function coinsOf(client: ChainClient, network: NetworkId, markets: Address[], blockNumber: bigint): Promise<(CTokenCoin | null)[]> {
  const key = (m: Address) => `${network}:${m.toLowerCase()}`, unread = markets.filter(m => !coins.has(key(m)));
  if (unread.length) {
    const under = await client.multicall({ contracts: unread.map(address => ({ address, abi: ctokenAbi, functionName: 'underlying' as const })), blockNumber, allowFailure: true, batchSize: 0 });
    // Only the market of the network's own coin has no such function. It is read as the wrapped coin, which is worth the same.
    if (under.filter(u => u.status !== 'success').length > 1) throw new Error('The coins of the markets could not be read');
    const tokens = under.map(u => u.status === 'success' ? u.result : networks[network].wrappedNative);
    const rows = await client.multicall({ contracts: tokens.flatMap(address => [{ address, abi: ctokenAbi, functionName: 'decimals' as const }, { address, abi: ctokenAbi, functionName: 'symbol' as const }, { address, abi: bytesSymbol, functionName: 'symbol' as const }]), blockNumber, allowFailure: true, batchSize: 0 });
    unread.forEach((m, i) => {
      const [decimals, name, bytes] = rows.slice(i * 3, i * 3 + 3), symbol = under[i]!.status !== 'success' ? networks[network].nativeSymbol : name?.status === 'success' ? String(name.result) : bytes?.status === 'success' ? hexToString(bytes.result as Hex, { size: 32 }) : null;
      if (decimals?.status === 'success' && symbol) coins.set(key(m), { token: tokens[i]!, symbol, decimals: Number(decimals.result) });
    });
  }
  return markets.map(m => coins.get(key(m)) ?? null);
}
export interface CTokenMarket extends CTokenCoin {
  market: Address;
  /** In the coin's smallest unit, with interest up to the block. */
  cash: bigint; borrowed: bigint; reserves: bigint;
  /** Loans that nobody pays back, where the market counts them. They are still part of what its lenders are promised. */
  badDebt: bigint | null;
  /** Dollars a coin by the lender's own price source. Null when that is silent. */
  price: number | null;
  /** Fractions a year, without compounding. */
  supplyApr: number | null; borrowApr: number | null;
  /** The part of its value that may be borrowed, that counts until the forced sale, and what the sale takes on top of the debt. */
  loanLimit: number; saleLimit: number; penalty: number | null;
  rateModel: Address | null; caps: { supply: bigint | null; borrow: bigint | null }; open: { supply: boolean; borrow: boolean };
  /** The lender lets anybody close any loan in this coin, at any health factor. */
  closable: boolean;
  /** With an account: what it holds and owes, in the smallest unit. */
  held: bigint; owed: bigint;
}
export const allLent = (m: Pick<CTokenMarket, 'cash' | 'borrowed' | 'reserves' | 'badDebt'>) => { const all = m.cash + m.borrowed + (m.badDebt ?? 0n) - m.reserves; return all > 0n ? all : 0n; };
/** The part of everything lent to a market that its borrowers will never pay back: from the market's own books, or as DeFiMon counted it. Undefined where nobody counts it. */
export function lostShare(lender: CTokenLender, m: Pick<CTokenMarket, 'market' | 'cash' | 'borrowed' | 'reserves' | 'badDebt'>): number | undefined {
  const all = allLent(m), counted = lender.losses?.share[m.market.toLowerCase()];
  return counted ?? (m.badDebt === null ? undefined : all > 0n ? Math.min(1, Number(m.badDebt) / Number(all)) : 0);
}
export const inCoins = (raw: bigint, decimals: number) => Number(raw) / 10 ** decimals;
const NO_CAP = (1n << 256n) - 1n;
export interface CTokenBook { markets: CTokenMarket[]; /** What the lender itself says the account may still borrow until a forced sale, in dollars; below zero when it can be sold. */ room: number | null }
/** `skipped`: a market that can't be read is left out and named there. Without it the whole reading fails, because a wallet's account is only right with all of its markets. */
export async function readCTokens(client: ChainClient, lender: CTokenLender, markets: Address[], blockNumber: bigint, account?: Address, skipped?: Address[]): Promise<CTokenBook> {
  const { comptroller, network, limits } = lender; if (!markets.length) return { markets: [], room: null };
  const [facts, oracle, incentive, perYear] = await Promise.all([
    coinsOf(client, network, markets, blockNumber),
    client.readContract({ address: comptroller, abi: ctokenAbi, functionName: 'oracle', blockNumber }),
    limits === 'account' ? null : client.readContract({ address: comptroller, abi: ctokenAbi, functionName: 'liquidationIncentiveMantissa', blockNumber }),
    lender.clock === 'block' ? blocksPerYear(client, network, blockNumber) : YEAR_SECONDS,
  ]);
  const venus = limits !== 'one', at = (functionName: string, args: readonly unknown[] = []) => ({ address: comptroller, abi: ctokenAbi, functionName, args });
  const questions = (m: Address) => {
    const of = (functionName: string, args: readonly unknown[] = []) => ({ address: m, abi: ctokenAbi, functionName, args }), clock = lender.clock === 'timestamp' ? 'Timestamp' : 'Block';
    return {
      cash: of('getCash'), borrowed: of('totalBorrows'), reserves: of('totalReserves'), badDebt: of('badDebt'), rateModel: of('interestRateModel'), exchange: of('exchangeRateStored'),
      supplyRate: of(`supplyRatePer${clock}`), borrowRate: of(`borrowRatePer${clock}`), price: { address: oracle, abi: ctokenAbi, functionName: 'getUnderlyingPrice', args: [m] },
      limits: limits === 'account' ? { address: comptroller, abi: poolLimits, functionName: 'poolMarkets', args: [0n, m] } : { address: comptroller, abi: limits === 'two' ? twoLimits : ctokenAbi, functionName: 'markets', args: [m] },
      supplyCap: at('supplyCaps', [m]), borrowCap: at('borrowCaps', [m]),
      noSupply: venus ? at('actionPaused', [m, 0]) : at('mintGuardianPaused', [m]), noBorrow: venus ? at('actionPaused', [m, 2]) : at('borrowGuardianPaused', [m]),
      closable: at(venus ? 'isForcedLiquidationEnabled' : 'isDeprecated', [m]),
      ...(account ? { own: of('getAccountSnapshot', [account]), ...(limits === 'account' ? { ownLimit: at('getEffectiveLtvFactor', [account, m, 1]), ownPenalty: at('getEffectiveLiquidationIncentive', [account, m]), ownClosable: at('isForcedLiquidationEnabledForUser', [account, m]) } : {}) } : {}),
    };
  };
  const asked = markets.map(questions), names = Object.keys(asked[0]!), accrue = markets.map(address => ({ address, abi: ctokenAbi, functionName: 'accrueInterest', args: [] }));
  const rows = await client.multicall({ contracts: [...accrue, ...asked.flatMap(q => Object.values(q)), ...(account ? [at('getAccountLiquidity', [account])] : [])] as never[], blockNumber, allowFailure: true, batchSize: 0 }) as { status: string; result?: unknown }[];
  const read = markets.flatMap((market, i): CTokenMarket[] => {
    const answers = new Map(names.map((name, k) => [name, rows[markets.length + i * names.length + k]])), get = <T,>(name: string): T | null => { const row = answers.get(name); return row?.status === 'success' ? row.result as T : null; }, big = (name: string) => get<bigint>(name);
    const coin = facts[i], cash = big('cash'), borrowed = big('borrowed'), reserves = big('reserves'), own = get<readonly bigint[]>('own'), limit = get<readonly (bigint | boolean)[]>('limits');
    if (rows[i]?.status !== 'success' || !coin || cash === null || borrowed === null || reserves === null || !limit || account && !own) { if (skipped) { skipped.push(market); return []; } throw new Error(`Market ${market} could not be read`); }
    const share = (x: unknown) => Number(x ?? 0n) / 1e18, price = big('price'), rate = (name: string) => { const x = big(name); return x === null ? null : share(x) * perYear; };
    const cap = (name: string, none: (x: bigint) => boolean) => { const x = big(name); return x === null || none(x) ? null : x; }, paid = limits === 'account' ? big('ownPenalty') ?? limit[4] : incentive, extra = share(paid) - 1;
    return [{
      ...coin, market, cash, borrowed, reserves, badDebt: big('badDebt'), price: price ? Number(price) / 10 ** (36 - coin.decimals) : null, supplyApr: rate('supplyRate'), borrowApr: rate('borrowRate'),
      loanLimit: share(limit[1]), saleLimit: share(limits === 'account' ? big('ownLimit') ?? limit[3] : limits === 'two' ? limit[2] : limit[1]), penalty: extra >= 0 && extra < 1 ? extra : null, rateModel: get<Address>('rateModel'),
      // Compound's own code reads a borrow cap of 0 as none. At Venus 0 closes the market. A supply cap of 0 is none, except at Venus.
      caps: { supply: cap('supplyCap', x => venus ? x === NO_CAP : x === 0n), borrow: cap('borrowCap', x => venus ? x === NO_CAP : x === 0n) },
      open: { supply: limit[0] === true && get('noSupply') !== true, borrow: limit[0] === true && get('noBorrow') !== true && (limits !== 'account' || limit[6] === true) },
      closable: get('closable') === true || get('ownClosable') === true,
      held: own ? own[1]! * (big('exchange') ?? own[3]!) / 10n ** 18n : 0n, owed: own ? own[2]! : 0n,
    }];
  });
  const last = account ? rows.at(-1) : undefined, [error, liquidity, shortfall] = last?.status === 'success' ? last.result as readonly bigint[] : [1n, 0n, 0n];
  return { markets: read, room: error === 0n ? Number(liquidity! - shortfall!) / 1e18 : null };
}
/** All markets of the lender. */
export const ctokenMarkets = (client: ChainClient, { comptroller }: CTokenLender, blockNumber: bigint) => client.readContract({ address: comptroller, abi: ctokenAbi, functionName: 'getAllMarkets', blockNumber });
export const ctokenCoins = (client: ChainClient, { network }: CTokenLender, markets: Address[], blockNumber: bigint) => coinsOf(client, network, markets, blockNumber);
export { same as sameAddress };
/** One of Venus’s groups of similar coins. */
export interface CTokenGroup { id: bigint; label: string; /** Coins outside the group still count with their ordinary limits. */ others: boolean; markets: Map<string, { loanLimit: number; saleLimit: number; penalty: number; borrow: boolean }> }
export async function ctokenGroups(client: ChainClient, { comptroller, limits }: CTokenLender, blockNumber: bigint): Promise<CTokenGroup[]> {
  if (limits !== 'account') return [];
  const last = Number(await client.readContract({ address: comptroller, abi: ctokenAbi, functionName: 'lastPoolId', blockNumber })), ids = Array.from({ length: last }, (_, i) => BigInt(i + 1));
  const heads = await client.multicall({ contracts: ids.flatMap(id => [{ address: comptroller, abi: ctokenAbi, functionName: 'pools' as const, args: [id] }, { address: comptroller, abi: ctokenAbi, functionName: 'getPoolVTokens' as const, args: [id] }]) as never[], blockNumber, allowFailure: false, batchSize: 0 }) as unknown[];
  const groups = ids.map((id, i) => { const [label, active, others] = heads[i * 2] as readonly [string, boolean, boolean]; return { id, label, active, others, members: heads[i * 2 + 1] as readonly Address[] }; }).filter(g => g.active);
  const pairs = groups.flatMap(g => g.members.map(market => ({ g, market })));
  const rows = await client.multicall({ contracts: pairs.map(({ g, market }) => ({ address: comptroller, abi: poolLimits, functionName: 'poolMarkets' as const, args: [g.id, market] as const })), blockNumber, allowFailure: false, batchSize: 0 });
  return groups.map(({ id, label, others }) => ({ id, label, others, markets: new Map(pairs.flatMap(({ g, market }, i) => g.id === id && rows[i]![0] ? [[market.toLowerCase(), { loanLimit: Number(rows[i]![1]) / 1e18, saleLimit: Number(rows[i]![3]) / 1e18, penalty: Number(rows[i]![4]) / 1e18 - 1, borrow: rows[i]![6] }] as const] : [])) }));
}
