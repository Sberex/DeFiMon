# Configuration files

- `config.json`: every limit, waiting time and threshold. Guide: [settings](../docs/operations/settings.md).
- `token-matches.json`: every coin, with its category, peg, price and yield sources. Guide: [token registry](../docs/assets/token-registry.md).
- `protocols/`: one description for each protocol. Guide: [the DeFiMon Manifest](../docs/accounting/defimon-manifest.md#protocol-descriptions).

`npm run check:config` checks all of them. It is also part of the build.
