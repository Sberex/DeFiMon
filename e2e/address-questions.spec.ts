import { test, expect, type Page } from '@playwright/test';
import { example } from '../src/example';
import type { QuestionsReply } from '../src/address-questions';
import { losses, positionStatements } from '../tests/fixtures/history-report';
import { statementTotals, type Lines, type StatementMonth } from '../src/manifest';
import { WALLET_MONTHS_VERSION, type WalletMonthsReport } from '../src/wallet-months';
// Monthly questions about addresses (docs/history/address-questions.md). Every address, amount and answer here is made up.
const address = example.address.toLowerCase(), friend = `0x${'27'.repeat(20)}`, hot = `0x${'45'.repeat(20)}`;
const month = (m: string, opening: number, closing: number, lines: Lines): StatementMonth => ({ month: m, opening, closing, lines, evidence: {}, totals: statementTotals(lines), unclassifiedIn: 0, unclassifiedOut: 0, flowDays: 0 });
const row = (m: string, start: number, end: number) => ({ month: m, days: 30, partial: false, netValueStart: start, netValueEnd: end, moneyInOut: 0, market: 0, income: { interestEarned: 0, interestPaid: 0, savingsYield: 0, rewards: 0, swapsAndGas: 0, bridgeCosts: 0, total: 0 }, unexplained: 0, aprPct: null, expected: null, earnedFromRates: 0, counts: {}, liquidations: 0 });
/** The same wallet before and after its owner answered: only the lines and the counts differ. */
const report = (answered: boolean): WalletMonthsReport => ({
  version: WALLET_MONTHS_VERSION, address, generatedAt: answered ? '2026-12-02T03:00:00.000Z' : '2026-12-02T02:00:00.000Z', from: '2026-10-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z',
  anchor: { savedAt: '2026-12-01T00:00:00.000Z', file: 'fresh wallet check' }, networks: ['ethereum'], columns: ['2026-10-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'],
  netValueByChain: [], months: [row('2026-10', 1000, 6100), row('2026-11', 6100, 13000)], holdings: [], positionRates: [], transactions: { total: 4, byCategory: {}, spamRemoved: 0, byNetwork: { ethereum: 4 } }, bridges: { pairs: 0, byMethod: {}, costUsd: 0, unmatched: [] },
  coverage: { notRebuilt: [], priceGaps: [], rateSources: {}, unmodeledRates: [], unpricedTokens: [], nativeCheck: {}, notes: [], measured: { read: 4, failed: 0 } }, rules: 'DM-1 0.4', positionStatements: positionStatements().slice(0, 0), losses: { ...losses(), kinds: [], events: [], swaps: [], bridges: [] },
  statement: [month('2026-10', 1000, 6100, { 'deposit-interest': 100, ...(answered ? { 'own-accounts': 5000 } : { 'unexplained-in': 5000 }) }), month('2026-11', 6100, 13000, { ...(answered ? { 'living-expenses': -2000, 'money-in': 8900 } : { 'unexplained-in': 8900, 'unexplained-out': -2000 }) })],
  questions: answered ? { answersAt: '2026-12-02T02:30:00.000Z', now: 0, later: 0, notExplained: 0, months: {}, changed: ['2026-10', '2026-11'] } : { answersAt: null, now: 2, later: 1, notExplained: 15900, months: { '2026-10': 1, '2026-11': 2 }, changed: [] },
});
const payment = (id: string, day: string, usd: number, from: string) => ({ id, time: `2026-${day}T12:00:00.000Z`, network: 'ethereum' as const, hash: `0x${id}`, usd, coins: `${usd.toLocaleString('en-US')} USDC`, address: from });
const reply = (): QuestionsReply => ({ address, waiting: false, now: 2, money: { total: 15900, notExplained: 15900 }, left: { in: { usd: 100, payments: 1 }, out: { usd: 0, payments: 0 } }, questions: [
  { id: 'who|address', key: `address:${friend}`, kind: 'who', name: null, addresses: [friend], usd: 8000, parts: [{ direction: 'in', usd: 8000, payments: [payment('a2', '11-05', 3000, friend), payment('a1', '11-20', 5000, friend)] }] },
  { id: 'who|kraken', key: 'exchange:Kraken', kind: 'who', name: 'Kraken', addresses: [hot, `0x${'46'.repeat(20)}`], usd: 7000, parts: [{ direction: 'in', usd: 5000, payments: [payment('b1', '10-05', 5000, hot)] }, { direction: 'out', usd: 2000, payments: [payment('b2', '11-07', 2000, hot)] }] },
  { id: 'who|later', key: `address:${hot}`, kind: 'who', name: null, addresses: [hot], usd: 800, parts: [{ direction: 'in', usd: 800, payments: [payment('c1', '11-09', 800, hot)] }] } ] });

/** The page hears about the finished rebuild only once `rebuilt` is settled, so a test can first look at what it says until then. */
async function open(page: Page, save: (body: unknown) => { status: number; json: unknown }, rebuilt = Promise.resolve()) {
  let answered = false, started = 0; const wallet = { address, lastCheckedAt: '2026-12-02T02:00:00.000Z', manualLiquidationPrices: [], historySchedule: { enabled: true, intervalHours: 24, enabledAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z' } };
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
  await page.route('**/api/wallet-history/*/recent', r => r.fulfill({ json: { address, since: '2026-12-02T00:00:00.000Z', checkedAt: '2026-12-02T00:00:00.000Z', rows: [], failedNetworks: [] } }));
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet, persistence: { mode: 'drive', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', r => r.fulfill({ json: report(answered) }));
  await page.route('**/api/wallet-history/*/questions', r => r.fulfill({ json: answered ? { ...reply(), now: 0, questions: [], money: { total: 15900, notExplained: 0 } } : reply() }));
  await page.route('**/api/wallet-history/*/progress', async r => { if (!started) return r.fulfill({ status: 404, json: {} }); await rebuilt; answered = true;
    return r.fulfill({ json: { version: 1, address, status: 'done', step: 'Done', percent: 100, startedAt: new Date(started + 1000).toISOString(), updatedAt: new Date(started + 2000).toISOString(), finishedAt: new Date(started + 2000).toISOString(), from: '2026-10-01T00:00:00.000Z', networks: [{ network: 'ethereum', step: 'done' }] } }); });
  await page.route('**/api/wallet-history/*/answers', r => { const a = save(r.request().postDataJSON()); if (a.status === 200) started = Date.now(); return r.fulfill(a); });
  await page.goto(`/?wallet=${example.address}&section=history`);
  const panel = page.getByRole('region', { name: 'Questions about your money' }); await expect(panel.getByRole('heading', { name: 'Who is behind this money?' })).toBeVisible(); return panel;
}
for (const [name, width, height] of [['a computer', 1280, 900], ['a phone', 390, 844]] as const) test(`the owner answers with taps on ${name}, and History shows only the effect`, async ({ page }) => {
  await page.setViewportSize({ width, height }); const sent: unknown[] = []; let finish = () => {}; const rebuilt = new Promise<void>(resolve => { finish = resolve; });
  const panel = await open(page, body => { sent.push(body); return { status: 200, json: { saved: true, rebuild: 'started', requestedAt: Date.now() } }; }, rebuilt);
  const months = page.getByRole('region', { name: 'Months', exact: true }), statement = page.getByRole('region', { name: 'Statement', exact: true });
  await expect(panel).toContainText('$15,900 came from or went to people'); await expect(months).toContainText('Waiting for 2 answers'); await expect(statement).toContainText('Not explained yet'); await expect(panel).toContainText('DeFiMon has 4 questions, largest first. The first 3 explain most of it.');
  await panel.getByRole('button', { name: 'Yes, ask me' }).click();
  await expect(panel.getByRole('heading', { name: 'Whose address is this?' })).toBeFocused(); await expect(panel).toContainText('Question 1 of 4'); await expect(panel.getByRole('link', { name: friend })).toHaveAttribute('href', `https://etherscan.io/address/${friend}`);
  // One of the two payments was for something else.
  await expect(panel.getByRole('button', { name: 'Check my answer' })).toBeDisabled(); await panel.getByText('Another person or a shop').click(); await expect(panel).toContainText('It never counts as earnings.');
  const tap = (await panel.locator('.questions-choices label').first().boundingBox())!; expect(tap.height).toBeGreaterThanOrEqual(56);
  await panel.getByText('See the 2 payments, largest first').click(); await expect(panel.getByRole('checkbox').first()).toHaveAccessibleName(/20 Nov 2026, \$5,000/); await panel.getByRole('checkbox', { name: /5 Nov 2026, \$3,000/ }).uncheck(); await expect(panel.getByRole('button', { name: 'Check my answer' })).toBeDisabled();
  await panel.getByLabel('What was the payment of 5 Nov 2026, $3,000?').selectOption({ label: 'New money, such as salary' }); await panel.getByRole('button', { name: 'Check my answer' }).click();
  await expect(panel.getByRole('heading', { name: 'Check your answer' })).toBeFocused(); await expect(panel.locator('.questions-money')).toHaveText('Not explained now$15,900After you save$7,900'); await expect(panel).toContainText('Only the owner can see and change it later, after signing in with this wallet.'); await panel.screenshot({ path: `test-results/questions-check-${width}.png` });
  await panel.getByRole('button', { name: 'Save my answer' }).click();
  // Saved on its own. The rebuild waits, and the next question goes on with the count.
  await expect(panel.getByRole('heading', { name: 'Your answer is saved' })).toBeFocused(); await expect(panel).toContainText('3 questions and 1 small payment are left, $7,900 in all.'); await panel.screenshot({ path: `test-results/questions-next-${width}.png` });
  await panel.getByRole('button', { name: 'Next question' }).click(); await expect(panel).toContainText('Question 2 of 4'); await expect(panel.getByRole('heading', { name: 'What is the money from Kraken?' })).toBeVisible(); await expect(panel.locator('.questions-part')).toHaveCount(1); await panel.screenshot({ path: `test-results/questions-in-${width}.png` });
  await panel.getByRole('group', { name: /Came in/ }).getByText('Mine, another wallet or account').click(); await panel.getByRole('button', { name: 'Next' }).click();
  // Money that went out is a question of its own.
  await expect(panel).toContainText('Question 3 of 4'); await expect(panel.getByRole('heading', { name: 'What is the money sent to Kraken?' })).toBeFocused(); await expect(panel.locator('.questions-part')).toHaveCount(1); await panel.getByRole('group', { name: /Went out/ }).getByText('I don’t know').click(); await panel.screenshot({ path: `test-results/questions-out-${width}.png` }); await panel.getByRole('button', { name: 'Check my answers' }).click(); await expect(panel).toContainText('Questions 2 and 3 of 4');
  // An answer can be changed until it is saved.
  await panel.getByRole('button', { name: 'Change the answer about Kraken' }).last().click(); await panel.getByRole('group', { name: /Went out/ }).getByText('My living expenses').click(); await panel.getByRole('button', { name: 'Check my answers' }).click(); await panel.getByRole('button', { name: 'Save my answers' }).click();
  await panel.getByRole('button', { name: 'One answer for everyone who is left' }).click(); await panel.getByText('Another person or a shop').click(); await panel.getByRole('button', { name: 'Check my answers' }).click(); await expect(panel.locator('.questions-money')).toContainText('After you save$0');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await panel.getByRole('button', { name: 'Save my answers' }).click(); await expect(panel.getByRole('heading', { name: 'Your answers are saved' })).toBeVisible();
  expect(sent).toEqual([{ answers: [{ question: 'who|address', parts: [{ direction: 'in', answer: 'person', except: [{ payment: 'a2', answer: 'new-money' }] }] }], more: true }, { answers: [{ question: 'who|kraken', parts: [{ direction: 'in', answer: 'mine' }, { direction: 'out', answer: 'living' }] }], more: true }, { answers: [], rest: [{ direction: 'in', answer: 'person' }] }]);
  finish();
  // The rebuild is done: the months show the effect, no question is left, and nothing on the device knows an answer.
  await expect(months).toContainText('Changed by saved answers'); await expect(months).not.toContainText('Waiting for'); await expect(statement).toContainText('Living expenses'); await expect(statement).not.toContainText('Not explained yet');
  await expect(panel).toContainText('Saved answers changed October 2026 and November 2026.'); await expect(panel.getByRole('button')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.cookie]))).not.toMatch(/living|new-money|kraken/i);
});
test('someone else sees no questions, and a failed save keeps the answers on the screen', async ({ page }) => {
  const panel = await open(page, () => ({ status: 503, json: { error: 'Nothing was saved, because the storage did not answer. Try again in a few minutes.' } }));
  await panel.getByRole('button', { name: 'No', exact: true }).click(); await expect(panel).toContainText('This money stays under “not explained yet”.'); await expect(panel.getByRole('radio')).toHaveCount(0);
  await panel.getByRole('button', { name: 'It is my wallet' }).click(); await panel.getByRole('button', { name: 'Yes, ask me' }).click(); await panel.getByText('I don’t know').click(); await panel.getByRole('button', { name: 'Check my answer' }).click();
  await panel.getByRole('button', { name: 'Save my answer' }).click(); await expect(panel.getByRole('alert')).toHaveText('Nothing was saved, because the storage did not answer. Try again in a few minutes.');
  await expect(panel).toContainText('I don’t know'); await expect(panel.getByRole('button', { name: 'Save my answer' })).toBeEnabled();
});
for (const [name, width, height] of [['a computer', 1280, 900], ['a phone', 390, 844]] as const) test(`a half-answered question is kept for later on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); let draft: { savedAt: string; questions: unknown[] } | null = null, down = true; const sent: unknown[] = [];
  await page.route('**/api/wallet-history/*/draft', r => { if (r.request().method() === 'GET') return r.fulfill(draft ? { json: draft } : { status: 404, json: { error: 'There is no draft any more. Load the page again.' } });
    if (down) return r.fulfill({ status: 503, json: { error: 'The draft was not changed, because the storage did not answer. Try again in a few minutes.' } });
    const { basedOn, questions } = r.request().postDataJSON() as { basedOn: string | null; questions: unknown[] }; expect(basedOn).toBe(draft?.savedAt ?? null); draft = questions.length ? { savedAt: '2026-12-03T09:00:00.000Z', questions } : null; return r.fulfill({ json: { savedAt: draft?.savedAt ?? null } }); });
  const panel = await open(page, body => { sent.push(body); return { status: 200, json: { saved: true, rebuild: 'later', draft: '2026-12-03T09:00:00.000Z' } }; }), later = panel.getByRole('button', { name: 'Save and finish later' });
  await page.route('**/api/wallet-history/*/questions', r => r.fulfill({ json: { ...reply(), ...(draft ? { draft: draft.savedAt } : {}) } }));
  await panel.getByRole('button', { name: 'Yes, ask me' }).click(); await expect(later).toHaveCount(0);
  await panel.getByText('Another person or a shop').click(); await panel.getByText('See the 2 payments, largest first').click(); await panel.getByRole('checkbox', { name: /5 Nov 2026, \$3,000/ }).uncheck();
  await expect(panel).toContainText('Anyone who enters this wallet address can open the draft'); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); await panel.screenshot({ path: `test-results/questions-later-${width}.png` });
  await later.click(); await expect(panel.getByRole('alert')).toContainText('The draft was not changed'); await expect(panel.getByRole('checkbox', { name: /5 Nov 2026/ })).not.toBeChecked();
  down = false; await later.click(); await expect(panel.getByRole('heading', { name: 'Your draft is saved' })).toBeFocused(); expect(sent).toEqual([]);
  // After a reload the choices come back as they were.
  await page.reload(); await expect(panel).toContainText('You saved a draft on 3 Dec 2026'); await panel.screenshot({ path: `test-results/questions-draft-${width}.png` }); await panel.getByRole('button', { name: 'Continue my answers' }).click();
  await expect(panel.getByRole('radio', { name: 'Another person or a shop' })).toBeChecked(); await expect(later).toHaveCount(0); await panel.getByText('See the 2 payments, largest first').click(); await expect(panel.getByRole('checkbox', { name: /5 Nov 2026/ })).not.toBeChecked(); await expect(panel.getByRole('button', { name: 'Check my answer' })).toBeDisabled();
  // Another question is answered for good, and the half-answered one is not lost on the way. One rebuild starts when the owner stops.
  let rebuilds = 0; await page.route('**/api/wallet-history/*/progress', r => r.fulfill({ status: 404, json: {} })); await page.route('**/api/wallet-history/*/rebuild', r => { rebuilds++; return r.fulfill({ status: 503, json: { error: 'x' } }); });
  await panel.getByRole('button', { name: 'Skip for now' }).click(); await panel.getByRole('group', { name: /Came in/ }).getByText('I don’t know').click(); await panel.getByRole('button', { name: 'Next' }).click(); await panel.getByRole('group', { name: /Went out/ }).getByText('I don’t know').click(); await panel.getByRole('button', { name: 'Check my answers' }).click(); await panel.getByRole('button', { name: 'Save my answers' }).click();
  await expect(panel).toContainText('1 question has choices that are not final. They stay in your draft.'); expect(rebuilds).toBe(0); await panel.getByRole('button', { name: 'Stop and correct my history' }).click(); await expect(panel).toContainText('at the next daily rebuild'); await expect(panel).toContainText('2 questions are left.'); expect(rebuilds).toBe(1);
  await page.reload(); await panel.getByRole('button', { name: 'Delete the draft' }).click(); await panel.getByRole('button', { name: 'Yes, delete it' }).click(); await expect(panel.getByRole('button', { name: 'Yes, ask me' })).toBeVisible(); expect(draft).toBeNull();
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]))).not.toMatch(/person|who\|/);
});
for (const [name, width, height] of [['a computer', 1280, 900], ['a phone', 390, 844]] as const) test(`each small payment has its own choice on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); const sent: unknown[] = [], panel = await open(page, body => { sent.push(body); return { status: 200, json: { saved: true, rebuild: 'next-daily' } }; });
  const small = { id: 'small', key: 'small', kind: 'small' as const, name: null, addresses: [], usd: 170.4, parts: [{ direction: 'in' as const, usd: 120.4, payments: [{ ...payment('d1', '10-02', 100, friend), name: 'Kraken' }, payment('d2', '10-03', 20, friend), payment('d3', '10-04', 0.4, hot)] }, { direction: 'out' as const, usd: 50, payments: [payment('d4', '10-06', 50, hot)] }] };
  // The month's questions are answered and no other is left: the small payments still are.
  await page.route('**/api/wallet-history/*/months', r => { const x = report(false); return r.fulfill({ json: { ...x, questions: { ...x.questions!, now: 0, later: 0, small: 4, months: {} } } }); });
  await page.route('**/api/wallet-history/*/questions', r => r.fulfill({ json: { ...reply(), now: 0, questions: [small], left: { in: { usd: 0, payments: 0 }, out: { usd: 0, payments: 0 } } } }));
  await page.reload(); await expect(panel).toContainText('Only small payments are left: 4 payments, $170 in all.'); await panel.getByRole('button', { name: 'Yes, ask me now' }).click();
  await expect(panel).toContainText('Question 1 of 2'); await expect(panel.getByRole('heading', { name: 'What were these small payments that came in?' })).toBeFocused(); await expect(panel.getByRole('combobox')).toHaveCount(3); await expect(panel.getByRole('checkbox')).toHaveCount(0); await expect(panel).toContainText('from Kraken');
  await panel.getByLabel('What was the payment of 2 Oct 2026, $100?').selectOption({ label: 'Mine, another wallet or account' }); await expect(panel).toContainText('2 payments still need an answer.'); await expect(panel.getByRole('button', { name: 'Next' })).toBeDisabled();
  await panel.getByLabel('What was the payment of 3 Oct 2026, $20?').selectOption({ label: 'New money, such as salary' }); await panel.locator('.questions-part').scrollIntoViewIfNeeded(); await panel.screenshot({ path: `test-results/questions-small-${width}.png` }); await panel.getByLabel('What was the payment of 4 Oct 2026, $0.40?').selectOption({ label: 'I don’t know' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); await panel.getByRole('button', { name: 'Next' }).click();
  await panel.getByText('My living expenses', { exact: true }).first().click(); await panel.getByRole('button', { name: 'Check my answers' }).click(); await expect(panel).toContainText('Each payment has its own answer'); await expect(panel).toContainText('4 Oct 2026, $0.40: I don’t know');
  await panel.getByRole('button', { name: 'Save my answers' }).click(); await expect(panel.getByRole('heading', { name: 'Your answers are saved' })).toBeVisible();
  expect(sent).toEqual([{ answers: [{ question: 'small', parts: [{ direction: 'in', answer: 'mine', except: [{ payment: 'd1', answer: 'mine' }, { payment: 'd2', answer: 'new-money' }, { payment: 'd3', answer: 'unknown' }] }, { direction: 'out', answer: 'living' }] }] }]);
});
