import { isAddress, toHex, type Address } from "viem";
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
