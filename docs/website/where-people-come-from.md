# Where people come from

**Status: built** (1 January 2027). For each wallet address that somebody gives on the website, DeFiMon saves how that person got here, so that the
owner can see what brings people who use DeFiMon and come back. The tab **Sources** of the [admin page](admin.md) shows the result.

## What is saved with an address

In the private [wallet history](../operations/data-files.md#wallet-checks-and-manual-prices), never returned by a public route:

| Field | Example | Where it comes from |
| --- | --- | --- |
| `site` | `reddit.com` | The website that led here, as the browser says it. Without the page |
| `source`, `medium`, `campaign`, `content`, `term` | `x`, `social`, `report-2027` | The words in the link: `utm_source` (or `ref`), `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` |
| `app` | `Telegram`, `MetaMask app`, `claude-code` | The app whose own browser opened DeFiMon, or the program behind a plugin or an API request. The name only |
| `landing`, `page` | `marketoutlook`, `simple` | The first page that was opened, and the page on which the address was given |
| `how` | `typed`, `name`, `link`, `wallet` | Typed or pasted, an ENS name, a link with the address in it, or a connected or signed-in wallet |
| `tool` | `get_portfolio` | The tool a plugin was asked for |

- `firstSeen.came` holds this for the visit that brought the address. It does not change later.
- `ways` lists every different way people came who checked the wallet, with the first and last time (`first`, `last`) and on how many days (`days`).
  Two visits are the same way when source, website, link words and app are the same. At most `admin.waysPerWallet` are kept.
- A check in the browser of whoever runs DeFiMon is marked `admin` and has no `ways`. The browser is known once `/admin` was opened in it.

**Not saved:** IP address, country, device, language, the page or the search words on the other website. Words in a link that look like an address, an
e-mail address or a long number are dropped, because they could name a person. Nothing is stored in the visitor's browser for this. Somebody who pressed
**Decline** in the cookie banner is left out: the address is saved without the way. A [private wallet](../operations/wallet-sign-in.md#private-wallets) gets no record.

## How it works

1. The page reads the address bar and the website before it once, when it opens (`src/count-page.ts`).
2. Just before a wallet check it sends the address and these words to `POST /api/came`. The server keeps them in memory for half an hour and saves them
   with the check. Without a check nothing is saved. The browser sends both together, so when the check arrives first, its record waits up to
   `admin.arrivalWaitMs` for these words. The answer about the wallet is being put together meanwhile.
3. An ENS name or a sign-in can save a new address a moment earlier. What is told within half an hour is then added to that first visit.
4. A link from one DeFiMon page to another that loads anew takes the way along as `?came=…`. It is believed only when the page before was DeFiMon's own, and it is
   taken out of the address bar at once. Such a load is not a new visit.

`src/arrival.ts` cleans what arrives, because anybody can send anything, and has the names of places (`t.co` and `x.com` are both X).

## Links for posts

Most apps hide that they led somebody here, so a post should use a link of its own. **Make a link for a post** on the tab Sources builds one:
`https://app.sberex.com/marketoutlook?utm_source=x&utm_medium=social&utm_campaign=report-2027`. Its visits and wallets get a row of their own, and Google
Analytics understands the same words.

## Reading the figures

- **It starts with the day this was published.** Older wallets have no way here, and it can't be found out later.
- "Typed in, or not said" is large on any website: bookmarks, many apps and privacy settings say nothing.
- One visitor can check several wallets, so a source can have more new wallets than visits.
- Somebody who comes from X today and types the address tomorrow is a new wallet of tomorrow's visit: DeFiMon does not recognise people.
- A copied link keeps its words. When somebody passes it on, the next visitor counts for the same post.

| Part | File |
| --- | --- |
| Reading and telling, in the browser | `src/count-page.ts` |
| Fields, cleaning, names of places and apps | `src/arrival.ts` |
| The note and the record | `POST /api/came` in `server/app.ts`, `noteArrival` and `recordCheck` in `server/wallet-history-store.ts` |
| The tab Sources | `Sources` in `src/AdminPage.tsx`, `wayRows` in `src/admin-figures.ts`, `src/PostLink.tsx` |
| Tests | `tests/arrival.test.ts`, `e2e/arrival.spec.ts`, `e2e/admin.spec.ts` |
