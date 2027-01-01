import { test, expect, type Page } from '@playwright/test';
import config from '../config/config.json' with { type: 'json' };
// The popup that offers the report (docs/website/market-outlook.md). The days are the owner's to change, so they are read from the config.
test.use({ storageState: { cookies: [], origins: [] } });
const day = (n: number, time: string) => new Date(`${String(n).replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')}T${time}Z`), last = day(config.marketReport.popupLastDay, '23:00:00');
const offer = (page: Page) => page.getByRole('dialog', { name: 'Bitcoin and Ether: 2027 outlook' });

for (const [name, width, height] of [['a computer', 1280, 900], ['a phone', 390, 844], ['a small phone', 320, 568]] as const) test(`a new visitor sees the offer once on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await page.clock.setFixedTime(last); await page.goto('/'); await expect(offer(page)).toBeVisible(); await page.locator('.report-offer img').evaluate((i: HTMLImageElement) => i.decode());
  for (const control of [offer(page).getByRole('link', { name: 'Get the report' }), offer(page).getByRole('button', { name: 'Skip' }), offer(page).getByRole('button', { name: 'Close' })]) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await offer(page).evaluate(d => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); await page.screenshot({ path: `test-results/report-offer-${width}.png` });
  // Opened again without an answer: asked again. After "Skip" never.
  await page.reload(); await offer(page).getByRole('button', { name: 'Skip' }).click(); await expect(offer(page)).toHaveCount(0); await page.getByRole('button', { name: /Explore an example/ }).click(); await page.reload(); await expect(page.getByRole('heading', { name: 'Simple view', level: 1 })).toBeVisible(); await expect(offer(page)).toHaveCount(0);
});
for (const [way, act] of [['the cross', (p: Page) => offer(p).getByRole('button', { name: 'Close' }).click()], ['Escape', (p: Page) => p.keyboard.press('Escape')], ['a click beside it', (p: Page) => p.mouse.click(5, 5)]] as const) test(`${way} closes the offer for good`, async ({ page }) => {
  await page.clock.setFixedTime(last); await page.goto('/?section=cookbook'); await expect(offer(page)).toBeVisible(); await act(page); await expect(offer(page)).toHaveCount(0); await page.reload(); await expect(page.getByRole('heading', { name: 'Cookbook', level: 1 })).toBeVisible(); await expect(offer(page)).toHaveCount(0);
});
test('“Get the report” leads to the page of the report, and the offer does not come back', async ({ page }) => {
  await page.clock.setFixedTime(last); await page.goto('/'); await offer(page).getByRole('link', { name: 'Get the report' }).click(); await expect(page).toHaveURL(/\/marketoutlook\/?$/); await expect(page.getByRole('button', { name: 'Sign in with wallet to get the report' })).toBeVisible(); await expect(offer(page)).toHaveCount(0); await page.goto('/'); await expect(page.getByRole('heading', { name: 'Simple view', level: 1 })).toBeVisible(); await expect(offer(page)).toHaveCount(0);
});
test('there is no offer before the first day or after the last one', async ({ page }) => {
  for (const at of [new Date(day(config.marketReport.popupFirstDay, '00:00:00').getTime() - 1000), new Date(last.getTime() + 3_600_000)]) { await page.clock.setFixedTime(at); await page.goto('/'); await expect(page.getByRole('heading', { name: 'Simple view', level: 1 })).toBeVisible(); await expect(offer(page)).toHaveCount(0); }
});
