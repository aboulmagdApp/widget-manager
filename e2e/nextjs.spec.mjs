import { test, expect, menuItem, dockItem, panel, width, dragResize } from './helpers.mjs';

const BASE = 'http://localhost:3100';

test('server HTML contains the RTL toolbar', async ({ request }) => {
  const html = await (await request.get(`${BASE}/viewer`)).text();
  expect(html).toContain('dir="rtl"');
  expect(html).toContain('البحث المكاني');
  expect(html).toContain('role="toolbar"');
});

test('hydrates cleanly, loads widgets lazily, and interacts', async ({ page }, info) => {
  await page.goto(`${BASE}/viewer`, { waitUntil: 'networkidle' });
  const requests = [];
  page.on('request', (r) => r.url().endsWith('.js') && requests.push(r.url()));

  await menuItem(page, 'search').click();
  await expect(page.getByRole('tab', { name: 'برقم الطلب' })).toBeVisible();
  expect(requests.length, 'lazy chunk fetched on first open').toBeGreaterThan(0);

  await page.getByLabel('برقم الطلب').fill('900');
  const menu = await page.locator('.mwm-menu').boundingBox();
  const box = await panel(page, 'search').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(menu.x);
  await page.screenshot({ path: info.outputPath('viewer.png') });
  await dragResize(page, 'search', -120);
  expect(await width(panel(page, 'search'))).toBe(540);

  await page.getByRole('button', { name: 'عرض الطلب' }).click();
  await expect(panel(page, 'order-details')).toContainText('900');

  await menuItem(page, 'drawing').click();
  await expect(page.getByTestId('handlers')).toHaveText('drawing');
  await panel(page, 'drawing').getByRole('button', { name: 'تصغير' }).click();
  await expect(page.getByTestId('handlers')).toHaveText('none');
  await dockItem(page, 'search').click();
  await expect(page.getByLabel('برقم الطلب')).toHaveValue('900');
});

test('route navigation disposes the provider and starts fresh', async ({ page }) => {
  await page.goto(`${BASE}/viewer`, { waitUntil: 'networkidle' });
  await menuItem(page, 'measurement').click();
  await expect(page.getByTestId('handlers')).toHaveText('measurement');
  await page.getByRole('link', { name: 'الصفحة الرئيسية' }).click();
  await expect(page.locator('.mwm-menu')).toHaveCount(0);
  await page.getByRole('link', { name: 'فتح المستكشف' }).click();
  await expect(page.locator('.mwm-menu-item')).toHaveCount(4);
  await expect(page.locator('.mwm-panel')).toHaveCount(0);
  await expect(page.getByTestId('handlers')).toHaveText('none');
});

test('narrow screens: panel fits the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(`${BASE}/viewer`, { waitUntil: 'networkidle' });
  await menuItem(page, 'search').click();
  await expect(page.getByRole('tab', { name: 'برقم الطلب' })).toBeVisible();
  const box = await panel(page, 'search').boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
});
