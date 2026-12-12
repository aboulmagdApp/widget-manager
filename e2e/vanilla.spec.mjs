import { test, expect, menuItem, dockItem, panel, width, dragResize } from './helpers.mjs';

test.beforeEach(({ page }) => page.goto('http://localhost:4173'));

test('open, minimize, restore from dock, close', async ({ page }) => {
  await menuItem(page, 'search').click();
  await expect(panel(page, 'search')).toBeVisible();
  await expect(panel(page, 'search')).toBeFocused();
  await expect(menuItem(page, 'search')).toHaveAttribute('aria-current', 'true');
  await page.getByRole('searchbox').fill('55');

  await menuItem(page, 'drawing').click();
  await expect(panel(page, 'search')).toBeHidden();
  await expect(dockItem(page, 'search')).toBeVisible();
  await expect(page.locator('#handlers')).toHaveText('drawing');

  await dockItem(page, 'search').click();
  await expect(page.getByRole('searchbox')).toHaveValue('55');
  await expect(page.locator('#handlers')).toHaveText('none');

  await panel(page, 'search').getByRole('button', { name: 'إغلاق' }).click();
  await expect(panel(page, 'search')).toHaveCount(0);
  await expect(menuItem(page, 'search')).toBeFocused();
});

test('widget communication with payloads', async ({ page }) => {
  await menuItem(page, 'search').click();
  await page.getByRole('searchbox').fill('42');
  await page.getByRole('button', { name: 'عرض الطلب' }).click();
  await expect(page.locator('#order-text')).toContainText('42');
  await page.getByRole('button', { name: /order 777/ }).click();
  await expect(page.locator('#order-text')).toContainText('777');
});

test('keyboard: arrows, Enter, Escape', async ({ page }) => {
  await menuItem(page, 'search').focus();
  await page.keyboard.press('ArrowDown');
  await expect(menuItem(page, 'drawing')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(page, 'drawing')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel(page, 'drawing')).toBeHidden();
  await expect(menuItem(page, 'drawing')).toBeFocused();
});

test('RTL: toolbar is on the right, panel adjacent to it', async ({ page }) => {
  await menuItem(page, 'search').click();
  const menu = await page.locator('#menu').boundingBox();
  const box = await panel(page, 'search').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(menu.x);
  expect(menu.x - (box.x + box.width)).toBeLessThan(20);
});

test('cleanup releases handlers and removes the UI', async ({ page }) => {
  await menuItem(page, 'measurement').click();
  await expect(page.locator('#handlers')).toHaveText('measurement');
  await page.getByRole('button', { name: 'Destroy widgets' }).click();
  await expect(page.locator('#handlers')).toHaveText('none');
  await expect(page.locator('.mwm-panel, .mwm-menu-item')).toHaveCount(0);
});

test('RTL resize: pointer and keyboard, clamped, kept across minimize', async ({ page }) => {
  await menuItem(page, 'search').click();
  const search = panel(page, 'search');
  expect(await width(search)).toBe(380);

  await dragResize(page, 'search', -100); // the free edge is on the left
  expect(await width(search)).toBe(480);
  await dragResize(page, 'search', 600);
  expect(await width(search)).toBe(320);
  await search.getByRole('separator').press('ArrowLeft');
  expect(await width(search)).toBe(336);
  await search.getByRole('separator').press('End');
  expect(await width(search)).toBe(800);

  await search.getByRole('button', { name: 'تصغير' }).click();
  await dockItem(page, 'search').click();
  expect(await width(search)).toBe(800);
});

test('resize never exceeds a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 700 });
  await menuItem(page, 'search').click();
  await panel(page, 'search').getByRole('separator').press('End');
  const box = await panel(page, 'search').boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(700);
  await expect(menuItem(page, 'search')).toBeInViewport();
});

test('a badge updates without disturbing the open panel', async ({ page }) => {
  await menuItem(page, 'search').click();
  await page.getByRole('searchbox').fill('12');
  await page.getByRole('button', { name: /order 777/ }).click();
  await expect(menuItem(page, 'order-details').locator('.mwm-badge')).toHaveText('1');
  await dockItem(page, 'search').click();
  await expect(page.getByRole('searchbox')).toHaveValue('12');
});
