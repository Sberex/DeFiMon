# Morpho discovery on Avalanche

## Cause

Avalanche C-Chain RPC was healthy and the configured Morpho Blue contract had deployed code. Morpho's GraphQL service nevertheless returned HTTP 200 with `unsupported chainId "43114"`. All eight holdings/associated-vault query families therefore failed. Changing `AVALANCHE_RPC_URL` alone could not fix the lookup.

## Native reader

Wallet Overview now discovers Avalanche Morpho positions directly from the configured Blue contract and official Vault V2 factory. Other networks retain their existing discovery path; injected discovery callbacks still work.

- Blue: `0x895383274303AA19fe978AFB4Ac55C7f094f982C`, deployment block **75313888**, native receipt `0xe1f4324c9f39198d94d7b6349d88417da0ea84ef9bef59a081a2afa54cf9e8a1`.
- Vault V2 factory: `0xf7b1d9e43BAeA3705f2B303693766ACbcfec6A55`, deployment block **75315994**, native receipt `0x846d14297390ea29fd39f0588eb557bb9d4f20a2c99ea7bfb84b4213abd380b0`.
- Event definitions follow the official Morpho Blue and Vault V2 factory interfaces. The V2 creation event indexes owner, asset **and vault address**.

Historical RPC logs enumerate creation events through the lookup block. If the RPC rejects the historical range, the paginated public Routescan Avalanche log index supplies event identities. Emitter, event signature, block range, log identity and event encoding are validated. Malformed, repeated, incomplete or failed pages remain unavailable, never a verified empty result.

Every market ID is recomputed from its encoded parameters and checked against `idToMarketParams` on the official core. Current supply shares, borrow shares and collateral identify held markets. The core's zero-token initialization market is excluded from ERC20 holdings. Each vault must pass `isVaultV2` on the official factory. Its current shares, owner, curator and underlying asset are checked at the pinned block. Current owner/curator vaults remain discoverable even with zero personal shares; original factory ownership is not trusted as a current role.

Only event identities are cached in memory. Incremental scans overlap 64 blocks and replace that portion of the identity history. Wallet balances, roles and prices are always read again. Current prices use the existing reporting price sources, with configured Chainlink priority; existing Morpho accrual, APR and liquidation calculations remain unchanged. No transactions are submitted.

Coverage explicitly covers the configured Blue deployment and official Vault V2 factory. There is no configured official V1 factory on Avalanche. Legacy Optimizers, third-party factories and linked accounts remain outside this scope. Failed balance/role/metadata checks retain partial status, and failed event discovery explains historical RPC/Routescan access instead of blaming the GraphQL service.

## Configuration

The existing server setting remains `AVALANCHE_RPC_URL`. Its default is `https://api.avax.network/ext/bc/C/rpc`. The default provider was tested successfully for current state; large historical log ranges were rejected, and the verified public-index fallback completed the catalog. A provider supporting historical `eth_getLogs` can supply the catalog without the fallback. Blocked RPC or index access remains visible as incomplete coverage.

## Validation

- **1,027 unit tests passed**, including eleven new native discovery tests: held positions, zero-share owner vaults, current role changes, index fallback, malformed/future/wrong-emitter/truncated history, native identity mismatches, repeated state reads, wrong-chain/missing-code rejection and adapter integration without GraphQL.
- TypeScript/config checks and production build passed.
- Live Avalanche check for `0xB47c72BE8a2968Dec42D3b9d8c6f464224605bFD`: block **102928080**, `status: ok`, `balanceDiscoveryComplete: true`, no direct held positions or associated vault roles within the stated scope. The creation catalog contained three Blue events (including initialization) and twelve V2 vault events. No cached balances were used, and no Cookbook/history/test-case writes were invoked.
