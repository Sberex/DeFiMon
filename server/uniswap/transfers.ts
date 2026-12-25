import settings from "../../config/config.json" with { type: "json" };
import { isAddress, toHex, type Address } from "viem";
import type { NetworkId } from "../../src/types.js";
import { networks } from "../networks.js";
import type { ChainClient } from "../rpc.js";
/** Enhanced RPC history supplies candidates only. The native NFT count and ownerOf prove completeness. */
export async function* v4TransferCandidates(
  client: ChainClient,
  wallet: Address,
  manager: Address,
  block: bigint,
) {
  let pageKey: string | undefined;
  for (let page = 0; page < 10; page++) {
    const response: unknown = await client.request({
      method: "alchemy_getAssetTransfers" as any,
      params: [
        {
          fromBlock: "0x0",
          toBlock: toHex(block),
          toAddress: wallet,
          contractAddresses: [manager],
          category: ["erc721"],
          withMetadata: false,
          excludeZeroValue: false,
          maxCount: "0x3e8",
          order: "desc",
          ...(pageKey ? { pageKey } : {}),
        },
      ] as any,
    });
    const data = response as { transfers?: unknown[]; pageKey?: unknown };
    if (!data || !Array.isArray(data.transfers) || data.transfers.length > 1000)
      throw Error("NFT transfer index unavailable");
    const ids = new Set<bigint>();
    for (const raw of data.transfers) {
      const r = raw as {
        category?: string;
        to?: string;
        rawContract?: { address?: string };
        blockNum?: string;
        erc721TokenId?: string;
        tokenId?: string;
      };
      const tokenId = r.erc721TokenId ?? r.tokenId;
      if (
        r.category !== "erc721" ||
        !r.to ||
        r.to.toLowerCase() !== wallet.toLowerCase() ||
        !r.rawContract?.address ||
        !isAddress(r.rawContract.address, { strict: false }) ||
        r.rawContract.address.toLowerCase() !== manager.toLowerCase() ||
        typeof r.blockNum !== "string" ||
        !/^0x[\da-f]+$/i.test(r.blockNum) ||
        BigInt(r.blockNum) > block ||
        typeof tokenId !== "string" ||
        !/^(?:0x[\da-f]+|\d+)$/i.test(tokenId)
      )
        throw Error("Unverified NFT transfer identity");
      const id = BigInt(tokenId);
      if (id < 0n || id >= 1n << 256n) throw Error("Invalid NFT ID");
      ids.add(id);
    }
    yield [...ids];
    if (!data.pageKey) return;
    if (
      typeof data.pageKey !== "string" ||
      data.pageKey.length > 2000 ||
      pageKey === data.pageKey
    )
      throw Error("Invalid NFT transfer cursor");
    pageKey = data.pageKey;
  }
}

/** Public indexed Transfer logs also work with ordinary RPC endpoints that have no enhanced APIs. */
export async function* v4ExplorerCandidates(
  network: NetworkId,
  wallet: Address,
  manager: Address,
  block: bigint,
  fetcher: typeof fetch = fetch,
) {
  const { uniswapDeployments } = await import("./deployments.js");
  const deployment = uniswapDeployments[network];
  const base = deployment?.indexer;
  if (!base && !deployment?.logsApi) return;
  const topic =
    "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const recipient = "0x" + wallet.slice(2).toLowerCase().padStart(64, "0");
  for (let page = 1; page <= 10; page++) {
    const url = deployment?.logsApi ? new URL(deployment.logsApi) : new URL("/api", base);
    url.search = new URLSearchParams({
      module: "logs",
      action: "getLogs",
      address: manager,
      fromBlock: "0",
      toBlock: String(block),
      topic0: topic,
      topic2: recipient,
      topic0_2_opr: "and",
      page: String(page),
      offset: "1000",
    }).toString();
    const response = await fetcher(url, {
      signal: AbortSignal.timeout(12000),
      headers: { Accept: "application/json" },
      redirect: "error",
    });
    if (!response.ok) throw Error("Public NFT transfer history unavailable");
    const text = await response.text();
    if (text.length > 3000000) throw Error("NFT transfer history too large");
    const data = JSON.parse(text);
    if (
      !["0", "1"].includes(data.status) ||
      !Array.isArray(data.result) ||
      data.result.length > 1000
    )
      throw Error("Invalid public NFT transfer history");
    const ids = new Set<bigint>();
    for (const row of data.result) {
      if (
        typeof row.address !== "string" ||
        row.address.toLowerCase() !== manager.toLowerCase() ||
        row.removed === true ||
        !Array.isArray(row.topics) ||
        row.topics.length !== 4 ||
        row.topics.some(
          (t: unknown) => typeof t !== "string" || !/^0x[\da-f]{64}$/i.test(t),
        ) ||
        row.topics[0].toLowerCase() !== topic ||
        row.topics[2].toLowerCase() !== recipient ||
        typeof row.blockNumber !== "string" ||
        !/^0x[\da-f]+$/i.test(row.blockNumber) ||
        BigInt(row.blockNumber) > block ||
        row.data !== "0x"
      )
        throw Error("Unverified public NFT transfer identity");
      ids.add(BigInt(row.topics[3]));
    }
    yield [...ids];
    if (data.result.length < 1000) return;
  }
}

/** Merkl writes the number of a rewarded position NFT into the reason of each payment, so it knows positions that no index lists. */
export async function* merklNftCandidates(
  network: NetworkId,
  wallet: Address,
  fetcher: typeof fetch = fetch,
) {
  const response = await fetcher(
    `https://api.merkl.xyz/v4/users/${wallet}/rewards?chainId=${networks[network].id}`,
    {
      signal: AbortSignal.timeout(settings.merkl.timeoutSeconds * 1000),
      headers: { Accept: "application/json" },
      redirect: "error",
    },
  );
  if (!response.ok) throw Error("Merkl did not answer");
  const data = await response.json();
  if (!Array.isArray(data)) throw Error("Invalid Merkl answer");
  const ids = new Set<bigint>();
  for (const { reason } of data.flatMap((x) => x?.rewards ?? []).flatMap((r) => r?.breakdowns ?? []))
    // Position numbers are short. The longer numbers in a reason name something else.
    for (const part of String(reason).split("_"))
      if (/^[1-9]\d{0,11}$/.test(part)) ids.add(BigInt(part));
  if (ids.size) yield [...ids].sort((a, b) => (a < b ? 1 : -1)).slice(0, 500);
}

/** The indexes that need no key, one after the other. The caller stops as soon as every NFT is found. */
export async function* publicNftCandidates(
  network: NetworkId,
  wallet: Address,
  manager: Address,
  block: bigint,
  fetcher: typeof fetch = fetch,
) {
  try {
    yield* v4ExplorerCandidates(network, wallet, manager, block, fetcher);
  } catch {
    /* The next one may know. The count of the contract decides whether anything is missing. */
  }
  yield* merklNftCandidates(network, wallet, fetcher);
}
