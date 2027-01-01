# Signing in with a wallet

**Status: built** (31 December 2026). The owner of a wallet proves with one signature that it is theirs. That opens the private parts of
this wallet: the saved [answers about payments](../history/address-questions.md), and the choice who can see its History and Alerts.

## Who can see what

| Part | Nobody chose anything | The owner chose "Only me" |
|---|---|---|
| Positions, risk, rewards, Recommendations | Everyone | Everyone: it is public on the chain |
| History and Alerts, with everything that can be set there | Everyone | The signed-in owner |
| The history summary in Simple view, Claude and ChatGPT | Everyone | Simple view: the signed-in owner. Claude and ChatGPT: nobody |
| "My answers", changing an answer, "Only me" itself | The signed-in owner | The signed-in owner |

- Signing in changes nothing by itself. Only the choice "Only me" closes the two pages, and "Everyone" opens them again.
- Our own jobs (the daily rebuild, the alerts) go on for a closed wallet. They may read, but not answer questions or change the choice.
- Claude and ChatGPT can't sign in. For a closed wallet they say "The owner of this wallet keeps its history private."

## Private wallets

A wallet in `PRIVATE_WALLETS` (a setting on Render, never in Git) goes further. After its owner has signed in for the first time, DeFiMon shows
nothing about it to anyone else:

- Every route with this wallet, also positions and rewards, answers "Sign in with this wallet to see this." The Morpho vault page does too when
  this wallet is connected there.
- **Nothing says that the wallet is private** (owner's rule, 31 December 2026): no text, error code or label, on the website, in the server's answers
  or in the plugins. The words are the same as for any private part that needs a sign-in.
- Its ENS name answers the same, without the address (`/api/ens/:name`). The owner may type the name, sign in and see the wallet. ENS itself is
  public: anyone can look up there which address a name points to.
- Claude and ChatGPT say "DeFiMon can’t show this wallet here. Sign in with it on app.sberex.com to see it." They can't sign in, so they say
  nothing more to the owner either.
- Lists leave it out, also before the first sign-in: borrowers in Leveraged strategies, the [admin page](../website/admin.md), [Cookbook](../markets/cookbook.md) and test cases.
- When the owner signs out, everything about the wallet leaves the page. "Everyone" does not open such a wallet.

**The first sign-in turns it on**, so that nobody is locked out by a wallet app that doesn't work. The time stands in the wallet's
`-access.json` as `firstSignIn`. If the owner ever loses access, remove that file from the Drive folder: the wallet is then open until the next sign-in.

**Our own jobs** still read it: the daily History rebuild, and the alert monitor when its own server fails. They send a key derived from
`GDRIVE_REFRESH_TOKEN` (`X-DeFiMon-Job`, `jobHeaders()` in `server/sign-in.ts`), so Render and the GitHub secrets need the same token. The job "Keep the
website's server awake" checks that every five minutes and warns when they differ. A new script that asks Render about a wallet must send `jobHeaders()`.

**The [admin page](../website/admin.md)** opens with such a wallet and with no other. `checkAdmin` in `server/wallet-access.ts` guards all routes under `/api/admin`.

## Which wallets work

Every wallet that shows itself to the page (EIP-6963, or the older `window.ethereum`) and signs with one private key, also with a Ledger or
Trezor behind it. No list decides which one may connect. The same window serves signing in and the [Morpho vault page](../lending/morpho-vault-actions.md).

`src/wallet-apps.ts` holds the 18 wallets of the specification, for people who have none in their browser yet:

| Where | What the window shows |
| --- | --- |
| Computer, with wallets | Each one with its own name and logo, the 18 below first, then any other, such as Keplr. "Use another wallet" opens the rest |
| Computer, without one | Where to get MetaMask, Rabby, Coinbase Wallet, OKX Wallet, Phantom, Trust Wallet, Brave Wallet, Rainbow, Zerion, Binance Wallet, and under "More wallets" Bitget, Bybit, Core, Enkrypt, Frame, OneKey, Talisman, TokenPocket |
| Phone browser | "Open" for MetaMask, Rabby, Coinbase Wallet, OKX Wallet and Phantom: the page opens in that app's own browser. For every other app: "Copy the link" |
| A wallet app's own browser | That wallet, by name also when it does not announce itself |

- The "Open" links pass through the wallet maker's website, so they never hold a wallet address: they open app.sberex.com for signing in, and the
  same vault on the vault page. "Copy the link" copies the page as it is, on the device only.
- Trust Wallet has no "Open" link: its links (`link.trustwallet.com`) stopped opening pages in December 2026.
- Each link follows the wallet's own documents (31 December 2026, sources in the file). They have not been tried on a phone with every app.
- A new wallet needs an entry there and a 96x96 `public/wallet-logos/<id>.webp`; a test compares the two. The logos come from
  [RainbowKit](https://github.com/rainbow-me/rainbowkit) (MIT) and belong to the wallets' makers.

Not yet: Safe and other contract wallets, passkey accounts (Base), and QR codes through WalletConnect. The last one shows addresses to an outside
service, so the project's owner has to approve it first.

## The text that is signed

Sign-In with Ethereum ([ERC-4361](https://eips.ethereum.org/EIPS/eip-4361)), signed with `personal_sign`. It is not a transaction.

```
app.sberex.com wants you to sign in with your Ethereum account:
0x5cA1ab1e…beef

Sign in to DeFiMon to see your private pages. This proves that the wallet is yours. It is not a transaction and costs nothing.

URI: https://app.sberex.com
Version: 1
Chain ID: 1
Nonce: (20 letters and digits)
Issued At: …
Expiration Time: (5 minutes later)
```

A wallet compares the name in the text with the site that asks. People can sign in on app.sberex.com only (and on a server on one's own computer).

## How it works

1. The page makes a pair of keys in the browser (ECDSA P-256, Web Crypto). The private one can't be read or copied by any code, also not ours.
2. `POST /api/auth/challenge` gets the address, the network number and the public key. The server returns the text and a sealed copy of its details.
3. The wallet signs the text. `POST /api/auth/session` gets the signature, the sealed copy, and the browser key's signature under it. The server
   writes the text again from the sealed copy, finds the address that signed it, and compares.
4. The server returns a sealed session for that wallet and that browser key. It is good for 7 days. A browser can hold 10 wallets.
5. Each private request carries the session (`Authorization: DeFiMon …`) and a fresh signature of the browser key under the method, the path, the
   time and the session (`X-DeFiMon-Proof`). It is good for 2 minutes. A copied session is worth nothing without the key.

**What is saved of a sign-in:** the time of the latest one, as `signedInAt` in the wallet's record in the private `wallet-history.json`, only to count sign-ins on the
[admin page](../website/admin.md). Our own tests and private wallets are left out. Nobody's access depends on it.

**No cookies, no database.** Safari blocks cookies between app.sberex.com and the server on onrender.com. The server restarts often and has no
database, so everything it needs is in the sealed texts. It seals them with keys derived (HKDF-SHA256) from `GDRIVE_REFRESH_TOKEN`, which Render has
already, so there is nothing to set up. A changed token ends every sign-in. `SIGN_IN_SECRET` is only for a server without Google Drive. Without
either, nobody can sign in and the private parts stay closed.

**The choice** stands in `<wallet>-access.json` in the private Drive folder "DeFiMon wallet history months": who can see the pages, and the time of the
last "Sign out everywhere", which ends every older session. The server reads it at most once a minute. When it can't be read, the private parts answer
503 and stay closed.

**Every route is listed.** `ROUTES` in `server/wallet-access.ts` names a level for each route with a wallet in its path. One that is missing is refused,
and a test compares the list with the server's routes.

| Route | What it does |
|---|---|
| `POST /api/auth/challenge`, `POST /api/auth/session` | Signing in. 20 requests a minute for one visitor |
| `GET /api/market-report/<wallet>` | A link to the report of [/marketoutlook](../website/market-outlook.md), for the signed-in owner |
| `GET /api/wallet-history/<wallet>/access` | Who can see the pages, for the owner |
| `POST /api/wallet-history/<wallet>/access` | `{ visibleTo: "owner" \| "everyone" }` or `{ signOutEverywhere: true }` |
| `GET /api/wallet-history/<wallet>/answers` | The saved answers, for the owner |
| `POST /api/wallet-history/<wallet>/answers/change` | Changes one of them, for the owner |
| `/api/admin/…` | The [admin page](../website/admin.md), for the owner of a wallet in `PRIVATE_WALLETS` |

A refusal is 401 when nobody is signed in and 403 when it is another wallet. Its `code` says why: `sign-in`, `private` ("Only me")
or `unknown` (503, the choice could not be read). A private wallet answers `sign-in`, like any request that needs one.

## What it does not protect

- **Money on the chain is public.** "Only me" hides what DeFiMon worked out and saved, not the wallet.
- **Bad code in an open page** (a harmful browser extension, for example) can't copy the key, but it can use it while the page is open and sign requests
  ahead of time. "Sign out everywhere" ends the session such requests need.
- **Whoever has the wallet's key** is the owner to DeFiMon.
- **Answers from before** were given without signing in. "My answers" marks them, so that the owner can check them.

## Where the code is

| Part | File |
|---|---|
| The text, the checks, the sealed session, the key for our own jobs | `server/sign-in.ts` |
| Levels, the choice, private wallets, the guard in front of every route | `server/wallet-access.ts`, `server/app.ts` |
| Signing in and signed requests in the browser | `src/sign-in.ts` |
| The button, the wallet window, "Only me", the closed page | `src/SignIn.tsx` |
| "My answers" | `src/MyAnswers.tsx`, `server/address-answers.ts` |
| Times and limits | `config/config.json`, group `signIn` |
| Tests | `tests/wallet-sign-in.test.ts`, `e2e/wallet-sign-in.spec.ts` (with a key made for the test) |

A new private request in the page must go through `walletFetch` (`src/sign-in.ts`), otherwise its owner is taken for a visitor.
