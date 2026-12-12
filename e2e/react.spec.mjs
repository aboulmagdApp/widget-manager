import { test, expect, menuItem, dockItem, panel, width, dragResize } from './helpers.mjs';

test.beforeEach(({ page }) => page.goto('http://localhost:4174'));

test('multiple widgets, group policy, state preservation, custom shell', async ({ page }) => {
  await menuItem(page, 'search').click();
  await page.getByLabel('Order number').fill('314');
  await menuItem(page, 'drawing').click();
  await page.getByRole('button', { name: 'drawing clicks: 0' }).click();
  await expect(panel(page, 'search')).toBeVisible(); // different group
  await expect(page.getByTestId('status')).toHaveText('Active: drawing · Open: 2');

  await menuItem(page, 'measurement').click(); // same group as drawing
  await expect(panel(page, 'drawing')).toBeHidden();
  await expect(panel(page, 'measurement')).toHaveClass(/custom/);

  await dockItem(page, 'drawing').click();
  await expect(page.getByRole('button', { name: 'drawing clicks: 1' })).toBeVisible();

  await page.getByRole('button', { name: 'Show order' }).click();
  await expect(panel(page, 'order-details')).toContainText('314');
  await expect(menuItem(page, 'order-details').locator('.mwm-badge')).toHaveText('new');

  await panel(page, 'search').getByRole('button', { name: 'Close' }).click();
  await menuItem(page, 'search').click();
  await expect(page.getByLabel('Order number')).toHaveValue('');
});

test('LTR resize: pointer and keyboard, clamped, content and width kept', async ({ page }) => {
  await menuItem(page, 'search').click();
  const search = panel(page, 'search');
  await page.getByLabel('Order number').fill('77');
  expect(await width(search)).toBe(360);

  await dragResize(page, 'search', 100);
  expect(await width(search)).toBe(460);
  await dragResize(page, 'search', -600);
  expect(await width(search)).toBe(320);
  await search.getByRole('separator').press('ArrowRight');
  expect(await width(search)).toBe(336);
  await search.getByRole('separator').press('End');
  expect(await width(search)).toBe(640);

  await search.getByRole('button', { name: 'Minimize' }).click();
  await dockItem(page, 'search').click();
  expect(await width(search)).toBe(640);
  await expect(page.getByLabel('Order number')).toHaveValue('77');
});
