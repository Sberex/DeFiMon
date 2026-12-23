import { test, expect, type Page } from '@playwright/test';
import { combinedExample } from '../src/example';

async function mockApi(page: Page) {
    let reads = 0;
    await page.route('**/api/portfolio/*', r => { reads++; return r.fulfill({ json: combinedExample }); });
    await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: combinedExample.address, status: 'ok', aprStatus: 'ok', updatedAt: combinedExample.updatedAt, networks: [] } }));
    await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
    await page.route('**/api/pendle-safety-assets/*', r => r.fulfill({ json: { markets: [] } }));
    await page.route('**/api/net-position*', r => r.fulfill({ json: {} }));
    return () => reads;
}
const sidebar = (page: Page) => page.locator('.institutional-sidebar');

test('loaded wallet and section survive section switches and a page reload', async ({ page }) => {
    const reads = await mockApi(page);
    await page.goto('/?section=overview');
    await page.getByLabel('Wallet address', { exact: true }).fill(combinedExample.address);
    await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
    await expect(page.locator('.consolidated-positions')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`wallet=${combinedExample.address}`));
    for (const section of ['Alerts', 'Cookbook', 'Risk assessment', 'Wallet overview']) await sidebar(page).getByRole('button', { name: section, exact: true }).click();
    await expect(page.locator('.consolidated-positions')).toBeVisible();
    expect(reads()).toBe(1);
    await sidebar(page).getByRole('button', { name: 'Alerts', exact: true }).click();
    await expect(page).toHaveURL(/section=alerts/);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alerts');
    await expect(page.getByLabel('Wallet address', { exact: true })).toHaveValue(combinedExample.address);
    await sidebar(page).getByRole('button', { name: 'Wallet overview', exact: true }).click();
    await expect(page.locator('.consolidated-positions')).toBeVisible();
    await expect(page).toHaveURL(/section=overview/);
    await sidebar(page).getByRole('button', { name: 'Simple view', exact: true }).click();
    await expect(page).not.toHaveURL(/section=/);
    expect(reads()).toBe(2);
});

test('an ENS name loads its wallet, from the search box and from a shared link', async ({ page }) => {
    const reads = await mockApi(page);
    await page.route('**/api/ens/*', r => r.request().url().endsWith('/free.eth')
        ? r.fulfill({ status: 404, json: { error: 'No wallet is linked to the name free.eth.' } })
        : r.fulfill({ json: { name: 'alice.eth', address: combinedExample.address } }));
    await page.goto('/?wallet=alice.eth&section=overview');
    await expect(page.getByText(`Loaded wallet: alice.eth (${combinedExample.address})`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`wallet=${combinedExample.address}`));
    const box = page.getByLabel('Wallet address', { exact: true });
    // A name without a wallet keeps the loaded wallet on screen.
    await box.fill('free.eth');
    await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'No wallet is linked to the name free.eth.' })).toBeVisible();
    await expect(page.locator('.consolidated-positions')).toBeVisible();
    expect(reads()).toBe(1);
    await box.fill('Alice.eth');
    await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
    await expect(box).toHaveValue('alice.eth');
    await expect.poll(reads).toBe(2);
    await expect(page.getByText('The input differs from the loaded wallet')).toHaveCount(0);
});

test('example mode does not put a wallet in the page address', async ({ page }) => {
    await mockApi(page);
    await page.goto(`/?wallet=${combinedExample.address}&section=overview`);
    await expect(page.locator('.consolidated-positions')).toBeVisible();
    await page.getByRole('button', { name: /Explore an example/ }).click();
    await expect(page).not.toHaveURL(/wallet=/);
});

test('a section removed by a new deploy shows a reload notice and keeps the wallet overview', async ({ page }) => {
    await mockApi(page);
    await page.route('**/assets/NetPosition-*.js', r => r.fulfill({ status: 404, body: '' }));
    await page.goto(`/?wallet=${combinedExample.address}&section=overview`);
    await expect(page.locator('.consolidated-positions')).toBeVisible();
    await sidebar(page).getByRole('button', { name: 'Net position', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'DeFiMon was updated' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload page' })).toBeVisible();
    await sidebar(page).getByRole('button', { name: 'Wallet overview', exact: true }).click();
    await expect(page.locator('.consolidated-positions')).toBeVisible();
});
