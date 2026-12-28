# Rysk Finance in DeFiMon

Wallet overview and Risk assessment show direct V12 short options on Ethereum and HyperEVM. Use **Position details** to inspect a series, the owner, a payment receipt and the two possible exercise outcomes. The dashboard never requests a wallet signature. Options do not enter lending health factors, stablecoin exposure, liquidation scenarios, Cookbook or leverage searches.

## Scope and evidence

The [official addresses](https://docs.rysk.finance/resources/important-contracts.md) identify the operator, MarginPool and MMarket. The [deployment manifest](../../server/rysk/deployments.ts) records proxy addresses, dependencies, observed implementation addresses, runtime code hashes, operator creation heights and validation blocks. [ABI declarations](../../server/rysk/abis.ts) define the selectors and indexed fields used by viem. Read the verified code at these implementation addresses.

| Network | First supported snapshot | Operator | Controller | ControllerLogic |
|---|---:|---|---|---|
| Ethereum | 26,672,912 | [source](https://etherscan.io/address/0xeedb88400b1b14380192b217aa226004705863d0#code) | [source](https://etherscan.io/address/0x4f918d0eb04bdcf47122180a536edae8e37b6e35#code) | [source](https://etherscan.io/address/0x5fac977c9d05f2fe556ea3ed8364a4360439adcb#code) |
| HyperEVM | 54,420,555 | [source](https://hyperevmscan.io/address/0x19f1e31395d6bea34bb8ace81b5d7861aa8b1c76#code) | [source](https://hyperevmscan.io/address/0x50ccab84450bcbd9a52e30556d12a516f2faf9fc#code) | [source](https://hyperevmscan.io/address/0xeb2c85f517cb1eb86a9a3162fa5c43d0865b4cc6#code) |

Each read checks the configured chain, operator implementation slot, proxy getters and AddressBook at the wallet block. The diagnostic also verifies all manifest code hashes. Use archive-capable ETHEREUM_RPC_URL and HYPEREVM_RPC_URL providers that honor historical block numbers. A changed implementation requires a fresh review. Disable each network independently under `rysk` in [config.json](../../config/config.json).

## Reproduce a check

```sh
npm run check:rysk -- ethereum 0x7a9573D86c0C0A8f75BBA886Ed3292907ffE795b
npm run check:rysk -- hyperevm 0x3943Ab5EB6a7eF2b306a9C0b46C9571473904184
```

A failed deployment check or incomplete native enumeration exits nonzero. Missing prices can produce partial valuation even with full native coverage. The following observations on 20 December 2026 are reproducible from [receipt excerpts](../../tests/fixtures/rysk-receipts.json). Current positions will change.

| Chain and wallet | Block and evidence | Raw quantities and result |
|---|---|---|
| Ethereum 0x7a9573…795b | [26,672,566](https://etherscan.io/tx/0x847a7dce3c9cd7ad3b81426690079f7ab375b70b71051f9d63cca6638cc1809c) | Vault 2, 10000000 short units = 0.1 WBTC put, strike 40,000 USDC. Locked 4000000000 = 4,000 USDC. Received 13084928 = 13.084928 USDC. |
| Same wallet | [26,304,539](https://etherscan.io/tx/0x55b9c935a664c5850b3c7f6a5473f0b85abbc4d17e343f910d5576126f2b8ee1) | Vault 1 cleared, 10000000 = 0.1 WBTC returned. |
| Ethereum 0xD2E24E97503AF3A85F0C7117376e15C4dCD1cc28 | [26,672,493](https://etherscan.io/tx/0xe3f8b52ed14b4acde6690f7ef1ee3d20979ad65cae5f56a9006f4cbed5d6516e) | Vault 20, 2050000000 = 2,050 USDC collateral. Older receipts incomplete. |
| HyperEVM 0x3943Ab…4184 | [54,418,345](https://hyperevmscan.io/tx/0x60ebb1bbe99710e35f9aca3a6516a405bc4daaf61b611caf5dc096ef2d663f97) | Vault 3, 50000000 = 0.5 UETH put. Locked 700000000 = 700 USDC. Received 20292612 = 20.292612 USDC. |
| Same wallet | [54,216,189](https://hyperevmscan.io/tx/0xb97fdd0195df7b71b63d3cdc2bc9196b9a70d8c6f6f8c1154d8ec8f822dac7e2) | Vault 1 cleared, 665000000 = 665 USDC returned. |
| HyperEVM 0x07188478c7B3E7CE94a45Eb6dCFdC366D0700Aa8 | [54,415,236](https://hyperevmscan.io/tx/0x0071886d28901f0458f6b6d88fb92343941c796e5b4fbc714c240a7814f63517) | Vault 22, 1400000000 = 14 calls, 14000000000000000000 = 14 UETH locked. Received 129360000 = 129.36 USDC. Older receipts incomplete. |

Both networks returned zero native vaults for 0x000000000000000000000000000000000000dead. Rysk's connected account interface was not independently compared. Production alert delivery and latency percentiles remain unverified.

## Discovery and accounting

The owner counter enumerates vault IDs. Type 2 physical vaults must match the series, collateral and factory. Quantity uses eight decimals, strike uses eight decimals in the actual quote currency, and transfers use token decimals. The reader scans up to 128 most recent vaults, looking up opening receipts for the newest eight by default. It explicitly reports incomplete checks. The ten-second deadline protects the rest of the portfolio. Only a verified zero counter establishes no positions. There is no background index or persistent balance cache.

Opening timestamps narrow indexed event searches. Premium attribution requires one owner opening, collateral deposit, matching short mint to the operator and a unique MMarket transfer to the seller. An option is settled when its vault is empty after expiry: the contract holds nothing for it any more, so its net value is zero. The payout is shown only with the owner's settlement event and matching transfers. For wallets with history on, each verified opening transaction (hash, block, opening time and verified entry prices) and settlement transaction is saved in private wallet history; later checks re-verify those receipts instead of searching logs, and fall back to the search if it no longer verifies. On Ethereum, a failed or empty receipt search is retried once on ETHEREUM_LOGS_RPC_URL (default rpc.mevblocker.io), because some paid providers cap eth_getLogs ranges. The settlement receipt is searched first in about 100 blocks around expiry plus one hour, then in the exact block that emptied the vault (found by reading past vault state), and last over the whole range, which most providers refuse. An unsuccessful or slow search leaves only the payout unverified; the option stays settled. A vault that is empty before expiry is unresolved until the option expires. Mixed collateral and exercise proceeds can occur in a single final settlement. No assumption of partial assignment is made from market prices or pooled redemptions.

Gross value uses actual outstanding collateral and Wallet overview prices. **Net value is the intrinsic outcome** (decided on 21 December 2026), counted once in the portfolio total:

| Option | Reference price vs strike | Net value |
|---|---|---|
| Put | at or above strike | Locked collateral × collateral price (e.g. 4,000 USDC) |
| Put | below strike | Quantity × underlying price (e.g. 0.1 WBTC × WBTC price), plus any collateral above quantity × strike |
| Call | at or below strike | Locked underlying × underlying price |
| Call | above strike | Quantity × strike × strike-asset price, plus any locked underlying above quantity |

The reference price is spot before expiry and the finalized Rysk expiry oracle price once it is posted; delivered assets are valued at spot. Time value is not included, so an out-of-the-money short shows no liability before expiry. Non-standard collateral or a missing price leaves net value unavailable. Settled positions are zero because proceeds are already in the wallet. Payments already received are wallet cash flows.

**Premium APR** = Premium ÷ Collateral × 31,536,000 (seconds in a 365-day year) ÷ (Expiry − Deal time). It uses verified historical Chainlink prices at opening, or token amounts directly when premium and collateral are the same token (e.g. USDC puts). HyperEVM uses a matching configured asset on Ethereum and a reference block at or up to 11 seconds before opening. Missing prices leave premiums in token units. Derivatives do not increase monthly lending income. Older snapshots without Rysk have unknown coverage.

## Shares of Rysk's vaults

A vault sells options with the money of many people. [Accumulator](https://app.rysk.finance/accumulator/) buys a coin at a fixed price when somebody asks for it, and earns a premium for that promise. Rysk Premium has ten public pools of the same kind that outside managers run.

**Net value = your shares × what one share holds now + deposits that wait + money ready to collect.**

What one share holds is the vault's free and locked coins, divided by all shares, as if its options ended now. This is the same rule as for options you sold yourself, so the worth of the time that is left is not in it.

| Where shares can be | Read with |
| --- | --- |
| In the wallet | `balanceOf` |
| Not collected yet, which is normal: nobody has to collect them | `getRedeemableShares` |
| On their way out, until the vault has paid | `withdrawalReceipts` |

- **Everything comes from the contracts.** Rysk does not learn which wallet is checked. A wallet without a share costs one request on each network.
- **The options must explain the locked money.** DeFiMon reads the last ten rounds of options of a vault and adds up what they lock. If that differs from the vault's own number by more than 0.1%, the value is shown as unknown. The limits are `rysk.vaultRounds` and `rysk.vaultDifferencePercent` in `config/config.json`, the switch is `rysk.vaults`.
- **Result.** Shares that were never collected still have their receipt, so the result counts from the day they were made: 100,000 USDC of 30 November 2026 were 104,710.51 USDC on 25 December. For other shares it is one share now against one share 30 days ago, or 14, 7 or 1 in a young vault, at today's prices.
- **Possible loss.** The sold put is in Risk assessment with the wallet's part. Up to the agreed price a fall costs nothing.
- **The price Rysk shows** is set on Fridays. DeFiMon shows it with its date and never counts it.
- **Checked** on 25 December 2026 with five public wallets (42 to 46 of the [test wallets](derivatives-specification.md#test-wallets)). All shares of the vault add up to its supply, and its four kinds of free money add up to its USDC.
- **Not covered.** The case that a round ends below its price is known only from the contract's preview. Test pools of Rysk itself are left out. History shows today's value and no earlier months.

The code is `server/shares/rysk.ts`, `src/shares.ts` and `src/Shares.tsx`. The list of vaults is in `config/protocols/rysk.json`.

## Monitoring and exclusions

Enable alerts in the option details. Scheduled checks use saved position IDs and private Google Drive state with the existing Telegram delivery workflow. A shared Telegram destination is required. Preferences include proximity (zero disables it) and overdue hours. Default expiry reminders are 48, 24 and 2 hours. Crossings use a hysteresis band. Two consecutive observations confirm outages and recoveries. Scheduling is best effort.

Legacy Arbitrum, long options, market-maker inventory, linked accounts, trading, points, option time value and modeled marks, full historical upgrade indexing and options P&L are outside current coverage.
