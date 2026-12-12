import { test as base, expect } from '@playwright/test';

/** Fails any test that logs a console error or warning, or throws in the page. */
export const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    await use(page);
    expect(problems, 'browser console').toEqual([]);
  },
});
export { expect };

export const menuItem = (page, id) => page.locator(`.mwm-menu-item[data-mwm-id="${id}"]`);
export const dockItem = (page, id) => page.locator(`.mwm-dock-item[data-mwm-id="${id}"]`);
export const panel = (page, id) => page.locator(`.mwm-panel[data-mwm-widget="${id}"]`);

export const width = async (locator) => Math.round((await locator.boundingBox()).width);

/** Drags a panel's resize handle horizontally by `dx` pixels. */
export async function dragResize(page, id, dx) {
  const box = await panel(page, id).getByRole('separator').boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 5 });
  await page.mouse.up();
}
