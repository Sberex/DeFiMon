# Monthly questions: who is behind each address

**Status: built** (step 4 of the [Manifest](../accounting/defimon-manifest.md)). The questions stand at the top of History.

The chain shows where money went, but not why. DeFiMon asks about the few addresses only the wallet's owner can explain, for any wallet:
after the first History build, and again after each new month if something new appeared.

Tried on the last months of six public wallets on 24 December 2026, on the networks each uses most, with nothing answered yet:

| Net value | Money from and to people and exchanges | Asked in the first month | Explained by them | Questions for 95% |
|---|---|---|---|---|
| under $200 | $982 | 3 | 100% | 3 |
| $34,000, 20 different contacts | $142,000 | 3 | 54% | 13 |
| $136,000 | $70,000 | 2 | 97% | 2 |
| $770,000 | $1.0 million | 3 | 100% | 3 |
| $5.0 million | $5.2 million | 2 | 96% | 2 |
| $5.5 million, a business with 25 open questions | $18.7 million | 3 | 53% | 13 |

Three questions are enough for most wallets. One with many contacts needs a few months, a longer sitting, or one answer for everyone left.
The trials covered 3 to 19 months. A history of many years has more to ask about.

## Rules for asking

1. **DeFiMon works first.** Contracts, bridges and exchanges with a public name tag are recognized before anything is asked. A tag says which
   exchange it is, not whose account it is, so DeFiMon never assumes that it is the owner's.
2. **One question per owner of addresses.** All addresses of one exchange make one question. A payment that stands out is asked about on its
   own: it is more than twice the largest one before it in that direction, or the first in a new kind of coin (dollars, euros, BTC, ETH, other).
   One exchange can carry different kinds of money.
3. **Largest first, three needed a month at most.** An address is asked about from $500 or 1% of net value, whichever is smaller, so small wallets get
   questions too. The questions stop once 95% of the money is explained. The rest waits for the next month.
   Everything smaller comes last, as a list in which each payment has its own choice, or one answer for all of them. An answer covers the later
   small payments of that sender too, unless their payments got different answers. When only small payments are left, the page offers them once
   they add up to an amount worth a question.
4. **Show, don't ask to type.** Each question gives the full address, the amounts and the dates. The owner taps an answer. The list of payments
   can be opened, largest first, and a payment that was for something else can be unticked and answered on its own.
5. **Never offer a look-alike.** Addresses that copy the first and last characters of a real one are left out and marked as spam. If real money
   went to one of them, the loss still counts.
6. **"I don't know" is a good answer.** The money stays under Not explained yet. Nothing is guessed.
7. **No answer can create income.** Answers only move money between the lines below. They can't set a price or prove that an app still owes money.
8. **Ask once.** An answer covers past and future payments. Once saved, only the signed-in owner can see or change it. A new question appears only for a new
   address, a payment that stands out, or money that starts to flow the other way.

| Answer | Money that came in | Money that went out |
|---|---|---|
| Mine, another wallet or account | Moved between your own accounts | Moved between your own accounts |
| New money, such as salary | New money | Not offered |
| Living expenses | Taken off Living expenses (a refund) | Living expenses |
| Another person or a shop | Money in | Money out |
| An app or an investment | Investments paid back | Invested where DeFiMon can't look, at what was paid |
| I don't know, or not answered | Not explained yet: came in | Not explained yet: went out |

The first five lines belong to External capital and the last one to Not classified. None of them is income or a cost of the strategy, so an
answer never changes what the wallet earned, its profit or its return. An app or an investment has no known value today, and the page says so.

## The monthly round

1. **Rebuild.** History adds the finished month, or an older month when the owner presses "Add one more month".
2. **Explain alone.** Contracts, bridges, tagged exchanges and spam are sorted without asking. Smart-contract wallets, such as a Safe, count as
   people and not as apps.
3. **Use earlier answers.** Money from and to known addresses goes to its line automatically.
4. **Look for something new:** a new address, a payment that stands out, or a known address where money now flows the other way.
5. **Add what waited.** Small unknown amounts from earlier months are added up for each address. The question comes once they reach the limit.
6. **Wait for up to three answers,** largest first. The page shows all open questions with their total number, and says how many explain most of
   the money. A month with nothing new asks nothing.
7. **Correct the months.** When the owner stops, one rebuild moves the money in the new month and in earlier ones. A month that changed
   says so.
8. **Close the month.** It shows "Waiting for 2 answers" until every question is answered, also with "I don't know". The figures can be used
   meanwhile, with that money under Not explained yet. Open questions come back in the next round.

The rule for a payment that stands out was corrected by the trial. The first version, "more than twice the usual size", asked more questions and
still missed a large payment of another kind.

## For any wallet

- **Is this your wallet?** Anyone can look up any wallet in DeFiMon, so this comes before the first question. Someone who is not the owner sees no
  questions, and the money stays under Not explained yet.
- **Many contacts.** A business or a very active wallet needs three answers a month at most. The owner can go on with the others, or give one
  answer for everyone who is left.
- **No sharing between wallets.** Only public name tags are used for everyone. One owner's answer is never used for another wallet.

## Where the answers are kept

1. **One at a time: check, then save.** The page asks one question, such as "Question 2 of 28". Money that came in and money that
   went out are two questions, also for the same name; those two are checked and saved together. The answers are shown once more, where they can
   be changed, and are saved. Then the owner goes on with the next question or stops. The check screen also shows how much money is unexplained before
   and after. After saving, only the owner can see or change them, after [signing in](../operations/wallet-sign-in.md), and the screen says so first.
2. **Save and finish later.** The button keeps everything chosen so far as a draft, also a question that is only half answered. Next time the page
   offers "Continue my answers" and shows the choices again. A draft changes nothing in History. A question leaves it once its answer is saved
   for good, and "Delete the draft" deletes the file. "One answer for everyone left" is not part of a draft, because new questions may have come since.
3. **Google Drive only.** Each wallet has one private answers file in DeFiMon's Google Drive, beside its saved history. Nothing is kept on the
   person's device. If Google Drive can't be reached, nothing is saved and the person is asked to try again.
4. **Never in public.** Answers don't go to Google Analytics, or to GitHub, where the repository and the logs of its jobs are public. The rebuild
   runs there too, so it never prints an answer.
5. **Applied by the rebuild.** One rebuild starts when the owner stops or has answered everything, not after each answer, and every later rebuild reads the file too. If it can't start, or the owner just closes the page, the next daily one
   applies the answers. If it fails, the last good History stays and says that answers are waiting.
6. **Others see only the effect.** History shows the new totals and which months changed. No page or server reply returns a saved answer to anyone
   but the signed-in owner, and the transaction list doesn't say who is behind an address.
7. **"My answers"** stands on History once the owner has signed in. It lists every answer, largest first, with its payments. An answer can be changed
   as a whole or for single payments. A change replaces the old answer, uses up none of the three questions of a month, and waits for "Correct my history now"
   or the next daily rebuild. An answer that somebody gave without signing in is marked, so that the owner can check it.

Four limits remain for a wallet whose owner did not sign in and choose "Only me":

- **Totals are public.** Anyone who enters the wallet address sees them and can guess some answers.
- **Anyone can answer.** DeFiMon asks "Is this your wallet?" but checks it only for a signed-in owner, so a stranger could answer first. The owner sees that
  answer under "My answers" and can change it.
- **A draft is not secret.** Anyone who enters the wallet address can open, change or delete it until it is finished. The page says so beside the button.
- **DeFiMon keeps private information.** The [privacy page](https://sberex.github.io/DeFiMon/privacy.html) says what is saved and how a person can
  have it deleted.

## How it is built

| Part | File |
|---|---|
| The answers, the lines they choose, and the shape of every file and reply | `src/address-questions.ts` |
| Which exchange an address belongs to | `server/exchange-tags.ts`, `config/exchanges.json` |
| A customer's deposit address at an exchange | `server/tx-history/deposit-addresses.ts` |
| Sorting every payment and finding the questions | `server/tx-history/questions.ts` |
| Checking, adding and changing answers, and leaving out what was answered | `server/address-answers.ts` |
| Checking a draft and what of it is still open | `server/answer-draft.ts` |
| Reading the open questions and saving the answers | `server/wallet-months-store.ts`, `server/app.ts` |
| The questions on History | `src/AddressQuestions.tsx` |
| "My answers" on History | `src/MyAnswers.tsx` |
| Tests | `tests/address-questions.test.ts`, `e2e/address-questions.spec.ts` |

**Limits** stand in `config/config.json` under `manifest.questions`: 3 a month, $500, 1% of the period's largest net value (at least $1), 95%, and
twice the largest payment before it.

**Names of exchanges** come from the open tag service of the Blockscout explorer (`metadata.services.blockscout.com`, no key), which gives the names
explorers show. A name counts only when the tag also says that the wallet belongs to a company: exchange, hot wallet, cold wallet, deposit address or
fiat gateway. `config/exchanges.json` lists how each exchange is written there, and a few wallets the service doesn't know. What was looked up is kept
in `address-tags.json`; an address without a tag is looked up again after 30 days. If the service doesn't answer, the address is asked about by its
number. Only addresses are sent, never the wallet itself.

**Bridges.** Some bridges, such as Relay, pay out from an ordinary wallet of their own. Its tag says so. That money is not asked about: it came from
where DeFiMon can't look, unless the rebuild finds the other half on one of the wallet's own networks. Money from a network that this rebuild did not
read is treated the same way.

**Deposit addresses.** An address that got a payment worth a question, and passes everything it gets on to one exchange's own wallets, is a customer's
deposit address there. It joins that exchange's question.

**Copied addresses** have at least three of the same characters at the start and at the end as an address the wallet dealt with before, and at least
seven together. Money sent to one is the loss line `copied-address`, with its own advice in the loss log.

**Files** in the private Drive folder "DeFiMon wallet history months":

| File | Written by | Holds |
|---|---|---|
| `<wallet>-questions.json` | the rebuild, after the report | Every open question, largest first, how many of them are asked this month, and the payments behind the saved answers |
| `<wallet>-answers.json` | the server, when the owner saves | The answers. Only the signed-in owner can replace one |
| `<wallet>-draft.json` | the server, with "Save and finish later" | Choices that are not final. The rebuild never reads it |

`GET /api/wallet-history/<wallet>/questions` gives the open questions, less those answered since the rebuild, and says whether answers are waiting for
one. `POST /api/wallet-history/<wallet>/answers` checks every question and payment against that file, saves, and starts a rebuild. With `more: true` it saves only, because
another question follows. It answers
`{ saved, rebuild, requestedAt }`. An answered question is refused (409), and if Drive doesn't answer nothing is saved (503). The report itself
carries only counts (`questions`): how many are open in each month, and which months the newest answers changed.

`GET /api/wallet-history/<wallet>/answers` returns the saved answers with their payments, and `POST /api/wallet-history/<wallet>/answers/change` replaces one:
`{ basedOn, key, direction, answer, except }`, where `basedOn` is the `updatedAt` the page began with (409 when the answers changed since). Both are for the
signed-in owner only. A payment answered after the last rebuild has no amount yet; the reply only counts it (`unlisted`).

`GET /api/wallet-history/<wallet>/draft` returns the draft. `/questions` only says when it was saved. `POST` on the same address saves
`{ basedOn, questions }`, where `basedOn` is the time of the draft the page began with. If another window saved a newer one, it is refused (409). An
empty list of questions deletes the draft.

**When the answers can't be read** the rebuild stops, so that the last good History stays. The public job log says only that they could not be read.

**A question for later payments.** An answer about a person or an exchange also covers its next payments. One that stands out, or money that starts to
flow the other way, comes back as a new question. "One answer for everyone left" covers the open questions and the small amounts too. The small amounts are the question `small` in the
server's reply; it is put together from `left` in the questions file, whose `list` the rebuild writes since 30 December 2026. A payment whose
sender the chain does not name is never asked about on its own, and later ones like it are not covered.

**To delete someone's answers,** remove `<wallet>-answers.json`, and `<wallet>-draft.json` if there is one, from the Drive folder and rebuild the wallet's History.
