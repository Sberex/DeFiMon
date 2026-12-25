import { createV2FactoryDiscovery } from '../server/uniswap/v2-discovery';
import { expect, it, vi } from "vitest";
import {
  sqrtRatioAtTick,
  liquidityAmounts,
  accruedFees,
  insideGrowth,
  unpackTicks,
  sub256,
} from "../server/uniswap/math";
import { readUniswap } from "../server/uniswap/reader";
import { uniswapDeployments } from "../server/uniswap/deployments";
import { uniswapTotals } from "../src/uniswap";
import { discoverUniswap } from "../server/uniswap/discovery";
import { callFromMulticall } from "./fixtures/lean-multicall";
import type { ChainClient } from "../server/rpc";
import { zeroAddress } from "viem";
const d = uniswapDeployments.ethereum!,
  wallet = ("0x" + "1".repeat(40)) as `0x${string}`,
  a = ("0x" + "2".repeat(40)) as `0x${string}`,
  b = ("0x" + "3".repeat(40)) as `0x${string}`,
  pair = ("0x" + "4".repeat(40)) as `0x${string}`,
  pool = "0x" + "5".repeat(40),
  Q128 = 1n << 128n,
  Q96 = 1n << 96n;
it("uses exact canonical tick boundaries and computes both sides in, below and above range", () => {
  expect(sqrtRatioAtTick(0)).toBe(Q96);
  expect(sqrtRatioAtTick(-887272)).toBe(4295128739n);
  expect(sqrtRatioAtTick(887272)).toBe(
    1461446703485210103287273052203988822378723970342n,
  );
  const l = 10n ** 18n,
    [x, y] = liquidityAmounts(l, Q96, -100, 100);
  expect(x).toBe(4987272070749096n);
  expect(y).toBe(x);
  const below = liquidityAmounts(l, sqrtRatioAtTick(-200), -100, 100),
    above = liquidityAmounts(l, sqrtRatioAtTick(200), -100, 100);
  expect(below[0]).toBeGreaterThan(x);
  expect(below[1]).toBe(0n);
  expect(above[0]).toBe(0n);
  expect(above[1]).toBeGreaterThan(y);
  expect(() => sqrtRatioAtTick(887273)).toThrow();
  expect(() => liquidityAmounts(l, Q96, 1, 1)).toThrow();
});
it("accounts for fee growth on either side of a range and uint256 wraparound", () => {
  expect(insideGrowth(10n, 2n, 3n, 0, -100, 100)).toBe(5n);
  expect(insideGrowth(10n, 7n, 3n, -200, -100, 100)).toBe(4n);
  expect(insideGrowth(10n, 2n, 8n, 200, -100, 100)).toBe(6n);
  expect(accruedFees(10n, Q128 * 3n, Q128, 5n)).toBe(25n);
  expect(sub256(1n, (1n << 256n) - 1n)).toBe(2n);
  const packed =
    (BigInt.asUintN(24, -120n) << 8n) | (240n << 32n) | (1n << 200n);
  expect(unpackTicks(packed)).toEqual([-120, 240]);
});
function fixture(
  options: {
    badOwner?: boolean;
    failV4Fees?: boolean;
    zeroV3?: boolean;
    failV3?: boolean;
    missingPrice?: boolean;
    v4Count?: bigint;
  } = {},
) {
  const blocks: bigint[] = [];
  const readContract = vi.fn(async (c: any): Promise<any> => {
    blocks.push(c.blockNumber);
    const f = c.functionName;
    if (f === "factory") return d.factory;
    if (f === "getPair") return pair;
    if (f === "getPool") return pool;
    if (f === "totalSupply") return 100n;
    if (f === "getReserves") return [10000n, 20000n, 0];
    if (f === "token0") return a;
    if (f === "token1") return b;
    if (f === "balanceOf")
      return c.address === pair
        ? 10n
        : c.address === d.v4Manager
          ? (options.v4Count ?? 1n)
          : 1n;
    if (f === "tokenOfOwnerByIndex") return 42n;
    if (f === "ownerOf") return options.badOwner ? a : wallet;
    if (f === "symbol") return c.address === a ? "USDC" : "WETH";
    if (f === "decimals") return 6;
    if (f === "positions") {
      if (options.failV3) throw Error("private rpc credential");
      return [
        0n,
        zeroAddress,
        a,
        b,
        3000,
        -100,
        100,
        options.zeroV3 ? 0n : 1000000n,
        0n,
        0n,
        5n,
        7n,
      ];
    }
    if (f === "slot0") return [Q96, 0, 0, 0, 0, 0, true];
    if (f === "feeGrowthGlobal0X128" || f === "feeGrowthGlobal1X128")
      return Q128;
    if (f === "ticks") return [0n, 0n, 0n, 0n, 0n, 0n, 0, false];
    if (f === "poolManager") return d.poolManager;
    if (f === "getPoolAndPositionInfo")
      return [
        {
          currency0: a,
          currency1: b,
          fee: 3000,
          tickSpacing: 60,
          hooks: zeroAddress,
        },
        (BigInt.asUintN(24, -100n) << 8n) | (100n << 32n),
      ];
    if (f === "getSlot0") return [Q96, 0, 0, 3000];
    if (f === "getPositionInfo") return [1000000n, 0n, 0n];
    if (f === "getFeeGrowthInside") {
      if (options.failV4Fees) throw Error("private rpc credential");
      return [Q128, Q128 * 2n];
    }
    throw Error("Unexpected call " + f);
  });
  const client = {
    readContract,
    multicall: async ({ contracts, blockNumber }: any) =>
      Promise.all(
        contracts.map(async (c: any) => ({
          status: "success",
          result: await readContract({ ...c, blockNumber }),
        })),
      ),
  } as any;
  client.call = callFromMulticall(client);
  const discover = vi.fn(async () => ({
    v2: [pair],
    v4: [99n],
    v2Complete: true,
    v4Complete: true,
  }));
  const prices = vi.fn(
    async () =>
      new Map(
        options.missingPrice
          ? [[a, 1]]
          : [
              [a, 1],
              [b, 2],
            ],
      ),
  );
  return {
    client,
    discover,
    prices,
    blocks,
    readContract,
    publicTransfers:
      async function* () {} as typeof import("../server/uniswap/transfers").publicNftCandidates,
  };
}
it("reads all three versions at one block, verifies identities, separates principal/fees and values them once", async () => {
  const f = fixture(),
    r = await readUniswap(f.client, wallet, 123n, "ethereum", f);
  expect(r.map((x) => x.status)).toEqual(["ok", "ok", "ok"]);
  expect(r.map((x) => x.positions.length)).toEqual([1, 1, 1]);
  expect(r[0].receiptTokens).toEqual([pair]);
  expect(r[0].positions[0]).toMatchObject({
    liquidityUsd: 0.005,
    feesUsd: 0,
    netValueUsd: 0.005,
  });
  expect(r[1].positions[0].tokens[0]).toMatchObject({
    balance: 0.004987,
    fees: 1.000005,
  });
  expect(r[2].positions[0].tokens[1]).toMatchObject({
    balance: 0.004987,
    fees: 2,
  });
  expect(f.blocks.every((b) => b === 123n)).toBe(true);
  expect(uniswapTotals(r).valueUsd).toBeCloseTo(
    r.flatMap((x) => x.positions).reduce((s, p) => s + p.netValueUsd!, 0),
  );
  expect(r[2].positions[0].url).toBe(
    "https://app.uniswap.org/positions/v4/ethereum/99",
  );
});
it('recovers v2 holdings from the canonical factory when the ownership index is unavailable', async () => {
  const f = fixture(), base = f.client.multicall;
  f.discover = vi.fn(async () => ({ v2: [], v4: [99n], v2Complete: false, v4Complete: true }));
  (f as any).discoverV2Fallback = createV2FactoryDiscovery({ list: async () => ({ version: 1, updatedAt: new Date().toISOString(), minimumLiquidityUsd: 1000, networks: { ethereum: { factory: uniswapDeployments.ethereum!.factory, block: '100', totalPairs: 400000, pricedPairs: 1, pairs: [pair] } } }) });
  const results = await readUniswap(f.client, wallet, 123n, 'ethereum', f);
  expect(results[0]).toMatchObject({ status: 'ok', receiptTokens: [pair] });
  expect(results[0].positions[0].netValueUsd).toBe(.005);
  expect(results[0].coverage).toContain('1 Uniswap v2 pairs with at least $1,000 liquidity (of 400000 factory pairs)');
  expect(results[0].message).toBeUndefined();
});
it("keeps fees on a zero-liquidity v3 NFT and never counts an NFT owned by someone else", async () => {
  const f = fixture({ zeroV3: true }),
    r = await readUniswap(f.client, wallet, 123n, "ethereum", f);
  expect(r[1].positions[0]).toMatchObject({
    liquidity: "0",
    liquidityUsd: 0,
    feesUsd: 0.000019,
  });
  const other = fixture({ badOwner: true }),
    rejected = await readUniswap(other.client, wallet, 123n, "ethereum", other);
  expect(rejected[1].positions).toHaveLength(0);
  expect(rejected[2].positions).toHaveLength(0);
  expect(rejected[1].status).toBe("error");
  expect(rejected[2].status).toBe("error");
});
it("retains principal when fees are unreadable, with unknown full value rather than zero fees", async () => {
  const f = fixture({ failV4Fees: true }),
    r = await readUniswap(f.client, wallet, 123n, "ethereum", f),
    p = r[2].positions[0];
  expect(p.liquidityUsd).toBeGreaterThan(0);
  expect(p.feesUsd).toBeNull();
  expect(p.netValueUsd).toBeNull();
  expect(r[2].status).toBe("partial");
  expect(JSON.stringify(r)).not.toContain("private rpc");
});
it("marks missing prices, incomplete NFT discovery, and failed v3 reads independently", async () => {
  const f = fixture({ failV3: true, missingPrice: true, v4Count: 2n }),
    r = await readUniswap(f.client, wallet, 123n, "ethereum", f);
  expect(r[0].positions[0].netValueUsd).toBeNull();
  expect(r[0].status).toBe("partial");
  expect(r[1].status).toBe("error");
  expect(r[2].status).toBe("partial");
  expect(uniswapTotals(r)).toMatchObject({ partial: true, valueUsd: 0 });
});
it("returns no synthetic deployment for unsupported chains", async () => {
  const f = fixture();
  expect(await readUniswap(f.client, wallet, 123n, "hyperevm", f)).toEqual([]);
  expect(f.readContract).not.toHaveBeenCalled();
});
it("paginates public ownership hints, filters NFT manager by address and deduplicates IDs", async () => {
  const fetcher = vi.fn(async (input: any) => {
    const u = new URL(input);
    const nfts = u.pathname.endsWith("/nft"),
      second = u.searchParams.has("next");
    return new Response(
      JSON.stringify({
        items: nfts
          ? [
              { token: { address_hash: d.v4Manager }, id: "99" },
              { token: { address_hash: a }, id: "77" },
            ]
          : [{ token: { address_hash: pair, symbol: "UNI-V2" } }],
        next_page_params: second ? null : { next: "1" },
      }),
    );
  });
  const hints = await discoverUniswap(
    wallet,
    "ethereum",
    true,
    fetcher as any,
    undefined,
  );
  expect(hints).toEqual({
    v2: [pair],
    v4: [99n],
    v2Complete: true,
    v4Complete: true,
  });
  expect(fetcher).toHaveBeenCalledTimes(4);
});
it("preserves failed ownership discovery as incomplete rather than an empty verified wallet", async () => {
  const hints = await discoverUniswap(
    wallet,
    "ethereum",
    true,
    async () => {
      throw Error("secret");
    },
    undefined,
  );
  expect(hints.v2Complete).toBe(false);
  expect(hints.v4Complete).toBe(false);
});

it("does not mistake provider failures for a verified absence of v2 LP tokens", async () => {
  const f = fixture();
  f.client.multicall = async () =>
    [
      {
        status: "failure",
        error: Object.assign(Error("private endpoint"), {
          name: "HttpRequestError",
        }),
      },
    ] as any;
  const result = await readUniswap(f.client, wallet, 123n, "ethereum", f);
  expect(result[0].status).toBe("error");
  expect(result[0].message).toContain("could not be verified");
  expect(JSON.stringify(result)).not.toContain("private endpoint");
});

it("rejects a look-alike LP pair that is not registered by the official factory", async () => {
  const f = fixture(),
    original = f.client.readContract;
  f.client.readContract = (async (c: any) =>
    c.functionName === "getPair"
      ? zeroAddress
      : original(c)) as typeof original;
  const result = await readUniswap(f.client, wallet, 123n, "ethereum", f);
  expect(result[0].positions).toEqual([]);
  expect(result[0].receiptTokens).toEqual([]);
  expect(result[0].status).toBe("error");
});

it("falls back to the independent NFT index when Alchemy returns a stale empty list", async () => {
  const { createNftHintCache } = await import("../server/uniswap/nft-hints");
  const fetcher = vi.fn(async (input: any, init?: any) => {
    const u = new URL(input);
    if (init?.method === "POST")
      return new Response(JSON.stringify({ result: { tokenBalances: [] } }));
    if (u.hostname.includes("alchemy"))
      return new Response(JSON.stringify({ ownedNfts: [] }));
    return new Response(
      JSON.stringify({
        items: [{ token: { address_hash: d.v4Manager }, id: "99" }],
        next_page_params: null,
      }),
    );
  });
  const hints = await discoverUniswap(
    wallet,
    "ethereum",
    true,
    fetcher as any,
    "https://eth-mainnet.g.alchemy.com/v2/test-key",
    1n,
    createNftHintCache(),
  );
  expect(hints.v4).toEqual([99n]);
  expect(hints.v4Complete).toBe(true);
  expect(
    fetcher.mock.calls.some(([url]) =>
      String(url).includes("eth.blockscout.com"),
    ),
  ).toBe(true);
});

it("retries temporary NFT index failures and reuses only identities after an index outage", async () => {
  const { createNftHintCache } = await import("../server/uniswap/nft-hints");
  const cache = createNftHintCache();
  cache.remember("ethereum", wallet, [99n]);
  let nftCalls = 0;
  const fetcher = vi.fn(async (input: any) => {
    const u = new URL(input);
    if (u.pathname.endsWith("/tokens"))
      return new Response(
        JSON.stringify({ items: [], next_page_params: null }),
      );
    if (++nftCalls === 1) return new Response("", { status: 503 });
    return new Response(
      JSON.stringify({
        items: [{ token: { address_hash: d.v4Manager }, id: "100" }],
        next_page_params: null,
      }),
    );
  });
  const recovered = await discoverUniswap(
    wallet,
    "ethereum",
    true,
    fetcher as any,
    undefined,
    2n,
    cache,
  );
  expect(nftCalls).toBe(2);
  expect(recovered.v4).toEqual([100n, 99n]);
  expect(recovered.v4Complete).toBe(false);
  const failed = await discoverUniswap(
    wallet,
    "ethereum",
    true,
    async () => {
      throw Error("index unavailable");
    },
    undefined,
    1n,
    cache,
  );
  expect(failed.v4).toEqual([99n]);
  expect(failed.v4Complete).toBe(false);
});

it("re-verifies remembered NFT ownership and balances at every new snapshot", async () => {
  const { uniswapNftHints } = await import("../server/uniswap/nft-hints");
  const f = fixture();
  await readUniswap(f.client, wallet, 123n, "ethereum", f);
  expect(uniswapNftHints.get("ethereum", wallet)).toEqual([99n]);
  const hints = await discoverUniswap(
    wallet,
    "ethereum",
    true,
    async () => {
      throw Error("outage");
    },
    undefined,
    1n,
  );
  const changed = fixture({ badOwner: true });
  changed.discover.mockResolvedValue(hints);
  const result = await readUniswap(
    changed.client,
    wallet,
    124n,
    "ethereum",
    changed,
  );
  expect(result[2].positions).toEqual([]);
  expect(result[2].status).toBe("error");
  expect(changed.blocks.every((b) => b === 124n)).toBe(true);
});

it("bounds and expires remembered NFT identities, isolated by chain and wallet", async () => {
  const { createNftHintCache } = await import("../server/uniswap/nft-hints");
  let now = 0;
  const cache = createNftHintCache(() => now);
  cache.remember("ethereum", wallet, [99n]);
  expect(cache.get("base", wallet)).toEqual([]);
  expect(cache.get("ethereum", wallet.toUpperCase())).toEqual([99n]);
  const copy = cache.get("ethereum", wallet);
  copy.push(100n);
  expect(cache.get("ethereum", wallet)).toEqual([99n]);
  now = 3600001;
  expect(cache.get("ethereum", wallet)).toEqual([]);
  for (let i = 0; i < 201; i++)
    cache.remember("ethereum", "wallet" + i, [BigInt(i)]);
  expect(cache.get("ethereum", "wallet0")).toEqual([]);
  expect(cache.get("ethereum", "wallet200")).toEqual([200n]);
});

it("recovers v4 ownership from RPC transfer history when NFT APIs miss the wallet", async () => {
  const f = fixture();
  f.discover.mockResolvedValue({
    v2: [],
    v4: [],
    v2Complete: true,
    v4Complete: false,
  });
  const request = vi.fn(async () => ({
    transfers: [
      {
        category: "erc721",
        to: wallet,
        rawContract: { address: d.v4Manager },
        blockNum: "0x70",
        erc721TokenId: "0x63",
      },
    ],
  }));
  f.client.request = request as any;
  const result = await readUniswap(f.client, wallet, 123n, "ethereum", f);
  expect(result[2].status).toBe("ok");
  expect(result[2].positions[0].id).toBe("99");
  expect(result[2].positions[0].netValueUsd).toBeGreaterThan(0);
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      method: "alchemy_getAssetTransfers",
      params: [
        expect.objectContaining({
          toBlock: "0x7b",
          toAddress: wallet,
          contractAddresses: [d.v4Manager],
        }),
      ],
    }),
  );
});

it("rejects foreign or future NFT transfer records and does not fabricate empty holdings", async () => {
  for (const override of [
    { to: a },
    { rawContract: { address: a } },
    { blockNum: "0x80" },
  ]) {
    const f = fixture();
    f.discover.mockResolvedValue({
      v2: [],
      v4: [],
      v2Complete: true,
      v4Complete: false,
    });
    f.client.request = vi.fn(async () => ({
      transfers: [
        {
          category: "erc721",
          to: wallet,
          rawContract: { address: d.v4Manager },
          blockNum: "0x70",
          erc721TokenId: "0x63",
          ...override,
        },
      ],
    })) as any;
    const result = await readUniswap(f.client, wallet, 123n, "ethereum", f);
    expect(result[2].positions).toEqual([]);
    expect(result[2].status).toBe("error");
    expect(result[2].message).toContain("verified 0 of 1");
  }
});

it("recovers through public Transfer history when ordinary RPC has no enhanced NFT API", async () => {
  const f = fixture();
  f.discover.mockResolvedValue({
    v2: [],
    v4: [],
    v2Complete: true,
    v4Complete: false,
  });
  f.publicTransfers = async function* (network, account, manager, block) {
    expect(network).toBe("ethereum");
    expect(account).toBe(wallet);
    expect(manager).toBe(d.v4Manager);
    expect(block).toBe(123n);
    yield [99n];
  };
  const result = await readUniswap(f.client, wallet, 123n, "ethereum", f);
  expect(result[2].status).toBe("ok");
  expect(result[2].positions[0].id).toBe("99");
});

it("verifies public NFT log identity, recipient and block instead of trusting an explorer result", async () => {
  const { v4ExplorerCandidates } = await import("../server/uniswap/transfers");
  const log = {
    address: d.v4Manager,
    blockNumber: "0x70",
    data: "0x",
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      "0x" + "0".repeat(64),
      "0x" + wallet.slice(2).padStart(64, "0"),
      "0x" + 99n.toString(16).padStart(64, "0"),
    ],
  };
  const fetcher = vi.fn(
    async () => new Response(JSON.stringify({ status: "1", result: [log] })),
  );
  const ids = [];
  for await (const page of v4ExplorerCandidates(
    "ethereum",
    wallet,
    d.v4Manager,
    123n,
    fetcher as any,
  ))
    ids.push(...page);
  expect(ids).toEqual([99n]);
  for (const bad of [
    { ...log, blockNumber: "0x80" },
    { ...log, address: a },
    {
      ...log,
      topics: [...log.topics.slice(0, 2), "0x" + "0".repeat(64), log.topics[3]],
    },
  ]) {
    const read = async () => {
      for await (const _page of v4ExplorerCandidates(
        "ethereum",
        wallet,
        d.v4Manager,
        123n,
        async () =>
          new Response(JSON.stringify({ status: "1", result: [bad] })),
      )) {
      }
    };
    await expect(read()).rejects.toThrow(
      "Unverified public NFT transfer identity",
    );
  }
});

it("takes position numbers from Merkl's payments when no index lists the NFTs", async () => {
  const { publicNftCandidates } = await import("../server/uniswap/transfers");
  const reasons = ["UNISWAP_V4_0x" + "7".repeat(64) + "_649630", "636182_14487461181767304055", "4577553", "0x" + "5".repeat(64), "0"];
  const asked: string[] = [];
  const fetcher = (async (url: string | URL) => {
    asked.push(String(url));
    return String(url).startsWith("https://api.merkl.xyz/")
      ? Response.json([{ rewards: [{ breakdowns: reasons.map((reason) => ({ reason })) }] }])
      : new Response("default backend", { status: 404 });
  }) as typeof fetch;
  const ids = [];
  for await (const page of publicNftCandidates("monad", wallet, d.v4Manager, 123n, fetcher)) ids.push(...page);
  expect(ids).toEqual([4577553n, 649630n, 636182n]);
  expect(asked.at(-1)).toBe(`https://api.merkl.xyz/v4/users/${wallet}/rewards?chainId=143`);
  await expect(async () => {
    for await (const _page of publicNftCandidates("monad", wallet, d.v4Manager, 123n, (async () => new Response("", { status: 500 })) as unknown as typeof fetch)) {
    }
  }).rejects.toThrow("Merkl did not answer");
});

it("checks Oku Plasma V3 only and includes liquidity and fees once", async () => {
  const f = fixture();
  const rows = await readUniswap(f.client, wallet, 123n, "plasma", f);
  expect(rows.map(r => r.version)).toEqual([3]);
  expect(f.discover).not.toHaveBeenCalled();
  expect(f.readContract).toHaveBeenCalledWith(expect.objectContaining({
    functionName: 'getPool', address: '0xcb2436774c3e191c85056d248ef4260ce5f27a9d',
  }));
  const p = rows[0].positions[0];
  expect(p.manager).toBe('0x743e03cceb4af2efa3cc76838f6e8b50b63f184c');
  expect(p.url).toBe('https://defi.oku.trade/uniswap/liquidity/plasma/' + pool);
  expect(p.feesUsd).toBeGreaterThan(0);
  expect(uniswapTotals(rows).valueUsd).toBe(p.liquidityUsd! + p.feesUsd!);
});
