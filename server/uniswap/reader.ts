import { v4TransferCandidates, v4ExplorerCandidates } from "./transfers.js";
import { uniswapNftHints } from "./nft-hints.js";
import {
  encodeAbiParameters,
  parseAbiParameters,
  keccak256,
  toHex,
  formatUnits,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import type { NetworkId } from "../../src/types.js";
import type {
  UniswapResult,
  UniswapPosition,
  UniswapToken,
} from "../../src/uniswap.js";
import type { ChainClient } from "../rpc.js";
import { networks } from "../networks.js";
import { walletPrices } from "../wallet-prices.js";
import { uniswapDeployments, v3Deployments, supportsUniswap } from "./deployments.js";
import { discoverUniswap, type UniswapHints } from "./discovery.js";
import { discoverV2FromFactory } from './v2-discovery.js';
import { nftAbi, tokenAbi, v2Abi, v3Abi, v4Abi } from "./abis.js";
import {
  liquidityAmounts,
  insideGrowth,
  accruedFees,
  unpackTicks,
} from "./math.js";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
// A non-LP token can legitimately revert factory(). Provider failures cannot
// establish that a token is not an LP; preserve incomplete coverage instead.
function providerFailure(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const row = current as { name?: string; code?: number; cause?: unknown };
    if (
      /HttpRequest|Timeout|Socket|WebSocket|LimitExceeded/.test(
        row.name ?? "",
      ) ||
      row.code === -32005 ||
      row.code === 429
    )
      return true;
    current = row.cause;
  }
  return false;
}

const coverage =
  "Directly wallet-held Uniswap liquidity only. Excludes staked NFTs, third-party vaults and linked accounts. Balances and accrued pool fees are pinned to one block; fees are not a forecast APR.";
export const unavailableUniswap = (network: NetworkId): UniswapResult[] =>
  [2, 3, 4].filter(version => supportsUniswap(network, version)).map((version) => ({
        network,
        chain: networks[network].name,
        version: version as 2 | 3 | 4,
        status: "error",
        positions: [],
        receiptTokens: [],
        blockNumber: null,
        coverage,
        message:
          "Uniswap positions could not be checked on this network. Their balances are unknown.",
      }));
async function limited<T, R>(
  items: T[],
  read: (item: T) => Promise<R>,
): Promise<R[]> {
  let next = 0;
  const results: R[] = new Array(items.length);
  await Promise.all(
    Array.from({ length: Math.min(items.length, 3) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await read(items[i]);
      }
    }),
  );
  return results;
}
export async function readUniswap(
  client: ChainClient,
  wallet: Address,
  block: bigint,
  network: NetworkId,
  options: {
    discover?: typeof discoverUniswap;
    discoverV2Fallback?: typeof discoverV2FromFactory;
    prices?: typeof walletPrices;
    publicTransfers?: typeof v4ExplorerCandidates;
  } = {},
): Promise<UniswapResult[]> {
  const d = uniswapDeployments[network];
  const v3 = v3Deployments[network];
  if (!v3) return [];
  const rows = unavailableUniswap(network).map((r) => ({
    ...r,
    blockNumber: String(block),
    status: "ok" as UniswapResult["status"],
    message: undefined as string | undefined,
  }));
  const fail = (version: 2 | 3 | 4, message: string) => {
    const r = rows.find(row => row.version === version)!;
    r.status = r.positions.length ? "partial" : "error";
    r.message = message;
  };
  const read = async (args: any): Promise<any> => {
    try {
      return await client.readContract({ ...args, blockNumber: block });
    } catch {
      const direct = { ...args, blockNumber: block, batch: false };
      return client.readContract(direct);
    }
  };
  const call = (
    address: Address,
    abi: any,
    functionName: string,
    args: readonly unknown[] = [],
  ) => read({ address, abi, functionName, args });
  const metadata = new Map<
    string,
    Promise<{ address: Address; symbol: string; decimals: number }>
  >();
  function token(address: Address) {
    const key = address.toLowerCase();
    if (!metadata.has(key))
      metadata.set(
        key,
        (async () => {
          if (same(address, zeroAddress))
            return {
              address,
              symbol: networks[network].nativeSymbol,
              decimals: 18,
            };
          const [symbol, decimals] = await Promise.all([
            call(address, tokenAbi, "symbol"),
            call(address, tokenAbi, "decimals"),
          ]);
          if (
            typeof symbol !== "string" ||
            symbol.length > 100 ||
            !Number.isInteger(decimals) ||
            decimals < 0 ||
            decimals > 36
          )
            throw Error("Invalid token metadata");
          return { address, symbol, decimals };
        })(),
      );
    return metadata.get(key)!;
  }
  async function position(
    version: 2 | 3 | 4,
    pool: string,
    manager: Address,
    id: string,
    liquidity: bigint,
    addresses: Address[],
    amounts: bigint[],
    fees: (bigint | null)[],
    feeTier: number,
    inRange: boolean | null,
    extra: Partial<UniswapPosition> = {},
  ): Promise<UniswapPosition | null> {
    if (
      liquidity === 0n &&
      amounts.every((v) => v === 0n) &&
      fees.every((v) => v === 0n)
    )
      return null;
    const tokens: UniswapToken[] = await Promise.all(
      addresses.map(async (address, i) => {
        const meta = await token(address);
        return {
          ...meta,
          balance: Number(formatUnits(amounts[i], meta.decimals)),
          fees:
            fees[i] === null
              ? null
              : Number(formatUnits(fees[i]!, meta.decimals)),
          priceUsd: null,
          valueUsd: null,
          feesUsd: null,
        };
      }),
    );
    if (
      tokens.some(
        (t) =>
          !Number.isFinite(t.balance) ||
          t.balance < 0 ||
          (t.fees !== null && (!Number.isFinite(t.fees) || t.fees < 0)),
      )
    )
      throw Error("Invalid token amounts");
    const chain = network === "bsc" ? "bnb" : network;
    return {
      id,
      version,
      pool,
      manager,
      liquidity: String(liquidity),
      tokens,
      liquidityUsd: null,
      feesUsd: null,
      netValueUsd: null,
      feeTier,
      inRange,
      url: network === "plasma" ? `https://defi.oku.trade/uniswap/liquidity/plasma/${pool}` : `https://app.uniswap.org/positions/v${version}/${chain}/${id}`,
      notes: [
        version === 2
          ? "V2 trading fees are already included in LP reserves; no separately claimable pool fee."
          : "Net value includes withdrawable liquidity and unclaimed trading fees once. External incentives are not included.",
      ],
      ...extra,
    };
  }
  let v4Count: bigint | undefined;
  if (d) await call(d.v4Manager, nftAbi, "balanceOf", [wallet]).then(
    (v) => {
      v4Count = v;
    },
    () => {
      fail(4, "The Uniswap v4 NFT balance could not be verified.");
    },
  );
  const hints: UniswapHints | null = !d ? null : await (options.discover ?? discoverUniswap)(
    wallet,
    network,
    v4Count !== 0n,
    undefined,
    undefined,
    v4Count,
  ).catch(() => ({ v2: [], v4: [], v2Complete: false, v4Complete: false }));
  await Promise.all([
    (async () => {
      if (!d || !hints) return;
      let candidates = hints.v2, complete = hints.v2Complete, discoveryMessage: string | undefined;
      if (!complete) {
        const fallback = await (options.discoverV2Fallback ?? discoverV2FromFactory)(client, wallet, block, network);
        candidates = fallback.complete ? fallback.pairs : [...new Set([...candidates, ...fallback.pairs])];
        complete = fallback.complete;
        discoveryMessage = fallback.message;
        if (fallback.complete && fallback.listed) rows[0].coverage += ` Checked wallet balances across the ${fallback.total} Uniswap v2 pairs with at least $${fallback.listed.minimumLiquidityUsd.toLocaleString('en-US')} liquidity (of ${fallback.listed.factoryPairs} factory pairs) at this block; smaller pools are not scanned.`;
      }
      // Factory verification rejects look-alike LP contracts and NFTs from forks.
      const factories: Address[] = [];
      for (
        let start = 0;
        start < Math.min(candidates.length, 2000);
        start += 100
      ) {
        const selected = candidates.slice(start, start + 100);
        try {
          const checks = await client.multicall({
            contracts: selected.map((address) => ({
              address,
              abi: v2Abi,
              functionName: "factory" as const,
            })),
            blockNumber: block,
            allowFailure: true,
          });
          if (checks.length !== selected.length)
            throw Error("Incomplete LP identity checks");
          if (
            checks.some(
              (r) => r.status === "failure" && providerFailure(r.error),
            )
          )
            fail(
              2,
              "Some candidate LP contracts could not be verified. Additional v2 positions may be missing.",
            );
          checks.forEach((r, i) => {
            if (r.status === "success" && same(r.result, d.factory))
              factories.push(selected[i]);
          });
        } catch {
          fail(
            2,
            "Some candidate LP contracts could not be verified. Additional v2 positions may be missing.",
          );
        }
      }
      if (candidates.length > 2000 || !complete)
        fail(
          2,
          discoveryMessage ?? "LP token discovery is incomplete. Only factory-verified wallet balances found by the ownership index are shown.",
        );
      await limited(factories, async (pair) => {
        try {
          const [token0, token1, reserves, total, balance] = await Promise.all([
            call(pair, v2Abi, "token0"),
            call(pair, v2Abi, "token1"),
            call(pair, v2Abi, "getReserves"),
            call(pair, v2Abi, "totalSupply"),
            call(pair, v2Abi, "balanceOf", [wallet]),
          ]);
          if (
            !same(
              await call(d.factory, v2Abi, "getPair", [token0, token1]),
              pair,
            ) ||
            total <= 0n ||
            balance > total
          )
            throw Error("Invalid LP identity");
          if (balance === 0n) return;
          rows[0].receiptTokens.push(pair);
          const p = await position(
            2,
            pair,
            pair,
            pair,
            balance,
            [token0, token1],
            [
              (BigInt(reserves[0]) * BigInt(balance)) / BigInt(total),
              (BigInt(reserves[1]) * BigInt(balance)) / BigInt(total),
            ],
            [0n, 0n],
            3000,
            null,
          );
          if (p) rows[0].positions.push(p);
        } catch {
          fail(
            2,
            "Some Uniswap v2 LP balances could not be checked. Unreadable balances are excluded.",
          );
        }
      });
    })(),
    (async () => {
      try {
        const count: bigint = await call(v3.v3Manager, nftAbi, "balanceOf", [
          wallet,
        ]);
        if (count > 500n) throw Error("NFT ownership limit");
        const ids = await limited(
          Array.from({ length: Number(count) }, (_, i) => BigInt(i)),
          (i) => call(v3.v3Manager, nftAbi, "tokenOfOwnerByIndex", [wallet, i]),
        );
        if (new Set(ids.map(String)).size !== Number(count))
          throw Error("Duplicate NFT ownership");
        await limited(ids, async (id) => {
          try {
            if (!same(await call(v3.v3Manager, nftAbi, "ownerOf", [id]), wallet))
              throw Error("NFT not owned at snapshot");
            const p = await call(v3.v3Manager, v3Abi, "positions", [id]);
            const [
              ,
              ,
              token0,
              token1,
              fee,
              lower,
              upper,
              liquidity,
              last0,
              last1,
              owed0,
              owed1,
            ] = p;
            if (liquidity === 0n && owed0 === 0n && owed1 === 0n) return;
            const pool: Address = await call(v3.v3Factory, v3Abi, "getPool", [
              token0,
              token1,
              fee,
            ]);
            if (same(pool, zeroAddress)) throw Error("Pool not found");
            const slot = await call(pool, v3Abi, "slot0");
            const amounts = liquidityAmounts(liquidity, slot[0], lower, upper);
            let fees: (bigint | null)[] = [owed0, owed1];
            if (liquidity > 0n) {
              try {
                const [g0, g1, l, u] = await Promise.all([
                  call(pool, v3Abi, "feeGrowthGlobal0X128"),
                  call(pool, v3Abi, "feeGrowthGlobal1X128"),
                  call(pool, v3Abi, "ticks", [lower]),
                  call(pool, v3Abi, "ticks", [upper]),
                ]);
                fees = [
                  accruedFees(
                    liquidity,
                    insideGrowth(g0, l[2], u[2], slot[1], lower, upper),
                    last0,
                    owed0,
                  ),
                  accruedFees(
                    liquidity,
                    insideGrowth(g1, l[3], u[3], slot[1], lower, upper),
                    last1,
                    owed1,
                  ),
                ];
              } catch {
                fees = [null, null];
                fail(
                  3,
                  "Some accrued trading fees could not be read. Liquidity balances remain visible; full Net value is unknown.",
                );
              }
            }
            const row = await position(
              3,
              pool,
              v3.v3Manager,
              String(id),
              liquidity,
              [token0, token1],
              amounts,
              fees,
              fee,
              slot[1] >= lower && slot[1] < upper,
              { tokenId: String(id), tickLower: lower, tickUpper: upper },
            );
            if (row) rows.find(r => r.version === 3)!.positions.push(row);
          } catch {
            fail(
              3,
              "Some Uniswap v3 NFTs could not be checked. Unreadable balances are excluded.",
            );
          }
        });
      } catch {
        fail(
          3,
          "Uniswap v3 NFT ownership could not be fully enumerated. Positions are unknown.",
        );
      }
    })(),
    (async () => {
      if (!d || !hints || v4Count === undefined) return;
      if (v4Count === 0n) {
        uniswapNftHints.remember(network, wallet, []);
        return;
      }
      if (!same(await call(d.v4Manager, v4Abi, "poolManager"), d.poolManager))
        throw Error("Invalid v4 pool manager");
      const ids = [...new Set(hints.v4.map(String))].slice(0, 500).map(BigInt);
      const verified = new Set<bigint>();
      const attempted = new Set<bigint>();
      const readCandidate = async (id: bigint) => {
        if (attempted.has(id)) return;
        attempted.add(id);
        try {
          if (!same(await call(d.v4Manager, nftAbi, "ownerOf", [id]), wallet))
            return;
          verified.add(id);
          const [key, info] = await call(
            d.v4Manager,
            v4Abi,
            "getPoolAndPositionInfo",
            [id],
          );
          const [lower, upper] = unpackTicks(info);
          const pool = keccak256(
            encodeAbiParameters(
              parseAbiParameters("address,address,uint24,int24,address"),
              [
                key.currency0,
                key.currency1,
                key.fee,
                key.tickSpacing,
                key.hooks,
              ],
            ),
          );
          const [slot, state] = await Promise.all([
            call(d.stateView, v4Abi, "getSlot0", [pool]),
            call(d.stateView, v4Abi, "getPositionInfo", [
              pool,
              d.v4Manager,
              lower,
              upper,
              toHex(id, { size: 32 }),
            ]),
          ]);
          const liquidity: bigint = state[0];
          if (liquidity === 0n) return;
          const amounts = liquidityAmounts(liquidity, slot[0], lower, upper);
          let fees: (bigint | null)[];
          try {
            const growth = await call(
              d.stateView,
              v4Abi,
              "getFeeGrowthInside",
              [pool, lower, upper],
            );
            fees = [
              accruedFees(liquidity, growth[0], state[1]),
              accruedFees(liquidity, growth[1], state[2]),
            ];
          } catch {
            fees = [null, null];
            fail(
              4,
              "Some Uniswap v4 fees could not be verified. Liquidity remains visible; full Net value is unknown.",
            );
          }
          const row = await position(
            4,
            pool,
            d.v4Manager,
            String(id),
            liquidity,
            [key.currency0, key.currency1],
            amounts,
            fees,
            slot[3],
            slot[1] >= lower && slot[1] < upper,
            {
              tokenId: String(id),
              tickLower: lower,
              tickUpper: upper,
              hooks: key.hooks,
            },
          );
          if (row) rows[2].positions.push(row);
        } catch {
          fail(
            4,
            "Some Uniswap v4 positions could not be checked. Unreadable balances are excluded.",
          );
        }
      };
      await limited(ids, readCandidate);
      if (BigInt(verified.size) !== v4Count) {
        try {
          for await (const candidates of v4TransferCandidates(
            client,
            wallet,
            d.v4Manager,
            block,
          )) {
            await limited(candidates, readCandidate);
            if (BigInt(verified.size) === v4Count) break;
          }
        } catch {
          /* Unsupported or unreadable history remains incomplete, with no cached valuation. */
        }
      }

      if (BigInt(verified.size) !== v4Count) {
        try {
          for await (const candidates of (
            options.publicTransfers ?? v4ExplorerCandidates
          )(network, wallet, d.v4Manager, block)) {
            await limited(candidates, readCandidate);
            if (BigInt(verified.size) === v4Count) break;
          }
        } catch {
          /* Public history is independent of the primary NFT and RPC history APIs. */
        }
      }
      if (BigInt(verified.size) === v4Count)
        uniswapNftHints.remember(network, wallet, [...verified]);
      else
        fail(
          4,
          `The NFT ownership index did not reconcile with the on-chain wallet balance (verified ${verified.size} of ${v4Count} NFTs). Additional v4 positions may be missing.`,
        );
    })().catch(() =>
      fail(4, "Uniswap v4 pool identity or ownership could not be verified."),
    ),
  ]);
  const allTokens = rows.flatMap((r) => r.positions.flatMap((p) => p.tokens));
  const priced = allTokens.length
    ? await (options.prices ?? walletPrices)(
        client,
        network,
        block,
        allTokens.map((t) => ({
          address: (same(t.address, zeroAddress)
            ? networks[network].wrappedNative
            : t.address) as Address,
          decimals: t.decimals,
        })),
      ).catch(() => new Map<string, number>())
    : new Map<string, number>();
  const value = (amount: number | null, price: number | null) =>
    amount === 0
      ? 0
      : amount === null || price === null
        ? null
        : amount * price;
  const sum = (values: (number | null)[]) =>
    values.some((v) => v === null)
      ? null
      : values.reduce<number>((s, v) => s + v!, 0);
  for (const r of rows) {
    for (const p of r.positions) {
      for (const t of p.tokens) {
        t.priceUsd =
          priced.get(
            (same(t.address, zeroAddress)
              ? networks[network].wrappedNative
              : t.address
            ).toLowerCase(),
          ) ?? null;
        t.valueUsd = value(t.balance, t.priceUsd);
        t.feesUsd = value(t.fees, t.priceUsd);
      }
      p.liquidityUsd = sum(p.tokens.map((t) => t.valueUsd));
      p.feesUsd = sum(p.tokens.map((t) => t.feesUsd));
      p.netValueUsd = sum([p.liquidityUsd, p.feesUsd]);
      if (p.netValueUsd === null)
        fail(
          r.version,
          "Some liquidity or accrued fees have unavailable USD valuations. Unknown values are excluded from the wallet total.",
        );
    }
    if (r.status === "error" && r.positions.length) r.status = "partial";
    r.positions.sort(
      (a, b) =>
        (b.netValueUsd ?? -1) - (a.netValueUsd ?? -1) ||
        a.id.localeCompare(b.id),
    );
  }
  return rows;
}
