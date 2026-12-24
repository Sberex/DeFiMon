import {
  createCurveReader,
  curveVaultAbi,
  CURVE_ZERO,
  curveMarketUrl,
} from './curve-llamalend.js';
import { formatUnits, parseAbi } from 'viem';
import { liquidityQuote } from './market-liquidity.js';
import {
  CURVE_FACTORIES,
  CURVE_NAME,
  CURVE_DISABLED_CONTROLLERS,
  CURVE_V1_CREATED_CUTOFF,
} from './deployments/curve-llamalend.js';
import { curveLoanRates, type CurveMarket } from './loan-rate-models.js';
import { marketTerms } from './deposit-rate.js';
import { asksDeposit, rateFacts } from './rate-facts.js';
import { matchesSupply, matchesBorrow, marketPair, limited, option, type Reader } from './market-readers.js';
const discountAbi = parseAbi(['function liquidation_discount() view returns (uint256)']);
let policyCache:
  { expires: number; promise: Promise<Map<string, number>> } | undefined;
/** API provides deprecation/creation metadata only. Balances, addresses, rates, oracle and liquidity are on-chain. */
export async function curveCreationPolicy(
  fetcher: typeof fetch = fetch,
): Promise<Map<string, number>> {
  const r = await fetcher(
    'https://prices.curve.finance/v1/lending/markets?per_page=500',
    { signal: AbortSignal.timeout(12000) },
  );
  if (!r.ok) throw Error('Curve metadata unavailable');
  const j = await r.json();
  if (!j?.chains || typeof j.chains !== 'object')
    throw Error('Invalid Curve metadata');
  const result = new Map<string, number>();
  for (const network of ['ethereum', 'arbitrum']) {
    const rows = j.chains[network]?.data;
    if (!Array.isArray(rows)) throw Error('Incomplete Curve metadata');
    for (const row of rows) {
      if (
        typeof row.controller !== 'string' ||
        !/^0x[\da-f]{40}$/i.test(row.controller) ||
        typeof row.created_at !== 'string'
      )
        continue;
      const date = Date.parse(
        row.created_at.endsWith('Z') ? row.created_at : row.created_at + 'Z',
      );
      if (Number.isFinite(date))
        result.set(`${network}:${row.controller.toLowerCase()}`, date);
    }
  }
  return result;
}
function policy() {
  if (!policyCache || policyCache.expires < Date.now())
    policyCache = {
      expires: Date.now() + 300000,
      promise: curveCreationPolicy(),
    };
  return policyCache.promise;
}
export function createCurveMarketReader(
  loadPolicy: () => Promise<Map<string, number>> = policy,
): Reader {
  return async (client, network, block, targets, warn) => {
    if (!CURVE_FACTORIES[network].length) return [];
    const reader = createCurveReader(client, network, block),
      catalog = await reader.catalog();
    if (!catalog.complete)
      warn(
        'Some Curve factories were unavailable; additional markets may exist.',
      );
    const created = await loadPolicy().catch(() => {
      warn(
        'Curve creation/deprecation metadata is unavailable; legacy v1 recommendations are omitted.',
      );
      return new Map<string, number>();
    });
    const markets = catalog.markets
      .filter(
        (m) =>
          !CURVE_DISABLED_CONTROLLERS.has(`${network}:${m.controller}`) &&
          (m.version === 2 ||
            (created.get(`${network}:${m.controller}`) ?? Infinity) <=
              CURVE_V1_CREATED_CUTOFF),
      )
      .filter((m) =>
        targets.some((t) =>
          t.borrowed
            ? matchesSupply(t, m.collateral) &&
              matchesBorrow(t, m.borrowed)
            : matchesSupply(t, m.borrowed),
        ),
      );
    const loans = new Map<string, CurveMarket>(),
      controllerOf = new Map<string, string>();
    const options = (
      await limited(
        markets,
        async (m) => {
          const q = await reader.quote(m),
            canDeposit = await client
              .readContract({
                address: m.vault,
                abi: curveVaultAbi,
                functionName: 'maxDeposit',
                args: [CURVE_ZERO],
                blockNumber: block,
              })
              .then((v) => v > 0n)
              .catch(() => false);
          // A forced sale starts where the collateral is worth this much less than the loan needs.
          const discount = targets.some((t) => !t.borrowed && matchesSupply(t, m.borrowed))
            ? await client
                .readContract({ address: m.controller, abi: discountAbi, functionName: 'liquidation_discount', blockNumber: block })
                .then((v) => Number(formatUnits(v, 18)))
                .catch(() => null)
            : null;
          const amount = (raw: bigint) => Number(formatUnits(raw, q.loan.decimals));
          const lending = {
            lent: amount(q.total),
            // The borrow cap in q.available limits borrowers, not lenders.
            free: amount(q.total - q.debt),
            uncovered: 0,
            broken: 0,
            backing: q.debt > 0n ? [{ token: m.collateral.toLowerCase(), symbol: q.coll.symbol, price: discount === null ? null : q.price, limit: 1 - (discount ?? 0), loans: amount(q.debt) }] : [],
          };
          return targets.flatMap((t) => {
            const borrow = !!t.borrowed;
            if (
              borrow
                ? !matchesSupply(t, m.collateral) ||
                  !matchesBorrow(t, m.borrowed) ||
                  q.cap <= q.debt
                : !matchesSupply(t, m.borrowed) || !canDeposit
            )
              return [];
            controllerOf.set(m.vault, m.controller);
            if (borrow || asksDeposit([t], () => true))
              loans.set(m.controller, {
                controller: m.controller,
                version: m.version,
                decimals: q.loan.decimals,
                borrowed: q.debt,
                supplied: q.total,
                rateNow: q.borrowRate.apr!,
              });
            return [
              {
                ...option(
                  marketPair(t,borrow?m.collateral:m.borrowed,borrow?m.borrowed:undefined),
                  CURVE_NAME,
                  network,
                  block,
                  borrow ? m.controller : m.vault,
                  `${q.label}${borrow ? '' : ' lending vault'}`,
                  borrow ? 0 : q.supplyRate.apr!,
                  borrow ? q.borrowRate.apr! : null,
                  null,
                  'Curve current native APR without compounding or external rewards. Curve uses LLAMMA bands and soft liquidation; no single fixed LLTV is assumed. Collateral intrinsic yield is added separately.',
                ),
                url: curveMarketUrl(network, m.controller, !borrow),
                ...(borrow
                  ? { liquidity: q.liquidity }
                  : {
                      lending,
                      liquidity: liquidityQuote(q.total - q.debt, q.loan.decimals, q.loan.symbol, m.borrowed, 'Coins of the vault that are not lent out.'),
                    }),
                ...rateFacts(t, borrow ? { kind: 'curve', amm: m.amm } : { kind: 'shares', vault: m.vault }),
              },
            ];
          });
        },
        warn,
      )
    ).flat();
    // Read together at the end: in between, these reads would split the shared requests of the other markets.
    const models = await curveLoanRates(client, network, [...loans.values()], block),
      loanOf = new Map([...loans.keys()].map((id, i) => [id as string, models[i]!]));
    return options.flatMap((row) => {
      if (row.borrowApr === null) return [row.terms === undefined ? row : { ...row, terms: marketTerms(loanOf.get(controllerOf.get(row.market) ?? '')?.model ?? null) }];
      const loan = loanOf.get(row.market);
      return loan?.closed ? [] : [{ ...row, loanRate: loan?.model ?? null }];
    });
  };
}
export const readCurveMarkets = createCurveMarketReader();
