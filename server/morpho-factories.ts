import { getAddress, isAddress, type Address } from "viem";
// morpho-org/sdks@139ecfe925f61b48b3f06c0eb9add6e5bc6717c4, packages/morpho-ts/src/addresses.ts.
export const morphoV2Factories: Readonly<Record<number, Address>> = {
  // docs.morpho.org/get-started/resources/addresses/, Avalanche VaultV2Factory.
  43114: "0xf7b1d9e43BAeA3705f2B303693766ACbcfec6A55",
  1: "0xA1D94F746dEfa1928926b84fB2596c06926C0405",
  42161: "0x6b46fa3cc9EBF8aB230aBAc664E37F2966Bf7971",
  8453: "0x4501125508079A99ebBebCE205DeC9593C2b5857",
  5042: "0x3b0eefaBfa22ec7CF2c73877ac16e78D76749f12",
  143: "0x8B2F922162FBb60A6a072cC784A2E4168fB0bb0c",
  // morpho-org/sdks@f9e59dd, RobinhoodMainnet vaultV2Factory.
  4663: "0x0FBad98595b0186dA120E41f77C102beb49f803c",
  // morpho-org/sdks@1d8e389, HyperliquidMainnet vaultV2Factory.
  999: "0xD7217E5687FF1071356C780b5fe4803D9D967da7",
};
/** New VaultV2Factory metadata exposes its chain, not its contract address.
 * The reader must still verify isVaultV2(vault) on the resolved factory. */
export function morphoVaultFactory(
  value: unknown,
  version: 1 | 2,
  chainId: number,
): Address {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Missing Morpho factory");
  const factory = value as { address?: unknown; chain?: { id?: unknown } };
  if (factory.chain !== undefined && factory.chain?.id !== chainId)
    throw Error("Wrong factory chain");
  if (factory.address !== undefined) {
    if (
      typeof factory.address !== "string" ||
      !isAddress(factory.address, { strict: false }) ||
      /^0x0{40}$/i.test(factory.address)
    )
      throw Error("Invalid Morpho factory");
    return getAddress(factory.address.toLowerCase());
  }
  if (
    version !== 2 ||
    factory.chain?.id !== chainId ||
    !morphoV2Factories[chainId]
  )
    throw Error("Unverified Morpho factory");
  return morphoV2Factories[chainId];
}
