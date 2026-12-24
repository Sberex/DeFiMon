# Monthly questions: who is behind each address

**Status: designed, not built.** The owner of DeFiMon decides when it is. It is the open part of step 4 of the [Manifest](defimon-manifest.md).

The chain shows where money went, but not why. DeFiMon will ask about the few addresses only the wallet's owner can explain, for any wallet:
after the first History build, and again after each new month if something new appeared. In a trial on real histories a handful of
questions explained over 99% of the money that only the owner can explain.

## Rules for asking

1. **DeFiMon works first.** Contracts, bridges and exchanges with a public name tag are recognized before anything is asked. A tag says which
   exchange it is, not whose account it is, so DeFiMon never assumes that it is the owner's.
2. **One question per owner of addresses.** All addresses of one exchange make one question. A payment that stands out is asked about on its
   own: it is more than twice the largest one before it in that direction, or the first in a new kind of coin (dollars, euros, BTC, ETH, other).
   One exchange can carry different kinds of money.
3. **Largest first, three a month at most.** An address is asked about from $500 or 1% of net value, whichever is smaller, so small wallets get
   questions too. The questions stop once 95% of the money is explained. The rest waits for the next month.
4. **Show, don't ask to type.** Each question gives the full address, the amounts and the dates. The owner taps an answer. The list of payments
   can be opened, and a payment that was for something else can be unticked and answered on its own.
5. **Never offer a look-alike.** Addresses that copy the first and last characters of a real one are left out and marked as spam. If real money
   went to one of them, the loss still counts.
6. **"I don't know" is a good answer.** The money stays under Not classified. Nothing is guessed.
7. **No answer can create income.** Answers only move money between the lines below. They can't set a price or prove that an app still owes money.
8. **Ask once.** An answer covers past and future payments. Once saved, it can't be seen or changed. A new question appears only for a new
   address, a payment that stands out, or money that starts to flow the other way.

| Answer | Money that came in | Money that went out |
|---|---|---|
| Mine, another wallet or account | Moved between own accounts | Moved between own accounts |
| New money | Its own line, or Money added | Not offered |
| Living expenses | Taken off Living expenses | Living expenses |
| Another person or a shop | Money added | Money withdrawn |
| An app or an investment | Investment paid back | Invested at cost, value Unknown until the app is supported |
| I don't know | Not classified | Not classified |

All these lines belong to External capital or Not classified. None of them is income or a cost of the strategy.

## The monthly round

1. **Rebuild.** History adds the finished month, or an older month when the owner presses "Add one more month".
2. **Explain alone.** Contracts, bridges, tagged exchanges and spam are sorted without asking. Smart-contract wallets, such as a Safe, count as
   people and not as apps.
3. **Use earlier answers.** Money from and to known addresses goes to its line automatically.
4. **Look for something new:** a new address, a payment that stands out, or a known address where money now flows the other way.
5. **Add what waited.** Small unknown amounts from earlier months are added up for each address. The question comes once they reach the limit.
6. **Ask up to three questions,** largest first. A month with nothing new asks nothing.
7. **Correct the months.** Saving the answers starts a rebuild, which moves the money in the new month and in earlier ones. A month that changed
   says so.
8. **Close the month.** It shows "Waiting for 2 answers" until every question is answered, also with "I don't know". The figures can be used
   meanwhile, with that money under Not classified. Open questions come back in the next round.

The rule for a payment that stands out was corrected by the trial. The first version, "more than twice the usual size", asked more questions and
still missed a large payment of another kind.

## For any wallet

- **Is this your wallet?** Anyone can look up any wallet in DeFiMon, so this comes before the first question. Someone who is not the owner sees no
  questions, and the money stays under Not classified.
- **Many contacts.** A business or a very active wallet still gets three questions a month at most. The owner can ask for more, or give one
  answer for everyone who is left.
- **No sharing between wallets.** Only public name tags are used for everyone. One owner's answer is never used for another wallet.

## Where the answers are kept

1. **Check, then save.** The answers are shown on one last screen, where they can be changed. It also shows how much money is unexplained before
   and after. After saving, they can't be seen or changed, and the screen says so first.
2. **Google Drive only.** Each wallet has one private answers file in DeFiMon's Google Drive, beside its saved history. Nothing is kept on the
   person's device. If Google Drive can't be reached, nothing is saved and the person is asked to try again.
3. **Never in public.** Answers don't go to Google Analytics, or to GitHub, where the repository and the logs of its jobs are public. The rebuild
   runs there too, so it never prints an answer.
4. **Applied by the rebuild.** Saving starts a rebuild, and every later rebuild reads the file too. If a rebuild can't start, the next daily one
   applies the answers. If it fails, the last good History stays and says that answers are waiting.
5. **Only the effect is visible.** History shows the new totals and which months changed. No page or server reply returns an answer, and the
   transaction list doesn't say who is behind an address.

Three limits remain, because DeFiMon has no login:

- **Totals are public.** Anyone who enters the wallet address sees them and can guess some answers.
- **Anyone can answer.** DeFiMon asks "Is this your wallet?" but can't check it, so a stranger could answer first, and that answer would stay.
- **DeFiMon keeps private information.** The privacy page must say what is saved and how a person can have it deleted.

## Done when

- No recognized contract appears in External capital, and the answers explain at least 95% of the remaining money, tried on wallets of different
  sizes.
- No page or server reply shows a saved answer.
- A month with nothing new asks nothing.
