import { test, expect, type Locator, type Page } from '@playwright/test';
import { combinedExample } from '../src/example';
import { protocolLogoIds } from '../src/ProtocolLogo';
import { hyperliquidFixture } from './fixtures/hyperliquid';
import { ryskFixture } from './fixtures/rysk';

const lenders = ['aave-v3', 'aave-v4', 'morpho', 'compound', 'fluid', 'euler', 'spark', 'lido-lend', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'];
const position = combinedExample.protocols.flatMap(p => p.positions).find(p => p.debtUsd)!;
const wallet = {
  ...combinedExample, hyperliquid: hyperliquidFixture, rysk: [ryskFixture],
  protocols: [...lenders, 'new-lender'].map(id => ({ id, name: id === 'new-lender' ? 'New lender' : id, status: 'ok', coverage: 'Test coverage', positions: [{ ...position, id: `${id}-position` }] })),
};
async function open(page: Page, section: string) {
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: wallet }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: wallet.address, status: 'ok', aprStatus: 'ok', updatedAt: wallet.updatedAt, networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.route('**/api/pendle-safety-assets/*', r => r.fulfill({ json: { markets: [] } }));
  await page.goto(`/?section=${section}`);
  await page.getByLabel('Wallet address', { exact: true }).fill(wallet.address);
  await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
}
async function showsLogo(place: Locator, id: string) {
  const picture = place.locator('.protocol-logo img').first();
  await picture.scrollIntoViewIfNeeded();
  await expect(picture).toHaveAttribute('src', new RegExp(`/protocol-logos/${id}\\.webp$`));
  await expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
}

test('the positions table and every protocol card show the protocol’s logo', async ({ page }) => {
  await open(page, 'overview');
  expect(lenders.filter(id => !protocolLogoIds.includes(id))).toEqual([]);
  const rows = page.locator('.position-data-row');
  await expect(rows).toHaveCount(lenders.length + 1);
  for (const id of lenders) await showsLogo(rows.filter({ has: page.getByText(id, { exact: true }) }), id);
  await expect(rows.filter({ hasText: 'New lender' }).locator('.protocol-logo')).toHaveText('N');
  await showsLogo(page.locator('.protocol.hyperliquid'), 'hyperliquid');
  await showsLogo(page.getByRole('region', { name: 'Rysk Finance' }), 'rysk');
  await page.getByRole('button', { name: 'Protocol view' }).click();
  for (const id of lenders) await showsLogo(page.locator(`article.protocol.${/^\d/.test(id) ? `\\3${id[0]} ${id.slice(1)}` : id}`).first(), id);
});

test('alerts show the protocol’s logo', async ({ page }) => {
  await open(page, 'alerts');
  for (const id of ['aave-v4', 'morpho', 're-protocol']) await showsLogo(page.locator(`article.alert-position.${id}`), id);
});
