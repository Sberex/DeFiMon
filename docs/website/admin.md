# The admin page

**Status: built** (1 January 2027). [app.sberex.com/admin](https://app.sberex.com/admin) shows how DeFiMon is used and changes its settings. It opens
only after a [sign-in](../operations/wallet-sign-in.md) with a wallet in `PRIVATE_WALLETS`. For everybody else it is a sign-in button: the page names no
wallet and is in no menu, and search engines are asked to leave it out.

| Tab | What it answers |
| --- | --- |
| Usage | How many visits, new wallets, checked wallets and wallets that came back, against the period before. Where new wallets came from, which pages were opened, what led people there |
| Sources | Each [website, app or post that brings people](where-people-come-from.md): its visits, the new wallets, how many came back and how many use alerts or History. The first page, how the address was given, and a maker of links for posts |
| Wallets | Six numbers: saved wallets, those only from our tests and the owner's checks, with the daily History rebuild, signed in, signed in with History and Alerts closed, and with alerts. Then every saved wallet, filtered by any of these: first seen and last check with the time (GMT), where it came from, what checked it, whether History or alerts are on |
| What to improve | What stands out, in sentences. How often each feature was asked for, answered, refused as busy or not answered, how long it took, and who left before the answer. Protocols that could not be read, protocols people use, and the five largest ones DeFiMon can't read yet |
| Protocols | Every protocol DeFiMon does not support, [found while wallets were rebuilt](../history/wallet-history-months.md): networks, wallets, transactions, money in and out, contracts. Resolved ones stay with their date. This was the public page `/protocols` until 1 January 2027 |
| Settings | Every value of [`config/config.json`](../operations/settings.md) with its explanation, a search, and saving |
| Server | The running version, blockchain nodes, Google Drive, Telegram alerts, and the last run of each automatic job |

## Who gets in

`checkAdmin` in `server/wallet-access.ts` stands in front of every route under `/api/admin`. It needs the session and the browser key of a signed-in
wallet that is in `PRIVATE_WALLETS`. The key of our own jobs opens nothing here. "Sign out everywhere" closes the page on every device. When something can't be
checked, the page stays closed. To let another wallet in, add it to `PRIVATE_WALLETS` on Render. It then also becomes a
[private wallet](../operations/wallet-sign-in.md#private-wallets) everywhere else.

Wallets in `PRIVATE_WALLETS` are left out of the page's list and figures. The page never says that they are.

## How use is counted

The server adds up numbers for each day (GMT): never an address, a device or anything else about one person. They are kept in the private Google Drive
folder "DeFiMon usage", one file a month (`usage-2027-01.json`). The server adds to it at most every `usageSaveMinutes`, and before it stops.

| Count | What it is |
| --- | --- |
| Visits | The website was loaded, and not from another page of DeFiMon. Somebody who comes twice is two visits |
| Pages opened | The page sends its name, and with the first one the website that led there, without the page or the words that were searched, and the words in the link that was followed |
| New wallets | From `firstSeen` in the wallet history, known since 29 December 2026 |
| Wallets checked | Wallets whose last check by people was in the period |
| Signed in | Wallets whose owner signed in at least once: the time of the latest sign-in (`signedInAt`), the report of [/marketoutlook](market-outlook.md), or a choice only the owner can make. Sign-ins before 2 January 2027 are known only from the last two. Our own test wallets are left out |
| Signed in, History and Alerts closed | The owner chose "Only me", read from the `<wallet>-access.json` files in Google Drive. Shows "—" when they can't be read |
| Came back | A wallet that people had checked on an earlier day was checked again. Once a day for each wallet and source |
| Features | Every request of the website and the plugins that `FEATURES` in `src/usage.ts` names. "Busy" is an answer 429, "No answer" 500 or more, "Left" a connection that was closed before the answer. What the visitor typed wrong is not counted |
| Protocols | Wallets with a deposit or a loan there, once a day, and checks in which the protocol could not be read in full |

Things to know when reading them:

- **Visits, pages, features, protocols and "Came back" start with the day this was published.** Earlier days are empty, and a period that began before the
  first count is not compared with the one before.
- Our own tests (`Claude-test-script`, `ChatGPT-test-script`), our jobs and the alert monitor are left out. New wallets from our tests can be added with a tick.
- The website can't tell the owner from a visitor in a browser that never opened this page. One that did is no longer counted as a visitor for visits and pages
  (`defimon-not-counted` in its storage), and its wallet checks are marked "You". Its other requests still count under features.
- A plugin's answer that says "could not be read" counts as an answer, because the connection worked.
- Anybody can send a made-up count. `pagesPerMinute` limits it for one visitor, and only names the server knows are counted.

"What stands out" speaks only about features that were asked for at least `leastTimes`, when at least `problemPercent` of the requests failed, or an answer took
`slowSeconds` on average. All numbers of this page are in the group `admin`.

## Changing a setting

1. Open Settings, find the setting by any word of its name or explanation, and type the new value.
2. **Review and save** shows the old and the new value of everything that changed.
3. **Save and publish** writes `config/config.json` on GitHub as one commit on `main`, whose message names each setting with its old and new value.
4. That starts the same path as any other change: all tests run, and the website and the server are published only when they pass. It takes about 15 minutes.
   Until then the page lists the change under "Saved, but not on this server yet".

The server changes only the characters of the value, so explanations and order stay. It refuses a value of another kind, one that the checks of the build
refuse (`server/config-check.ts`, `src/app-config.ts`), and any change when the file was changed by somebody else since the page read it. Settings can't be added or removed here, and
coins are not in this file. To undo a change, type the old value from "Last changes of the file". The server uses `COOKBOOK_GITHUB_TOKEN`, which may write to this repository.
The file is public, and so is each change.

| Part | File |
| --- | --- |
| The page | `src/AdminPage.tsx`, `src/styles/admin.css`, the figures in `src/admin-figures.ts` |
| The tab Protocols | `src/UnsupportedProtocols.tsx` |
| The routes, the jobs | `server/admin.ts`, shared types in `src/admin.ts` |
| Counting | `server/usage.ts`, `src/usage.ts`, `src/count-page.ts` |
| The tab Sources | [Where people come from](where-people-come-from.md) |
| Reading and saving settings | `server/settings-file.ts` |
| Tests | `tests/admin.test.ts`, `tests/usage.test.ts`, `tests/settings-file.test.ts`, `e2e/admin.spec.ts` |
