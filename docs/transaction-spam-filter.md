# Spam filter for transaction history

Used by the wallet history rebuild (history rebuilt from transactions). Code: `server/spam-tokens.ts`; tests: `tests/spam-tokens.test.ts`, with every token the test wallet moved on Ethereum, Plasma and Arbitrum from 1 Sep to 16 Dec 2026.

## Rule: priced or known token

A token transfer counts in history only when the token is **known** (contract in `config/token-matches.json`, or a receipt, debt or position token recognised by a protocol reader) or has a **verified price** at the transfer time. Other tokens get one of two outcomes:

| Outcome | When | Effect |
| --- | --- | --- |
| Spam | Look-alike of a known ticker written with hidden, accented or foreign-script letters (`U⁯S⁯DΤ`, `Ս‍Տ‍D‍₮‌0`, `ÚSDT`); a copied ticker (`USDC`, `USDT0`) on a contract that is not that token and has no price; a name with a web address (`www.…`, `http…`, `t.me/…`) or a domain together with an emoji or a reward/airdrop lure | Left out of history and totals |
| Unpriced | Unknown contract without a price and without spam signs | Listed without a dollar value; totals that include it are marked partial (unknown is never zero) |

A domain-like project name alone (for example "Merchs.fun") is not spam; its price decides.

**Unsolicited airdrops.** An unpriced token becomes spam when, across the scanned transactions, it only ever reached the wallet in transactions other addresses sent (often minted straight to the wallet or pushed through a multisender) and the wallet never sent it on (`markUnsolicitedTokens()`). On BSC the owner's wallet received over 440 such tokens with Chinese or emoji names (`🔥龙财富`, `属牛爸爸🐰`, `MINI`); before this rule they were listed as unpriced, marked totals partial and showed as negative balances in "Wallet rebuilt at each month start", because today's check does not hold them. An unpriced token the wallet itself sent, or that arrived in a transaction the wallet sent, stays unpriced. Tokens the owner wants kept are listed by `network:address` in `config/config.json` → `spamFilter.keepTokens` and are never labelled spam (owner, 21 Dec 2026: SBX on Ethereum, CHOG and DAK on Monad).

## Spam transactions

A transaction the wallet did not send is spam when it only moved zero amounts of the wallet's tokens (address poisoning: a third party calls `transferFrom(wallet, look-alike address, 0)`) or only moved spam tokens. Transactions the wallet sent are never spam, because their gas is real.

On the test wallet this removes 64 fake tokens and about 76 poisoning transactions on Ethereum alone, which would otherwise show over $300,000 leaving the wallet.
