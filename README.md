# DeFiMon

[app.sberex.com](https://app.sberex.com) shows what a public wallet has in DeFi, what it earns, and how close its loans are to liquidation. It covers lending, liquidity pools, options, trading exchanges and rewards on Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Arc, Monad, Avalanche, HyperEVM, Robinhood Chain, Polygon and Optimism.

DeFiMon only reads: no wallet connection, no signature. The two exceptions are the separate [Morpho vault page](docs/lending/morpho-vault-actions.md) and [signing in with a wallet](docs/operations/wallet-sign-in.md), which opens an owner's private pages with one signed text and never with a transaction. What can't be read is shown as unknown, never as zero. Figures are estimates, not financial advice.

## Run it

Requires Node.js 24.

```sh
npm ci
cp -n .env.example .env   # set ETHEREUM_RPC_URL to your own provider
npm run dev               # website on port 5173, API on port 3001
npm test && npm run build
```

[Local development](docs/operations/local-development.md) · [Publish the website and the server](docs/operations/deployment.md)

## Documentation

**[All documents, by topic](docs/README.md)**

- [Which lenders are read](docs/lending/protocol-coverage.md), [pools](docs/amms/liquidity-pools.md), [trading exchanges](docs/derivatives/trading-exchanges.md) and [networks](docs/networks/README.md)
- [The DeFiMon Manifest](docs/accounting/defimon-manifest.md): the rules behind every figure
- [Skills](docs/skills/README.md) for AI coding agents

[MIT License](LICENSE)
