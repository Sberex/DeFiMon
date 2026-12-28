# Token registry for wallet discovery and recommendations

Edit **token-matches.json** to add tokens to wallet discovery and define cross-network recommendation matches. Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Arc, Monad, Avalanche, HyperEVM (`hyperevm`, Hyperliquid), Robinhood Chain (`robinhood`), Polygon (`polygon`) and Optimism (`optimism`) are the current dashboard networks; the file can also store contracts on other registered EVM mainnets, such as Linea.


**One list for every coin (owner's rule, 2026-12-22).** Every coin DeFiMon treats as an asset is in **token-matches.json** or, for Pendle parts, in `analysis/pendle-assets.json`. No other coin list may exist in the code; `tests/asset-registry.test.ts` fails when a coin is named in the code but missing from both. Tokens that only stand for a position in a supported protocol (Aave aTokens, Fluid fTokens, Morpho vault shares and similar) are exempt.

The former built-in wallet list (`server/deployments/wallet-tokens.ts`) was merged into this file on 2026-12-22, together with coins of live lending markets that were in neither file. It came from Uniswap/default-token-list@fc629302df08c20aa5ca368212b5e416b2299e27 (`src/tokens/{mainnet,arbitrum}.json`, GPL-3.0, license in `token-matches.uniswap.LICENSE`), the Aave address books (bgd-labs/aave-address-book@266429e and @6383163), Fluid vault underlyings (@404d73f) and the Morpho SDK (@1d8e389, @c9d13f2). `analysis/asset-registry-review-2026-12-22.json` records every added contract with its evidence and every skipped coin with the reason.


## Categories

Each group keeps the original flat network/address format and adds optional **`_category`** metadata:

- **`Stablecoin`**: the underlying stable asset, such as USDC, USDT, DAI, USDe, GHO, USDS or USDai.
- **`Savings stablecoin`**: a yield-bearing savings asset, such as sUSDai, sUSDS, sDAI or sUSDe.
- **`Other`**: all other tokens, including USTC as confirmed by the user after its loss of peg. This is the default for older groups without `_category`.

Stablecoin and savings labels appear in Wallet tokens. Categories are never treated as addresses or cross-chain matches. They do not imply a $1 price or guaranteed yield. Supplied Savings stablecoin assets request a verified 30-day intrinsic rate; that separately identified component enters Supply APR and NPL when available. Missing history makes the affected interest unknown, rather than zero. Balances retain actual market-price checks. USDY, Venus vBUSD and Gate GUSD are marked Savings stablecoin, while Aegis YUSD, Electronic eUSD, Falcon USDf and USDD remain Stablecoin, per user confirmation. Gate GUSD and Gemini GUSD have different identities despite sharing a ticker; `GUSD#3306` is Gemini's Stablecoin.

## Pegs

An optional **`_issuer`** names the company or protocol behind a coin, and **`_backing`** what stands behind it: `cash`, `treasuries`, `fund`, `credit` (loans to companies), `crypto-loans`, `hedged-trades`, `defi`, `reserve`, `commodity` or `algorithmic`. They were taken from the Pharos catalogue named in `token-matches.pharos.json`, and by hand for wrapped BTC and ETH. **`_crashFallPercent`** is how far a stable coin fell in crypto's worst month. All three are used only for “What could you lose?”; `config/risk-rates.json` holds the measured chances, refreshed monthly by `npm run refresh:risk-rates`.

An optional **`_peg`** field names the asset whose value a group tracks one-to-one. Accepted values are `"BTC"`, `"Savings BTC"`, `"ETH"` and `"Savings ETH"`. It is a label: it never acts as a contract match and never sets a price, so balances are still valued from verified oracles.

`"_follows"` names the coin whose price a wrapped or staked coin follows where `_peg` does not say it: WHYPE and kHYPE follow HYPE. It joins such coins in "What your wallet really bets on". For the coins named in `riskLevels.alsoPegged` (`config.json`) it also gives a loan within them the pegged risk limits, while past prices of all its coins are known.

`"_peg": "BTC"` is set on wrapped, bridged and liquid-staked BTC tokens that redeem 1:1 for BTC: WBTC, cbBTC, cirBTC (Circle), kBTC (Kraken), BGBTC (Bitget), tBTC (Threshold), uniBTC (Bedrock) and avBTC (Avant). Tokens were identified by their configured contracts and recorded source names, not by ticker. `"_peg": "Savings BTC"` is set, per the owner's decision, on yield-bearing BTC vault shares whose price rises against BTC, so they are never treated as exactly 1 BTC: savBTC, avBTCx, mHyperBTC, aHyperBTC, Ultra_BTC, v-wmtWBTC, yoBTC, xSolvBTC (Solv), eBTC (Ether.fi) and pumpBTC (PumpBTC). The last three were checked on chain on 2026-12-13 (symbol and decimals: xSolvBTC 18, eBTC 8, pumpBTC 8): xSolvBTC on Ethereum, Arbitrum, Base, BNB Chain, Avalanche and Monad (Chainlink CCIP token directory); eBTC at one address on Ethereum, Arbitrum and Base (ether.fi docs); pumpBTC on Ethereum, Arbitrum and Base (one address), BNB Chain and Avalanche (PumpBTC Key Address page). None of the three has a contract on Plasma or Arc. LBTC (Lombard) moved from `BTC` to `Savings BTC` on 2026-12-13 at the owner's request: Lombard's ratio of BTC per LBTC rises as staking yield accrues (StakedLBTCOracle `getRate()` on Ethereum `0x1De9fcfeDF3E51266c188ee422fbA1c7860DA0eF`). Its intrinsic APR uses Chainlink's LBTC / BTC Exchange Rate feed on Base `0xBf4892f41c753c5E1b03e8a7B425bd2679a6C224` (18 decimals, daily updates, readable history since at least March 2026); Ethereum has no Chainlink LBTC exchange-rate feed, and the LBTC / BTC feeds in `_priceOracles` are market prices, not the redemption ratio. On 2026-12-13 the rate was 1.005539 → 1.007283 over 30 days, about 2.11% APR (Lombard's own oracle on Ethereum gave about 1.8% over a similar window). Pendle PT-LBTC inherits Savings BTC. On BNB Chain the Ethereum pumpBTC address holds a different token (mBTCB), so it is not used there. Ether.fi eBTC is a different token from Echo's untagged EBTC on Monad. BTCUSD (a USD stablecoin), BTCP, BTCMT and the BITCOIN meme token are not BTC-pegged. The tag was removed (on-chain check, 2026-12-12, per the owner's decision) from both wsBTCD contracts, which live Morpho oracles value at about $0.79 (0.0000165 WBTC), and from Echo's eBTC on Monad (10 decimals), for which no reliable price confirms a BTC peg.

`"_peg": "ETH"` is set, per the owner's decision (2026-12-13), on tokens that track ETH one-to-one: ETH (Binance-Peg and other bridged ETH, plus native ETH on zkSync), WETH, OETH and superOETHb (Origin, rebasing), avETH (Avant) and stETH (Lido, rebasing). stETH is registered on Ethereum `0xae7ab96520de3a18e5e111b5eaab095312d7fe84` and as Lido's rebasable bridged stETH on OP Mainnet `0x76a50b8c7349ccddb7578c6627e79b5d99d24138`, Unichain `0x81f2508aac59757ef7425ddc9717ab5c2aa0a84f` and Soneium `0x0ce031aed457c870d74914ecaa7971dd3176cdaf` (Lido deployed-contracts page; each read on chain on 2026-12-13: Liquid staked Ether 2.0, stETH, 18 decimals). CoinGecko lists only the Ethereum contract. stETH is valued with Chainlink STETH / USD on Ethereum; its staking yield arrives as balance rebases, so no intrinsic APR is added. `"_peg": "Savings ETH"` is set, per the owner's decision (2026-12-13), on yield-bearing ETH tokens and vault shares whose price rises against ETH, so they are never treated as exactly 1 ETH: wstETH (Lido), weETH (ether.fi), rETH (Rocket Pool), rswETH (Swell), cbETH (Coinbase), LsETH (Liquid Collective), pufETH (Puffer), osETH (StakeWise), savETH and avETHx (Avant), wsuperOETHb (Origin), yoETH, bsdETH, tETH (Treehouse), agETH (Kelp, group `AGETH`) and mRe7ETH (Midas, group `MRE7ETH`). Added on 2026-12-13 at the owner's request, with addresses from CoinGecko contract listings (Stader's own page for ETHx lists only Ethereum; the Arbitrum ETHx address comes from the Aave onboarding proposal) and each contract's name, symbol and 18 decimals read on chain except Blast (no public RPC reachable): frxETH (`ETH`; Ethereum, Arbitrum, Optimism, BNB Chain, Polygon, Polygon zkEVM, Linea, Fantom, Moonbeam), and as `Savings ETH` sfrxETH (Ethereum, Arbitrum, Optimism, BNB Chain, Polygon, Fraxtal, Fantom, Moonbeam), ezETH (Renzo; Ethereum plus one address on Arbitrum, Base, BNB Chain, Linea, Mode, Blast, Fraxtal, Ink, Unichain), rsETH (Kelp; 21 networks), mETH (Mantle; Ethereum, Mantle), wBETH (Binance; Ethereum, BNB Chain) and ETHx (Stader; Ethereum, Arbitrum). ezETH, rsETH, mETH and ETHx are valued with Ethereum Chainlink X / ETH feeds × ETH / USD (rates 1.086–1.104 ETH on 2026-12-13). frxETH, sfrxETH and wBETH have no Ethereum Chainlink feed, so no `_priceOracles` were added for them. Savings ETH groups with an `_intrinsicOracles` entry are savings assets: their past-month intrinsic APR, (rate now ÷ rate 30 days ago − 1) × 365 ÷ 30, is added to supply APR and wallet income exactly like Savings BTC. Sources (checked 2026-12-13, all rates in ETH or a 1:1 ETH token): Chainlink exchange-rate feeds for weETH (weETH / eETH, Base), rETH (Base), cbETH (Base), LsETH (Ethereum), rsETH (Ethereum), rswETH, osETH, ezETH, ETHx and savETH (savETH / avETH) on Arbitrum; ERC-4626 redemption for pufETH and sfrxETH (Ethereum), yoETH and wsuperOETHb (Base), and agETH (rsETH redemption × rsETH / ETH Exchange Rate, Ethereum); Avant's price storage on Ethereum for avETHx. osETH's Arbitrum contract `0xf7d4e7273e5015c96728a6b02f31c505ee184603` (Staked ETH, osETH, 18 decimals, read on chain) was added so its Arbitrum feed matches a configured token. Arbitrum sources need a historical-state (archive) `ARBITRUM_RPC_URL`. No source is configured for wstETH (Lido's staking APR is used instead), mETH and wBETH (rates come from protocol contracts the reader does not support), tETH (Chainlink publishes only tETH / wstETH), mRe7ETH (Optimism only) and bsdETH (a token basket without a published rate). On 2026-12-13 the owner also added HyperEVM groups: UBTC (`BTC`) and UETH (`ETH`), Unit-bridged tokens valued with HyperEVM Chainlink UBTC / USD and UETH / USD; cmETH (Mantle Restaked ETH, `Savings ETH`, one address on Ethereum, Mantle and HyperEVM, no rate source yet); and USR, kHYPE, wstHYPE and beHYPE as `Other` (see [HyperEVM support](../docs/hyperevm-support.md)). ETH:GWETHQ, exaETH, hETH and dETH are untagged until their identity is confirmed; ETHFI, SWELL, ETHDYDX and the USD vaults ETH:GUSDTQ / ETH:GUSDCQ are not ETH-pegged.

Added on 2026-12-22 with the merged wallet list: **WBTC.e** (Bitcoin through the Avalanche bridge, `BTC`), **wrsETH** (Kelp's wrapped rsETH on Base, Avalanche and Plasma, `Savings ETH`, no 30-day rate source yet, so its yield stays unknown) and **ynETHx** (YieldNest, `Savings ETH`, read from its vault's WETH per share). **msETH** (Metronome) has no peg label because it traded about 12% below ETH. USDC.e on Arbitrum and USDC.e on Avalanche are separate groups: they come from two different bridges.

## CoinMarketCap snapshot

The 2026-11-16 import checked **exactly CoinMarketCap ranks 1–1000 by market capitalization**, then retained **801 ranked assets** with verified nonzero 20-byte EVM mainnet contract addresses. It does not pretend that all 1,000 ranked assets are EVM tokens. Native-only assets, non-EVM addresses, testnets and unverifiable chain metadata are excluded from the import. Pre-existing manual groups and their exact addresses were preserved. The original import produced **809 groups and 2,044 contracts across 120 EVM chain keys**, including explicit savings examples that are not necessarily in CMC's circulating-cap ranking.

**token-matches.sources.json** records the ranking, CMC IDs, ranks, source links, categories, excluded platforms and supplemental sources. Contract platforms are checked against public EVM chain lists, CoinGecko platform chain IDs and the installed viem chain definitions. Requested savings examples absent from the ranked selection use clearly identified CoinGecko records; their identity is never inferred from the ticker. Multiple assets with the same symbol use a `#CMC_ID` suffix. If a source has multiple distinct contracts on the same chain, the importer keeps separate variant groups instead of silently equating wrappers. The normal import does not request an API key.

To import a new snapshot deliberately (requires the project's Node dependencies and Python 3):

```sh
python3 scripts/import-cmc-tokens.py --refresh
```

The importer fetches public CMC listing/detail records with five bounded workers and retries, validates all 1,000 records before writing the config, and preserves existing addresses. Cache files stay in the system temporary directory (or `--cache-dir PATH`), outside the repository. Without `--refresh`, the same cached snapshot can be reprocessed. Review the JSON diff and uncertain categories before committing; updated ranks or platforms do not prove bridge safety or price parity. Existing entries are retained rather than automatically deleted when they leave the top 1,000. Refreshing the registry is an explicit maintenance command, never a wallet-request side effect or a CI build step.

Each named group contains contracts you want treated as the same asset for comparisons. These names are labels: the search matches the actual contract addresses. For example, the USDT group deliberately matches Ethereum USDT, Plasma USDT0 and Arbitrum USDT.

To add another token, copy this pattern into the JSON file, replacing the placeholder with the real contract address:

```json
"TOKEN_NAME": {
  "_category": "Other",
  "ethereum": "0x...",
  "arbitrum": "0x..."
}
```

Use a comma between groups. Use network keys from **evm-chains.json**, such as `ethereum`, `plasma`, `arbitrum`, `base`, `optimism`, `polygon` and `bsc`. Adding an address on another EVM chain stores that match; it does not add that chain to the dashboard or configure an RPC provider. Omit a network if you do not have a match there; do not enter a blank address. You can start with one network and add more later. Contract address capitalization does not matter. A contract on one network must appear in only one group.

Save the file, stop the website and run `npm start` again. Editing this file does not require rebuilding the website. If you also update website code from GitHub, run `npm run build` before starting it.

Both the supplied and borrowed tokens need a verified match on a destination network for a lending pair to be searched there. Supply-only recommendations need just the deposited token.

For a token whose source-network contract is already in this file, only its manual group is used. A missing network entry in that group stays missing; automatic discovery does not fill it in or change your choices.

For source contracts absent from this file, the server automatically looks up CoinGecko and, when configured, CoinMarketCap. It checks the exact original network and contract address, then reads the other platform contracts from that same asset record. Ticker names are never used to guess an identity. Conflicting records and automatic links that overlap a manual identity group are excluded; add the source contract to the appropriate manual group to confirm those cases. If discovery is unavailable, original-network recommendations still work.

The **Token matching** details in Recommendations show manual/automatic status, discovered contract addresses, provider record links and lookup problems. Automatic results stay in memory for one hour (failed lookups retry after one minute) and never write to this file. The first twenty unlisted tokens are looked up per request, with two workers and a twenty-second scheduling budget; unprocessed tokens remain available on their original network.

CoinGecko uses its public API by default. Optional server `.env` settings are:

```dotenv
# Enables CoinMarketCap's official contract-address lookup:
COINMARKETCAP_API_KEY=your_coinmarketcap_api_key
# Optional CoinGecko Demo key for the public API:
COINGECKO_API_KEY=your_coingecko_demo_key
# Or a CoinGecko Pro key, which selects the Pro API:
COINGECKO_PRO_API_KEY=your_coingecko_pro_key
```

Use the API key for the service, not a wallet private key. Leave unused settings empty. CoinMarketCap keys are obtained from https://pro.coinmarketcap.com/; CoinGecko keys from https://www.coingecko.com/en/api. Restart the website after changing `.env`. Keys remain on the server and are not sent to the browser or printed in diagnostics. Provider plans and rate limits can affect access.

The website host must be able to reach `api.coingecko.com` (or `pro-api.coingecko.com` for a Pro key) and `pro-api.coinmarketcap.com` when CoinMarketCap is enabled. No cloud environment settings are changed automatically.

To diagnose an unlisted token without sending a wallet address or printing credentials, run:

```sh
npm run diagnose:token-matches -- ethereum 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2
```


Wallet discovery merges the configured contracts for each supported network with the existing supported token roster, removes duplicate contracts, and reads balances at the displayed block. Only nonzero ERC-20 balances are listed. Config entries take precedence for roster labels; symbols and decimals are still read from the token contract. Existing receipt-token exclusions and USD pricing checks remain in place. Adding a match does not establish bridge availability or a guaranteed one-to-one conversion.

User-requested additions after that snapshot include **reUSD**, classified as **Savings stablecoin**. Its Ethereum, Arbitrum, Base, Ink, BNB Smart Chain (`bsc`) and Avalanche addresses come from [CoinGecko’s Re Protocol reUSD record](https://www.coingecko.com/en/coins/re-protocol-reusd). Solana is excluded from this EVM file, and no Plasma address is guessed. The current group/contract/category counts and source evidence are saved in **token-matches.sources.json**.

## Savings-token oracle sources

**token-matches.json** keeps optional **`_intrinsicOracles`** metadata inside each token group. It is an ordered list of sources. Each declares `network` (oracle chain), `address` (oracle contract), `token` (that chain's canonical asset in the same group), `kind` (`chainlink`, `erc4626` or `staked-share`), and a `label`. `staked-share` asks a staked coin's own contract how much of the coin behind it one share stands for; `read` names the function: `getPooledAvaxByShares` for sAVAX, `convertToTokens` for asBNB, and `getAssetPrice` for a coin whose issuer keeps a price book of its own (OUSG). `underlyingOracle` adds the growth of the coin behind it, as slisBNB behind asBNB. A coin of the category Other with a source counts its growth like a savings coin: staked ETH and BTC, kHYPE, wstHYPE, beHYPE, sAVAX, slisBNB, asBNB and OUSG. Chainlink sources may pin `description` and `decimals`; ERC-4626 sources must pin `underlying`. Names and tickers never select a source. The old separate `savings-oracles.json` file has been removed.

Example (the token can have balances on several chains while its oracle lives on Ethereum):

```json
"reUSD": {
  "_category": "Savings stablecoin",
  "ethereum": "0x5086bf358635b81d8c47c66d1c8b9e567db70c72",
  "_intrinsicOracles": [
    {
      "network": "ethereum",
      "kind": "chainlink",
      "address": "0x72B5760cFBE437DD01409f44055fDfB8f8121B46",
      "token": "0x5086bf358635b81d8c47c66d1c8b9e567db70c72",
      "description": "reUSD/USD exchange rate",
      "decimals": 18,
      "label": "reUSD/USD exchange-rate oracle"
    }
  ]
}
```

Sources are tried in listed order. Each must supply its own valid current and 30-day-old observations; prices from different sources are never combined. A source must match the token's configured network/address, and the token must be categorized Savings stablecoin for its income to be included. Metadata is excluded from token discovery and cross-chain address matches. `npm run check:config` validates it before building. sUSDai uses `"history": "rounds"` to preserve its archive-free Chainlink round lookup; other feeds use historical block reads. Both lending positions and wallet balances consume these same configured sources. mF-ONE uses the official Midas mF-ONE/USD NAV feed, distinct from its Unloop product's feed.

The reUSD source is the actual reUSD/USD adapter `0x72B5760cFBE437DD01409f44055fDfB8f8121B46`, verified through its Morpho market `0x4565ac05d38b19374ccbb04c17cca60ca9353cd41824f0803d0fc7704f60eaed` and the oracle's `BASE_FEED_1` reference. Its source is verified on Sourcify. sUSDS, sDAI and sUSDe use the canonical share contract's `convertToAssets` rate with the declared stable underlying, rather than a presumed $1 market price. sUSDai retains its existing uncapped Ethereum exchange-rate feed and historical-round reader.

For a newly classified asset without a configured source, the reader tries an attributable canonical ERC-4626 share rate, an Aave-referenced asset feed, or a direct single base feed of an actually held Morpho collateral market. Composite oracle/vault structures are not guessed. If no source or valid history can be verified, the intrinsic APR is explicitly unavailable. Additional adapters can be configured as reliable oracle data becomes available.

For the new archive-based sources, the server reads the current block and finds the last block at or before `current timestamp − 30 days`, verifies the next-block boundary, and reads the **same source** at both snapshots. It applies exactly `(current rate − old rate) × 365 / (30 × old rate)`. Units and identity must match, prices must be positive, and feeds must not be future-dated or more than three days stale at either snapshot. Negative growth remains negative. Quote results are deduplicated by group across networks, cached for five minutes, and failed reads retry after one minute. No wallet history or historical balance database is stored.

Historical contract reads require an archive-capable source-network provider. Optionally set **ETHEREUM_ARCHIVE_RPC_URL** (or another supported network's **..._ARCHIVE_RPC_URL**) on Render; otherwise the normal network provider is used. Keep provider keys in server environment settings. Never use a current oracle reading as the missing month-old value. Diagnose with:

```sh
npm run check:savings-apr -- reUSD ethereum
npm run check:savings-apr -- sUSDS ethereum
```

User-requested CoinGecko additions include **strUSD** ([Tori Staked trUSD](https://www.coingecko.com/en/coins/tori-staked-trusd)) on Ethereum and Monad, and **USD3** ([3Jane USD3](https://www.coingecko.com/en/coins/3jane-usd3)) on Ethereum. Both are classified **Savings stablecoin**: CoinGecko describes strUSD as accruing strategy performance through its trUSD exchange rate, and USD3 as a yield-bearing ERC-4626 senior-tranche token. Monad is stored as an EVM match only; it is not a dashboard network. The source records and current counts are retained in **token-matches.sources.json**.

**etrUSD** ([Tori Ecosystem Vault on CoinGecko](https://www.coingecko.com/en/coins/tori-ecosystem-vault)) is included on Ethereum and classified **Savings stablecoin** as requested. It represents vault shares redeemable for trUSD; the label does not imply a fixed USD peg. Its only CoinGecko-listed platform is Ethereum.


## CoinGecko top-2,000 supplement

The reviewed 2026-11-16 snapshot includes **1,524 ranked assets with eligible EVM contracts** and excludes 476 without eligible contracts. It added **832 groups and 1,876 addresses**, bringing the combined registry to **1,645 groups and 3,930 addresses across 153 EVM chain keys**. Ten address conflicts kept the existing mapping. The current categories are 125 Stablecoin, 57 Savings stablecoin and 1,463 Other.

The CoinGecko import checks exactly circulating market-cap ranks **1–2000**, then retains only nonzero 20-byte contract addresses on verified EVM mainnets. Assets that only exist on non-EVM networks or have no token contract are excluded. The import preserves every existing address and its capitalization, including CoinMarketCap addresses that disagree with CoinGecko. It can add a missing network to an identity matched by an exact contract. A shared ticker never establishes an identity; unrelated assets with the same symbol get a `#cg-COINGECKO_ID` suffix. Records that join multiple existing identities are recorded as conflicts and are not merged.

**token-matches.coingecko.sources.json** records all 2,000 ranked records, included/excluded platforms, added contracts and skipped conflicts. The original **token-matches.sources.json** retains the earlier CoinMarketCap ranking and source records; its current registry counts are updated separately. CoinGecko category decisions and user confirmations live in **coingecko-category-overrides.json**. Reviewed yield-bearing assets, including the user-confirmed USD/EUR investment funds, are classified Savings stablecoin. User-confirmed depegs are classified Other, including when their old stablecoin category needs correcting; their contract addresses remain unchanged. Stablecoin labels never assume a dollar peg, and non-USD stablecoins are classified against their reference currency.

To prepare a new import, use a fresh cache directory to obtain a new snapshot and review the classification decisions. The default command writes only a preview outside the repository:

```sh
python3 scripts/import-coingecko-tokens.py --cache-dir /tmp/defimon-cg2000
python3 scripts/import-coingecko-tokens.py --cache-dir /tmp/defimon-cg2000 --apply
```

The second command writes the reviewed config and provenance files only after the ranking, chains, address uniqueness and category decisions validate. It refuses to apply while category questions remain pending. API requests respect CoinGecko rate-limit retry intervals. Adding platforms to this registry does not enable extra dashboard networks: wallet discovery uses Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain and Arc.

The import conflict checks can be run with:

```sh
python3 -m unittest discover -s tests -p test_coingecko_import.py
```

**PST (PayFi Strategy Token)** on Ethereum is classified **Savings stablecoin**. Its `_intrinsicOracles` entry pins the uncapped Chainlink **PST-USDC Exchange Rate (Calculated)** feed [`0x4BE50bE32dB1510240d542f77c5B36Ca0D0965E6`](https://etherscan.io/address/0x4BE50bE32dB1510240d542f77c5B36Ca0D0965E6#readContract), with six decimals and historical round lookup. Fluid Vault 165's oracle `0x2e95050bb3F06fe0c83Ee6E3E08ed3972c5D9263` references the capped rate wrapper `0x7Be47fb0679366B9F0aD5ed383f84fE735E047C5`, whose `configData().rateSource_` identifies that feed. Intrinsic APR uses the underlying uncapped reference rate, so Fluid's liquidation caps do not become token earnings. The rate is **USDC per PST**; it does not establish a USD peg. The same configured rate enriches held PST collateral and wallet balances by exact chain/contract match. Check it with `npm run check:savings-apr -- PST ethereum`.

**MGLOBAL (mGLOBAL)** is classified **Savings stablecoin** for its existing Ethereum and Avalanche contracts. Its intrinsic source is the user-specified Ethereum Chainlink proxy [`0xe034De753a3d855B6daD1A4984de75a5c443E939`](https://etherscan.io/address/0xe034De753a3d855B6daD1A4984de75a5c443E939#readContract), verified against Aave Horizon's `mGLOBAL_ORACLE` and `mGLOBAL_UNDERLYING` address-book entries. The source pins eight decimals and the exact description `mGlobal NAV - Aave Llamaguard`; historical rounds provide the current and month-old NAV observations without an archive RPC. The same configured source supplies intrinsic APR for held collateral and wallet tokens. Existing contracts are unchanged. Diagnose with `npm run check:savings-apr -- MGLOBAL ethereum`; `npm run check:horizon -- 0xWalletAddress` also includes configured intrinsic yield in its monthly-interest output.

**scrvUSD (Savings crvUSD)** is classified **Savings stablecoin** on Ethereum at [`0x0655977feb2f289a4ab78af67bab0d17aab84367`](https://etherscan.io/address/0x0655977feb2f289a4ab78af67bab0d17aab84367). CoinGecko and Curve's official deployment aliases agree on this contract. The configured intrinsic price source is the canonical vault itself: `convertToAssets(10^decimals)` returns crvUSD per whole scrvUSD share. The reader verifies `asset()` against crvUSD `0xf939e0a03fb07f59a73314e73794be0e57ac1b4e` and checks share/underlying units at both historical blocks. This measures intrinsic redemption growth without assuming crvUSD equals $1 or using a capped liquidation price. Lending collateral and directly held wallet tokens use the same source automatically.

A live archive check on 2026-11-26 read **1.1107387223563252** crvUSD per scrvUSD at block **26285350** and **1.1160429730597246** at block **26500676**, exactly 30 days later, giving **5.8101017751%** simple annualized intrinsic APR. This is a dated validation result; the app recalculates the rate rather than fixing that percentage in configuration. Repeat with `npm run check:savings-apr -- scrvUSD ethereum`. An Ethereum archive provider is needed for historical redemption reads; the existing public fallback can be used when applicable. Sources: [CoinGecko](https://www.coingecko.com/en/coins/savings-crvusd), [Curve vault documentation](https://docs.curve.finance/developer/scrvusd/overview) and the evidence URLs inside the token's `_intrinsicOracles` entry.

### CoinMarketCap and CoinGecko review — 2026-12-22

A manual review of all 7,637 CoinMarketCap listings (primary source) and the CoinGecko top 3,996 added 81 coins and 41 more networks of listed coins (141 contracts). `analysis/cmc-coingecko-review-2026-12-22.json` holds the selection rules, the source record of every added contract and the reason for every skipped coin. Existing entries were not changed. A ticker that was already taken gets the CoinMarketCap ID as suffix (`FUN#38647`), or `#cg-<id>` for a coin that only CoinGecko lists.

Do not rerun `scripts/import-cmc-tokens.py` to repeat this review: it takes every top-1,000 coin without these checks and overwrites the categories of the groups it matches.

### Full CoinGecko review — 2026-12-23

The same review over every CoinGecko coin with a contract on a supported network (about 12,600) added 35 more coins, 15 networks of listed coins and BitGo's second WBTC contract on Avalanche (57 contracts). Rules, sources and skipped coins are in `analysis/coingecko-review-2026-12-23.json`. `WBTC` keeps the Avalanche contract that CoinMarketCap lists; `WBTC#cg-wrapped-bitcoin` holds the one that CoinGecko lists.

### Savings oracle audit — 2026-11-26

The missing-source audit covered **48 of 60 Savings stablecoin groups** and added **29 source entries for 27 tokens**. All 27 produced usable current/month-old quotes through the application reader during the live check. Existing contracts, categories and the 12 previously configured groups were preserved. The full per-token record, dated observations, provider references and reasons for the 21 unresolved groups are in [analysis/savings-oracle-audit.json](../analysis/savings-oracle-audit.json). “Unconfigured” means no suitable source was established in this audit, not proof that no oracle exists.

Preferred provider sources include Chainlink EURSAFO NAV and Base vyUSD exchange rate, and RedStone fundamental/NAV feeds for strUSD, etrUSD, nOPAL, nALPHA and EURSPKCC. Midas mTBILL/mAPOLLO/mROX/mRe7YIELD/mBASIS and Re Protocol reUSDe use attributable issuer NAV adapters. `kind: "chainlink"` identifies the AggregatorV3-compatible reader interface; it does not mean Chainlink publishes an issuer or RedStone feed. Raw NAV is preferred to capped liquidation prices, market-price discounts or reserves. The RedStone `USD3` feed did not establish the same uncapped NAV semantics as canonical redemption, and a same-ticker `YUSD` feed was not attributed to the configured YieldFi token; those tokens use their own canonical share conversions instead.

Canonical ERC-4626 sources cover the remaining verified share tokens, including USDC/USDT lending vaults, sFRXUSD, cUSDO, apyUSD, srUSDat, yoUSD and the YieldFi shares. Their exact underlying and both token decimal units are checked at both blocks. A zero verified change remains zero; losses remain negative. Rebasing tokens and distributing funds are not assigned dollar-peg or constant-$1 NAV feeds as a substitute for income. The attributable mM1-USD candidate remained stale beyond the existing three-day bound, so freshness rules were not loosened to fill it.

Aladdin's fxSAVE adapter `0x9dD65b6d956E31F4dc093372D975275986695827` exposes full USD `token.nav()` rather than only the fxSP-denominated share conversion. Its verified implementation deliberately returns zero round IDs and timestamps. It is explicitly configured with `computed: true`, `tokenGetter: "token"`, and `computedTimestamp: "none"`, pinned description/decimals, and an exact token match at both archive blocks. Only that explicit computed mode uses the queried block as the observation time; ordinary stored-feed freshness checks remain unchanged. InfiniFi's existing computed adapter keeps its block-timestamp mode. RedStone multi-feed historical observations and unphased Midas rounds use archive block reads; `getRoundData` availability alone is not taken as proof of attributable month-old round history.

## Settings in config.json

Every number that can be tuned is in `config.json`. JSON has no comments, so the line above each setting explains it, under the same name with `//` in front:

```json
{
  "// strategies": "Leveraged strategy search",
  "strategies": {
    "// healthFactor": "Health factor a suggested strategy is worked out for. Closer to 1 gives more APR and more risk",
    "healthFactor": 1.02
  }
}
```

The settings are in 8 categories:

| Category | What it holds | Groups |
|---|---|---|
| 1. Risk and warnings | How risk is judged, and when you are warned | `riskLevels`, `losses`, `exits`, `pooledLoans`, `coinBreaks`, `alerts` |
| 2. Lending, borrowing and strategies | What is searched, suggested and kept in Cookbook | `marketSearch`, `lending`, `loanRates`, `strategies`, `cookbook` |
| 3. Pools, options and exchanges | Positions outside ordinary lending | `liquidityPools`, `uniswap`, `rysk`, `hyperliquid`, `priceTouches` |
| 4. Prices and yields | Which prices and rates are trusted | `prices`, `savingsRates` |
| 5. History | Saved wallet checks, the monthly profit and loss, saved price forecasts | `walletHistory`, `manifest`, `predictionHistory` |
| 6. Simple view and plugins | Short answers on the website and in Claude and ChatGPT | `simpleView`, `plugins` |
| 7. Data sources | The services DeFiMon asks, and how often | `nodes`, `morpho`, `walletNames`, `dataRefresh` |
| 8. Server and tests | How much the server does at once, and which wallets are kept as test cases | `server`, `testCases` |

- Change the number and leave the names as they are. The unit is the end of the name: `Percent` (14 means 14%), `Usd`, `Seconds`, `Minutes`, `Days`.
- A new setting needs its explanation, and a new group belongs under one of the categories. `npm run check:config` (part of the build) stops at a setting without one, and at numbers that would stop a part of DeFiMon.
- What stays in the code: facts about contracts and networks, units, rounding, the largest accepted size of an answer, and security rules. Coins stay in `token-matches.json`.
- After a change, deploy the server and the website (a merge to `main` does both).

The examples below leave the explanations out.

## Cookbook APR thresholds

`config.json` is the source of truth for Cookbook discovery and display:

```json
{
  "cookbook": {
    "minimumAprPercent": 14,
    "savingsEthMinimumAprPercent": 5,
    "savingsBtcMinimumAprPercent": 4
  }
}
```

- `minimumAprPercent`: positions whose supplied (collateral) assets are all **Stablecoin** or **Savings stablecoin**. Positions that match none of the three groups also keep this minimum.
- `savingsEthMinimumAprPercent`: supplied assets all tagged `_peg: "Savings ETH"` and borrowed assets all tagged `ETH` or `Savings ETH`. Plain ETH, as Fluid lends it, counts as WETH.
- `savingsBtcMinimumAprPercent`: supplied assets all tagged `_peg: "Savings BTC"` and borrowed assets all tagged `BTC` or `Savings BTC`.

Pendle PT/YT/SY/LP tokens in the Pendle registry inherit the `_category` and `_peg` of their registry `underlyingAsset` (exact chain + contract), so a PT on wstETH follows the Savings ETH rule.

Use percentage units (`14` means 14%, `12.5` means 12.5%). Only positions with total position APR **strictly above** their group's threshold qualify. Values must be finite and non-negative; invalid values fail configuration validation.

The server, refresh script, page filters, summary and explanatory text share this setting. After editing it, deploy/restart the server and rebuild/deploy the frontend (normal deployments do this). Existing snapshots below a raised threshold are hidden immediately by the new build, without making the historical JSON unreadable. Lowering the threshold allows previously stored qualifying snapshots to display again; analyse wallets again to capture positions that were never saved under the previous threshold. `analysis/cookbook.json.minimumApr` is snapshot metadata, not the setting.

## Market search in the plugins

`config.json` also holds what `find_markets` (“Where to lend or borrow” in the Claude and ChatGPT plugins) leaves out. The page Market discovery does not use it.

```json
{
  "marketSearch": { "largestVaults": 12, "minimumVaultUsd": 100000, "minimumAvailableUsd": 10000, "minimumPartialMoveUsd": 100, "reuseMinutes": 10 }
}
```

- `largestVaults`: on Morpho and Euler, how many vaults per network are compared for one coin, largest first (1 to 50). Every vault takes many requests, so a higher number makes the answer slower.
- `minimumVaultUsd`: smaller vaults are left out.
- `minimumAvailableUsd`: markets where less can be borrowed or taken out are left out. A larger `amountUsd` in the question counts instead.
- `minimumPartialMoveUsd`: where a lender's supply cap leaves room for a part of a loan or deposit only, Recommendations and the plugins leave out parts that are worth less.
- `reuseMinutes`: for how long the Recommendations page and the plugins use what was found for a coin or pair again, from 0 (search every time) to 60. One search for a large wallet asks the data providers a few thousand questions, so a lower number costs more of their monthly limits. Without this line it is 10.

An unknown amount is never taken for zero, so such a market stays in the list. Invalid values fail configuration validation. Restart the server after a change.

## Places to lend

What is never suggested as a place to lend, and when an old deposit there is worth less than its claim ([rules 48 to 53 of the Manifest](../docs/defimon-manifest.md#is-a-place-to-lend-safe-enough-to-suggest-rules-48-to-53)).

```json
{
  "lending": { "highestSupplyAprPercent": 1200, "fullBelowPercent": 0.1, "paidBackFromPercent": 99, "leastOwnPercent": 1, "loansCacheMinutes": 10, "minimumLentUsd": 10000, "minimumFreeUsd": 1000, "ignoreBelowUsd": 1000, "testSaleUsd": 100000, "uncoveredPercent": 1, "brokenVaultPercent": 1, "vaultMarketPercent": 25, "mostSuggestions": 12, "saleCacheMinutes": 30 }
}
```

- `highestSupplyAprPercent`: a lending rate above this is a sign of loans that are not paid back.
- `fullBelowPercent`: with less than this part of its money free, a market counts as full.
- `paidBackFromPercent` (above 0, up to 100): when the borrowers of a failed market can pay back at least this part of a deposit, it counts in full. Under it, only that part is net value and its interest is not income (rules 88 and 89). Prices of two services can differ by about a percent, so 100 would mark sound deposits.
- `leastOwnPercent` (0 or more): when own money is less than this part of what a position supplies, no APR is shown for it (rule 95).
- `loansCacheMinutes`: how long the list of a market's loans is kept. It is read only for markets that look failed.
- `minimumLentUsd`, `minimumFreeUsd`: smaller markets, and markets where all lenders together could take out less, are left out.
- `ignoreBelowUsd`: Morpho markets and vaults with less than this are not read, which saves most of the search time. They are not listed as left out.
- `testSaleUsd`: the largest sale of collateral that is tested. Smaller markets are tested with all their loans. A market on the lender's own list that fails is suggested with a caution, because the issuer may be the only buyer of its collateral.
- `uncoveredPercent`: how much larger than everything pledged the loans may be.
- `brokenVaultPercent`: how much of a vault may be in markets that fail. `vaultMarketPercent`: a market with more of the vault than this gets the sale test.
- `mostSuggestions` (1 to 50): the highest rates are tested first, until this many places passed for one coin, lender and network. A higher number makes the search slower.
- `saleCacheMinutes`: how long the answer of a sale test is kept, for suggested markets and for the collateral of failed ones. While the exchanges do not answer, a failed market keeps the last answer of the same day.

Invalid values fail configuration validation. Restart the server after a change.

## Liquidity pools

```json
{
  "liquidityPools": { "minimumPoolUsd": 10000 }
}
```

- `minimumPoolUsd`: on every exchange except Uniswap, pools with less than this inside are left out, because anyone can move the price in a tiny pool. The daily list of pools ([`analysis/pool-catalog.json`](../analysis/pool-catalog.json)) and the wallet check both read this number. Uniswap v2 has its own `uniswap.v2MinimumPoolLiquidityUsd` (1,000); positions in Uniswap v3 and v4 are always shown.

Which exchanges are read, on which networks and by which contracts, is in `pools` of `config/protocols/<exchange>.json`.

How a position is valued and how its profit is worked out: [liquidity pools](../docs/liquidity-pools.md). Restart the server and refresh the pool list after a change.

## Who supplies the blockchain data

DeFiMon asks these in turn. The next one is asked only when the one before can't answer:

1. the configured provider of the network, usually Alchemy (`ETHEREUM_RPC_URL`, `BASE_RPC_URL` and so on);
2. the same Alchemy address with the backup key, when `BACKUP_RPC` holds one (the key alone, or a whole Alchemy address);
3. free public nodes, listed for each network in [`server/nodes.ts`](../server/nodes.ts).

A key is left alone when Alchemy says that its month is used up or that it is not valid. After "too many requests in this second" the next one answers for a second. A provider that is neither Alchemy nor in the list stays alone, so an own node never sends wallet addresses elsewhere.

```json
{
  "nodes": { "alchemyAgainMinutes": 10, "unreachableMinutes": 2 }
}
```

- `alchemyAgainMinutes`: a refused key is tried again after this time, so DeFiMon goes back to it by itself.
- `unreachableMinutes`: a node that gave no answer in 15 seconds, or failed three times in a row, is left alone for this long.

`GET /api/health` says whose turn it is on Ethereum in `nodes`: `main`, `backup` or `public`. On public nodes everything that only Alchemy can list is marked as partial, such as unknown Uniswap positions. History needs Alchemy's list of a wallet's transactions, so it uses the two keys only: without them a rebuild stops and the last good History stays. Its GitHub workflow takes the backup key from the repository secret `BACKUP_RPC`.

Only nodes that refuse an old block they don't have may be added to the list. One that answers it with today's state would make 30-day results wrong without an error.

## The rate after a loan

A loan raises the rate of the pool it is taken from. How the rate rises is part of each protocol's description (`loanRates` in `config/protocols`, [specification](../docs/interest-rate-models.md)). `config.json` holds what is the same for all of them.

```json
{
  "loanRates": { "laterDays": 7, "toleranceShare": 0.02, "tolerancePoints": 0.1, "monthFigureKnownPercent": 50 }
}
```

- `monthFigureKnownPercent` (above 0, up to 100): the APR of the last 30 days stands beside the wallet's APR when the rates of at least this part of its net value are known for those days (Manifest rule 96).
- `laterDays`: rates that move by themselves (Morpho, Lido, Lista, some Euler vaults) are also shown this many days after the loan (1 to 365).
- `toleranceShare` and `tolerancePoints`: a model is used only when it gives today's rate within the larger of the two, 2% of the rate or 0.1 percentage points. Otherwise the rate after the loan is shown as not known.

Invalid values fail configuration validation. Restart the server and publish the page after a change.

## syrupUSDC

`syrupUSDC` is configured as **Savings stablecoin** with nine verified EVM token contracts: Ethereum, Base, Arbitrum, Monad, Arc, Ink, Tempo, Robinhood Chain and X Layer. CoinGecko's API ID is `syrupusdc` (the website link uses `syrup-usdc`). Its five EVM entries are cross-checked with Maple's canonical/crosschain documentation; Ink, Tempo, Robinhood and X Layer are supplemental official Maple deployments. Solana is outside this EVM registry. Token addresses are taken from the docs' **Token** rows, not the similarly named CCIP Pool contracts.

The ordered `_intrinsicOracles` sources are Maple-recommended uncapped Chainlink syrupUSDC/USDC feeds:

- **Base:** `0x311D3A3faA1d5939c681E33C2CDAc041FF388EB2`, description `syrupUSDC-USDC Exchange Rate`, 18 decimals.
- **Arbitrum fallback:** `0xF8722c901675C4F2F7824E256B8A6477b2c105FB`, description `syrupUSDC / USDC Exchange Rate`, 18 decimals.

Both use historical oracle rounds for the 30-day simple annualization. They report **USDC per syrupUSDC**, not the USDC/USD spot price. Maple states that these feeds relay the canonical Ethereum pool's `convertToExitAssets()` valuation, accounting for unrealized losses. Aave Base's capped syrupUSDC liquidation oracle `0x5e9eCce4aCBBc8172A40f7b8A7c086A4bb5CDeac` was checked on-chain: `RATIO_PROVIDER()` returns the configured Base feed. Intrinsic APR therefore uses the uncapped exchange rate; protocol lending APR, Merkl incentives and SYRUP rewards remain separate. The same group rate applies to exact configured wallet/collateral contracts across supported dashboard networks.

Live validation on 2026-11-27:

- Base block `62951103`, rounds `36893488147419103455` → `36893488147419103485`, rates **1.1901136170458433** → **1.1950672360642736** USDC per token: **5.0641409801% intrinsic APR**.
- Arbitrum block `527999505`, rounds `36893488147419103429` → `36893488147419103459`, rates **1.1901512802747258** → **1.1951075896507897**: **5.0667310177% intrinsic APR**.

The observations are approximately 30.01 days apart because the feeds update periodically. These are dated validation results; the application recalculates APR using `(current rate − historical rate) × 365 / (30 × historical rate)`. They are not advertised APYs or guaranteed future returns. Historical round reads do not require Ethereum archive access. The Ethereum canonical contract was independently checked for symbol `syrupUSDC`, six share decimals, and underlying USDC `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`.

Sources: [CoinGecko](https://www.coingecko.com/en/coins/syrup-usdc), [Maple Ethereum integration](https://docs.maple.finance/integrate/ethereum-mainnet/asset-integration), [Maple crosschain contracts and feeds](https://docs.maple.finance/integrate/crosschain/syrupusd-crosschain), and [Aave Base address book](https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Base.sol). Repeat the primary source check with `npm run check:savings-apr -- syrupUSDC ethereum`; the configured source chain is Base even when the held token is on Ethereum.

### Arc native USDC identity

`USDC.arc` is `0x3600000000000000000000000000000000000000`, the native USDC ERC-20 interface on Arc mainnet (5042). The previous `0xfffffffffffffffffffffffffffffffffffffffe` address is the system event emitter, not an ERC-20 token; this correction follows [Circle's Arc contract reference](https://docs.arc.io/arc/references/contract-addresses) and live contract/decimals verification. Native balances have 18 decimals while the interface has six; DeFiMon counts the shared balance only once. Config identity matching still uses chain and contract, never symbol alone. Existing configured Arc assets, including syrupUSDC, now participate in Arc wallet and market discovery.

### Pharos comparison and Safety Score links

The 2026-11-27 comparison uses the MIT-licensed [Pharos catalog at commit 4afc418](https://github.com/TokenBrice/pharos-watch/tree/4afc418ff8ebe59259ba72fc2341dc76fc0adce1/shared/data/stablecoins). The full comparison, imported contracts, preserved conflicts, category decisions and on-chain source checks are recorded in **token-matches.pharos.json**. New additions cover active fiat stablecoins and fiat-denominated yield shares with EVM contracts; non-EVM contracts, new metals/variable-reference assets, pre-launch, quarantined and retired records are excluded. Existing records can still receive a Pharos link by exact contract identity, including records already classified Other. WEUSD is added as Other because Pharos documents persistent off-peg pricing and disputed backing. yBOLD, USDN and stkGHO.v1 are Savings stablecoins by explicit user choice; that classification alone does not establish an intrinsic rate source.

`"Safety Score"` is optional metadata containing the canonical Pharos token-page URL, for example:

```json
"Safety Score": "https://pharos.watch/stablecoin/susdai-usd-ai/"
```

It links to the current assessment instead of freezing a numeric grade in this config. The parser validates the Pharos origin and page path, and excludes this metadata from contract matching, wallet discovery and CoinGecko/CoinMarketCap import identity checks. All imported page URLs were found in Pharos's published sitemap.

Identity follows exact chain ID and contract, never ticker. Existing addresses, capitalization, categories and configured oracle sources are preserved. The 18 address conflicts are recorded instead of overwritten. Same-ticker assets such as M0's M and unrelated M tokens remain separate. Gauntlet Prime's Ethereum, Base and Arbitrum vaults are explicitly non-fungible in Pharos's review and therefore have separate config groups and rate sources. Additional EVM chain keys describe token deployments only; they do not enable extra dashboard network readers.

Pharos's on-chain rate configuration and reviewed ERC-4626 mechanics identify 47 additional canonical rate sources. Each added source was checked at a current block and the last block at or before 30 days earlier, with unchanged underlying, share decimals and asset decimals, and positive conversion values. Configured `kind: "erc4626"` readers use the vault's own `asset()` and `convertToAssets()` interface as a redemption-rate oracle. They apply `(current rate / old rate − 1) × 365 / 30`, preserving negative returns, and identify the exact source chain/token/underlying in `_intrinsicOracles`. Existing Chainlink/RedStone sources retain priority. Lending collateral oracles, reserve attestations and benchmark yield proxies are not substituted for token-specific share returns. Pharos reviews without a verified compatible source are listed in the audit, leaving intrinsic APR unavailable. Rebasing tokens and distributing funds need a dedicated return reader; a flat token price does not establish zero income.

The BTCB, BTC.b, FBTC and SolvBTC groups add 14 verified deployments on supported dashboard networks with `_peg: "BTC"`. Their addresses, oracle conversion paths and BTC benchmark limitations are documented in [BTC-pegged assets](../docs/btc-pegged-assets.md).

## Chainlink reporting-price sources

`_priceOracles` inside an asset group contains its verified Chainlink USD feeds and any required quote-feed conversions. These differ from `_intrinsicOracles`, which measure savings-token share-rate growth. Ethereum price feeds have strict priority for all configured chain addresses; other chains are used only when the asset has no Ethereum feed. A failed or stale configured price remains unknown. See [Chainlink USD valuation](../docs/chainlink-usd-valuation.md) for schema, source audits, selection, freshness and calculation rules.

## Wallet history: manual save spacing

```json
{
  "walletHistory": {
    "manualSaveMinimumIntervalMinutes": 60
  }
}
```

When "Save wallet history" is on, a person's own **Check wallet** / **Refresh** adds an extra history file (`reason: "manual"`). That extra file is saved only when at least this many minutes have passed since the wallet's last manual save; earlier refreshes still show fresh numbers but are not saved. Scheduled saves are not affected. Whole minutes from 1 to 43200; 60 when the key is missing. Restart (redeploy) the server after a change.
