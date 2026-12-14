import { test, expect, menuItem, dockItem, panel } from './helpers.mjs';

// Watches the example's real timers: the 250 ms feed interval and the 1.5 s "slow" search.
// Other timers can exist, e.g. from scripts that antivirus software injects into pages.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const track = (start, stop, delayed, once) => {
      const live = new Set();
      window[start] = ((native) => (handler, delay, ...args) => {
        const id = native(
          once
            ? () => {
                live.delete(id);
                handler(...args);
              }
            : handler,
          delay,
        );
        if (delay === delayed) live.add(id);
        return id;
      })(window[start].bind(window));
      window[stop] = ((native) => (id) => {
        live.delete(id);
        native(id);
      })(window[stop].bind(window));
      return () => live.size;
    };
    window.liveFeeds = track('setInterval', 'clearInterval', 250, false);
    window.slowSearches = track('setTimeout', 'clearTimeout', 1500, true);
  });
  await page.goto('http://localhost:4175');
});

const feeds = (page) => page.evaluate(() => window.liveFeeds());
const slowSearches = (page) => page.evaluate(() => window.slowSearches());
const openPanels = (scope) => scope.locator('.mwm-panel:visible');

test('one widget is open at a time, and each releases what it owns', async ({ page }) => {
  await menuItem(page, 'activity').click();
  expect(await feeds(page)).toBe(1);

  await menuItem(page, 'search').click(); // the exclusive policy minimizes Activity
  await expect(openPanels(page)).toHaveCount(1);
  await expect(panel(page, 'search')).toBeVisible();
  await expect(dockItem(page, 'activity')).toBeVisible();
  expect(await feeds(page)).toBe(1);

  await dockItem(page, 'activity').click(); // restoring respects the policy
  await expect(openPanels(page)).toHaveCount(1);
  await expect(panel(page, 'activity')).toBeVisible();
  await expect(dockItem(page, 'search')).toBeVisible();

  await panel(page, 'activity').getByRole('button', { name: 'Minimize' }).click();
  await expect(openPanels(page)).toHaveCount(0);
  expect(await feeds(page)).toBe(1); // session-owned: kept while minimized

  await dockItem(page, 'activity').click();
  await panel(page, 'activity').getByRole('button', { name: 'Close' }).click();
  await expect(panel(page, 'activity')).toHaveCount(0);
  await expect(dockItem(page, 'activity')).toHaveCount(0);
  expect(await feeds(page)).toBe(0);
});

test('the inspector listens only while active', async ({ page }) => {
  const observed = panel(page, 'inspector').getByText(/^Pointer presses observed:/);
  const heading = page.getByRole('heading', { name: 'Interactive Workspace' });

  await menuItem(page, 'inspector').click();
  await expect(observed).toHaveText('Pointer presses observed: 0');
  await heading.click();
  await expect(observed).toHaveText('Pointer presses observed: 1');

  await panel(page, 'inspector').getByRole('button', { name: 'Minimize' }).click(); // counted: still active
  await heading.click();
  await heading.click();
  await dockItem(page, 'inspector').click(); // not counted: pressed while minimized
  await expect(observed).toHaveText('Pointer presses observed: 2');
  await heading.click();
  await expect(observed).toHaveText('Pointer presses observed: 3');

  await panel(page, 'inspector').getByRole('button', { name: 'Close' }).click();
  await menuItem(page, 'inspector').click();
  await expect(observed).toHaveText('Pointer presses observed: 0');
});

test('a newer search or a close cancels the previous one', async ({ page }) => {
  await menuItem(page, 'search').click();
  const input = page.getByLabel('Keyword');
  const submit = panel(page, 'search').getByRole('button', { name: 'Search', exact: true });
  const result = page.getByTestId('result');

  await input.fill('slow-1');
  await submit.click();
  await expect(panel(page, 'search')).toContainText('Searching…');
  expect(await slowSearches(page)).toBe(1);
  await input.fill('202');
  await submit.click();
  expect(await slowSearches(page)).toBe(0);
  await expect(result).toHaveText('Result for 202');
  await page.waitForTimeout(1700); // past the slow search's deadline
  await expect(result).toHaveText('Result for 202');

  await panel(page, 'search').getByRole('button', { name: 'Minimize' }).click();
  await dockItem(page, 'search').click();
  await expect(input).toHaveValue('202');

  await input.fill('slow-2');
  await submit.click();
  await panel(page, 'search').getByRole('button', { name: 'Close' }).click();
  expect(await slowSearches(page)).toBe(0);
  await menuItem(page, 'search').click();
  await expect(input).toHaveValue('');
  await expect(result).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveText('');
});

test('each workspace has its own manager', async ({ page }) => {
  await page.goto('http://localhost:4175/?workspaces=2');
  const first = page.locator('app-workspace').nth(0);
  const second = page.locator('app-workspace').nth(1);

  await menuItem(first, 'activity').click();
  await menuItem(second, 'activity').click();
  expect(await feeds(page)).toBe(2);

  await menuItem(second, 'search').click(); // exclusive within its own workspace only
  await expect(panel(first, 'activity')).toBeVisible();
  await expect(openPanels(second)).toHaveCount(1);

  await dockItem(second, 'activity').click();
  await panel(second, 'activity').getByRole('button', { name: 'Close' }).click();
  expect(await feeds(page)).toBe(1);
  await expect(panel(first, 'activity')).toBeVisible();
});

test('a search result reaches the inspector as its payload', async ({ page }) => {
  const selected = page.getByTestId('selected');
  await menuItem(page, 'search').click();
  await page.getByLabel('Keyword').fill('alpha');
  await page.getByLabel('Keyword').press('Enter');
  await page.getByRole('button', { name: 'Open in Inspector' }).click();

  await expect(selected).toHaveText('Result for alpha (item-alpha)');
  await expect(openPanels(page)).toHaveCount(1); // exclusive: Search moved to the dock
  await expect(dockItem(page, 'search')).toBeVisible();

  await panel(page, 'inspector').getByRole('button', { name: 'Minimize' }).click();
  await menuItem(page, 'inspector').click(); // opening without a payload keeps the current one
  await expect(selected).toHaveText('Result for alpha (item-alpha)');

  await dockItem(page, 'search').click();
  await page.getByLabel('Keyword').fill('beta');
  await page.getByLabel('Keyword').press('Enter');
  await expect(page.getByTestId('result')).toHaveText('Result for beta');
  await page.getByRole('button', { name: 'Open in Inspector' }).click();
  await expect(selected).toHaveText('Result for beta (item-beta)'); // a newer payload replaces it

  await panel(page, 'inspector').getByRole('button', { name: 'Close' }).click();
  await menuItem(page, 'inspector').click();
  await expect(panel(page, 'inspector')).toContainText('Nothing selected yet.');
});
