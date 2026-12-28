# Run and test DeFiMon locally

## Run locally

Requires Node.js 24 and npm. 

```sh
git clone https://github.com/Sberex/DeFiMon.git
cd DeFiMon
npm ci
cp .env.example .env
npm run dev
```

Copy `.env.example` only when `.env` does not already exist. Set `ETHEREUM_RPC_URL` in `.env` to an Ethereum mainnet HTTPS provider. The example public provider has no API key and may throttle requests. A dedicated provider is preferable for regular use. Keep provider credentials on the server; never use a wallet key or seed phrase.

RPC readers retry transient failures up to twice and share a limit of four in-flight requests per provider URL across protocol readers and clients. Queued requests do not consume their HTTP timeout and cancelled requests leave the queue. A provider's `Retry-After` wait is capped at 10 seconds, and waits of a minute or more retry after 2 seconds: public RPCs such as `api.avax.network` answer HTTP 429 with waits of up to an hour, which previously froze the whole wallet lookup. If a provider asks for a wait of a minute or more three times within 10 seconds, its reads fail immediately for 20 seconds and the affected protocols show as unavailable (never zero). The bounded Uniswap v2 factory scan (networks without a working ownership index) uses hand-encoded Multicall3 batches (900 calls per request, 225 on retry, the same request count as before) to keep CPU use low on the small API host. Pendle catalog discovery also retries temporary network errors, HTTP 429 and common gateway/server failures, with bounded backoff. Failed or invalid discovery remains explicitly incomplete; retries never convert unknown holdings or rates into zero. For recurring Ethereum or Arbitrum warnings, check the dedicated `ETHEREUM_RPC_URL` / `ARBITRUM_RPC_URL` provider's quota and Render logs, and ensure outbound access to `api-v2.pendle.finance`. When Alchemy refuses a key, a backup key (`BACKUP_RPC`) and then free public nodes answer instead: [who supplies the blockchain data](settings.md#who-supplies-the-blockchain-data).

The local Vite server uses port 5173 and forwards `/api` to port 3001. For a built version:

```sh
npm run build
npm start
```

The production server serves both the website and API on `PORT` (default 3001). `npm start` needs a Unix-like shell; in a Windows command prompt run `node --import tsx server/index.ts` instead. `/api/health` checks the web server and configuration presence; it does not prove Ethereum access. An actual wallet request is required to validate the connection.

## Tests

```sh
npm test
npm run build
npm run test:browser
```

Unit/API tests cover price boundaries, debt in the same asset, efficiency mode, block consistency, simulated Compound accrual, input validation, and isolated failures. Browser tests cover search, example labeling, errors, refreshed responses, and mobile layout using controlled API fixtures. Browser fixtures do not establish live protocol accuracy.

Browser tests use `/usr/bin/chromium` when present; otherwise run `npx playwright install chromium` first. Override `CHROMIUM_PATH` to use another installed executable.

Live checks of one protocol are described on its page in [lending](../README.md#lending).
