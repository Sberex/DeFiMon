import { uniswapNftHints } from "./nft-hints.js";
import { isAddress, type Address } from "viem";
import type { NetworkId } from "../../src/types.js";
import { networks } from "../networks.js";
import { alchemyNow } from "../nodes.js";
import { uniswapDeployments } from "./deployments.js";
export interface UniswapHints {
  v2: Address[];
  v4: bigint[];
  v2Complete: boolean;
  v4Complete: boolean;
}
const address = (value: unknown): value is Address =>
  typeof value === "string" && isAddress(value, { strict: false });
async function json(url: URL, fetcher: typeof fetch) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let r: Response;
    try {
      r = await fetcher(url, {
        signal: AbortSignal.timeout(12000),
        headers: { Accept: "application/json" },
        redirect: "error",
      });
    } catch (error) {
      if (attempt === 0) continue;
      throw error;
    }
    if (!r.ok) {
      if (attempt === 0 && (r.status === 429 || r.status >= 500)) continue;
      throw Error("Uniswap ownership index unavailable");
    }
    const text = await r.text();
    if (text.length > 4000000) throw Error("Ownership response too large");
    return JSON.parse(text);
  }
  throw Error("Uniswap ownership index unavailable");
}
/** Indexers provide candidates only; adapters verify factory, owner and balances at the snapshot block. */
export async function discoverUniswap(
  wallet: Address,
  network: NetworkId,
  needV4: boolean,
  fetcher: typeof fetch = fetch,
  rpcUrl = process.env[networks[network].rpcVariable],
  expectedV4Count?: bigint,
  hintCache = uniswapNftHints,
): Promise<UniswapHints> {
  const deployment = uniswapDeployments[network];
  const result: UniswapHints = {
    v2: [],
    v4: [],
    v2Complete: false,
    v4Complete: !needV4,
  };
  if (!deployment) return result;
  const lp = new Set<Address>(),
    nfts = new Set<bigint>();
  let alchemy: URL | undefined;
  try {
    const u = new URL(alchemyNow(rpcUrl) ?? "");
    if (
      /(^|\.)g\.alchemy\.com$/.test(u.hostname) &&
      /^\/v2\/[A-Za-z0-9_-]+$/.test(u.pathname)
    )
      alchemy = u;
  } catch {}
  await Promise.all([
    (async () => {
      if (alchemy) {
        try {
          let pageKey: string | undefined;
          for (let page = 0; page < 20; page++) {
            const r = await fetcher(alchemy, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "alchemy_getTokenBalances",
                params: [wallet, "erc20", ...(pageKey ? [{ pageKey }] : [])],
              }),
              signal: AbortSignal.timeout(12000),
              redirect: "error",
            });
            if (!r.ok) throw Error();
            const text = await r.text();
            if (text.length > 4000000) throw Error();
            const data = JSON.parse(text).result;
            if (!Array.isArray(data?.tokenBalances)) throw Error();
            for (const row of data.tokenBalances) {
              if (
                !address(row.contractAddress) ||
                row.error ||
                typeof row.tokenBalance !== "string" ||
                !/^0x[\da-f]+$/i.test(row.tokenBalance)
              )
                throw Error();
              if (BigInt(row.tokenBalance) > 0n)
                lp.add(row.contractAddress.toLowerCase() as Address);
            }
            if (!data.pageKey) {
              result.v2Complete = true;
              return;
            }
            if (typeof data.pageKey !== "string" || data.pageKey === pageKey)
              throw Error();
            pageKey = data.pageKey;
          }
        } catch {
          /* A public ownership index remains independent of a dedicated provider. */
        }
      }
      if (!deployment.indexer) return;
      try {
        let params: Record<string, string> = { type: "ERC-20" };
        for (let page = 0; page < 20; page++) {
          const u = new URL(
            `/api/v2/addresses/${wallet}/tokens`,
            deployment.indexer,
          );
          u.search = new URLSearchParams(params).toString();
          const data = await json(u, fetcher);
          if (!Array.isArray(data.items)) throw Error();
          for (const row of data.items) {
            if (!address(row.token?.address_hash)) throw Error();
            if (row.token.symbol === "UNI-V2")
              lp.add(row.token.address_hash.toLowerCase() as Address);
          }
          if (!data.next_page_params) {
            result.v2Complete = true;
            return;
          }
          params = { ...data.next_page_params, type: "ERC-20" };
        }
      } catch {
        /* Missing discovery stays explicitly partial. */
      }
    })(),
    (async () => {
      if (!needV4) return;
      const complete = (ids: Set<bigint>) =>
        expectedV4Count === undefined || BigInt(ids.size) === expectedV4Count;
      if (alchemy) {
        try {
          let pageKey: string | undefined;
          const freshIds = new Set<bigint>();
          for (let page = 0; page < 20; page++) {
            const u = new URL(alchemy);
            u.pathname =
              alchemy.pathname.replace("/v2/", "/nft/v3/") + "/getNFTsForOwner";
            u.search = new URLSearchParams({
              owner: wallet,
              "contractAddresses[]": deployment.v4Manager,
              withMetadata: "false",
              pageSize: "100",
              ...(pageKey ? { pageKey } : {}),
            }).toString();
            const data = await json(u, fetcher);
            if (!Array.isArray(data.ownedNfts)) throw Error();
            for (const row of data.ownedNfts) {
              if (
                !address(row.contract?.address) ||
                row.contract.address.toLowerCase() !==
                  deployment.v4Manager.toLowerCase() ||
                !/^\d+$/.test(row.tokenId)
              )
                throw Error();
              nfts.add(BigInt(row.tokenId));
              freshIds.add(BigInt(row.tokenId));
            }
            if (!data.pageKey) {
              if (complete(freshIds)) {
                result.v4Complete = true;
                return;
              }
              break; // A successful HTTP response can still be stale; try the independent index.
            }
            if (typeof data.pageKey !== "string" || data.pageKey === pageKey)
              throw Error();
            pageKey = data.pageKey;
          }
        } catch {
          /* Use the independent public NFT index if available. */
        }
      }
      if (!deployment.indexer) return;
      try {
        let params: Record<string, string> = { type: "ERC-721" };
        const freshIds = new Set<bigint>();
        for (let page = 0; page < 20; page++) {
          const u = new URL(
            `/api/v2/addresses/${wallet}/nft`,
            deployment.indexer,
          );
          u.search = new URLSearchParams(params).toString();
          const data = await json(u, fetcher);
          if (!Array.isArray(data.items)) throw Error();
          for (const row of data.items) {
            if (!address(row.token?.address_hash) || !/^\d+$/.test(row.id))
              throw Error();
            if (
              row.token.address_hash.toLowerCase() ===
              deployment.v4Manager.toLowerCase()
            ) {
              nfts.add(BigInt(row.id));
              freshIds.add(BigInt(row.id));
            }
          }
          if (!data.next_page_params) {
            result.v4Complete = complete(freshIds);
            return;
          }
          params = { ...data.next_page_params, type: "ERC-721" };
        }
      } catch {
        /* On-chain NFT count reconciliation is still required by the adapter. */
      }
    })(),
  ]);
  result.v2 = [...lp];
  // Fresh IDs go first if the adapter's per-wallet limit is reached. Remembered
  // IDs never carry cached ownership, liquidity, prices or fees.
  result.v4 = needV4
    ? [...new Set([...nfts, ...hintCache.get(network, wallet)])]
    : [];
  return result;
}
