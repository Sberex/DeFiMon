# Market outlook: a report for a wallet sign-in

**Status: built** (1 January 2027). [app.sberex.com/marketoutlook](https://app.sberex.com/marketoutlook) offers the report "Bitcoin and Ether: 2027
outlook" (PDF, 12 pages) to anyone who [signs in with a wallet](../operations/wallet-sign-in.md). The signature proves that the address is the
visitor's own. The page is not in the menu: people come to it from a link.

1. The visitor signs in with any wallet. Somebody who is signed in already presses one button.
2. The server saves the address with the source `marketoutlook`, and gives a download link that works for an hour.
3. The download starts, and the page turns into [Simple view](dashboard.md) of that wallet. A line above it repeats the link, because some browsers
   inside wallet apps start no download by themselves.

**The popup.** From 1 to 15 January 2027 (GMT) the dashboard greets a visitor with a popup that leads to this page. It is shown once in each browser:
closing it, **Skip**, **Get the report** or a visit to `/marketoutlook` is remembered in the browser (`localStorage`, nothing about the person), and it
does not come back. DeFiMon can't tell a new person from one who came before the popup existed, so an older visitor sees it once too. The days are
`popupFirstDay` and `popupLastDay` in `marketReport`. It is not shown on the Morpho vault page and the hidden pages, or where the browser refuses storage.

**What is saved.** In the private [wallet history](../operations/data-files.md#wallet-checks-and-manual-prices): `checkedFrom.marketoutlook` is the
last time the wallet signed in or asked for the report there. `firstSeen.from` is `marketoutlook` when DeFiMon did not know the wallet before. So the
new people the report brought are the wallets with that `firstSeen`. Simple view then checks the wallet, which adds `web` beside it.
`firstSeen.came` says [what led that person to the page](where-people-come-from.md), for example the post whose link they followed.
A [private wallet](../operations/wallet-sign-in.md#private-wallets) gets the report and is not marked.

**Where the PDF is.** In the private Google Drive folder "DeFiMon reports", never in this public repository. The server keeps it in memory for a day.
A download is 4.2 MB of Render traffic, so one visitor gets at most 10 an hour. The numbers are in `config/config.json`, group `marketReport`.

**What it does not stop.** Anyone who has the PDF can pass it on, and a download link works for whoever has it until the hour is over. Safe and other
contract wallets can't sign in yet.

## Another report

1. Upload the PDF to Google Drive and share it with "Anyone with the link". DeFiMon can read only files it saved itself, so it needs a copy of its own.
2. Change the name, title and number of pages in `src/market-report.ts`, the text in `src/MarketOutlookPage.tsx`, the title in `vite.config.ts`, the days of the popup and `OFFER_KEY` in `src/report-offer.ts`, and the
   two pictures in `public/market-report/`.
3. After the merge start the GitHub workflow **Save market report** with the id from the file's link. Then stop sharing your upload or remove it.

| Part | File |
| --- | --- |
| The page, and the line above Simple view | `src/MarketOutlookPage.tsx`, `src/ReportNotice.tsx`, `MarketOutlook` in `src/main.tsx` |
| The popup | `src/ReportOffer.tsx`, `src/report-offer.ts` |
| The link, the file and the limit | `server/market-report.ts` |
| The copy in Google Drive | `scripts/save-market-report.ts`, `.github/workflows/save-market-report.yml` |
| Tests | `tests/market-report.test.ts`, `e2e/market-outlook.spec.ts` |
