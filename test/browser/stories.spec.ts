// The stories of the demo, each played to its end with the links of the card and the buttons of the board, at the normal speed (docs/tasks/19-demo.md).
import { test as base, expect, type Page } from '@playwright/test';

const test = base.extend<{ quiet: void }>({
  quiet: [async ({ page }, use) => {
    const said: string[] = [];
    page.on('console', (m) => said.push(`${m.type()}: ${m.text()}`));
    page.on('pageerror', (e) => said.push(`error: ${e.message}`));
    await use();
    expect(said).toEqual([]);
  }, { auto: true }],
});

const card = (page: Page) => page.getByRole('region', { name: 'Try it' });
const story = (page: Page, title: string) => card(page).getByRole('group').filter({ hasText: title });
const steps = (page: Page) => card(page).getByRole('listitem');
const done = (page: Page) => card(page).getByRole('listitem').getByRole('img', { name: 'Done' });
const pick = (page: Page, name: string) => page.getByRole('checkbox', { name: new RegExp(`^Add ${name} [\\w.]+ to the list$`) });
const panel = (page: Page) => page.getByRole('complementary', { name: /^To deploy to/ });
const approve = (page: Page) => panel(page).getByRole('button', { name: /^Approve and deploy/ }).click();
const open = async (page: Page, title: string) => { await page.goto('#/'); if (!title.startsWith('From')) await card(page).getByText(title, { exact: true }).click(); };
/** Follows the step to its environment, and deploys there what is ready of these apps. */
async function deploy(page: Page, n: number, apps: string[], order = false) {
  await steps(page).nth(n - 1).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  for (const name of apps) await pick(page, name).check();
  if (order) await panel(page).getByRole('button', { name: 'In this order' }).click();
  await approve(page);
}
const finished = async (page: Page, title: string, since: number) => {
  await expect(story(page, title).locator('summary')).toContainText('Finished', { timeout: 20_000 });
  const took = Math.round((Date.now() - since) / 1000);
  console.log(`${title}: ${took} s`);
  expect(took).toBeLessThan(60);
};

test('the first story: from a commit to production', { tag: '@main' }, async ({ page }) => {
  await open(page, 'From a commit to production');
  const since = Date.now();
  await expect(steps(page)).toHaveCount(4); // it is open from the beginning
  await steps(page).nth(0).getByRole('button', { name: 'New commit in Payments' }).click();
  await expect(done(page)).toHaveCount(1);
  await expect(page.locator('#live')).toContainText('Step done: Make a commit in Payments.');
  await deploy(page, 2, ['Payments']);
  await expect(done(page)).toHaveCount(2, { timeout: 20_000 });
  await deploy(page, 3, ['Payments']);
  await expect(done(page)).toHaveCount(3, { timeout: 20_000 });
  await expect(card(page)).toContainText('The version from Test is v5.2.0 now, and nothing was built again.');
  await deploy(page, 4, ['Payments']);
  await finished(page, 'From a commit to production', since);
});

test('a configuration change that breaks', async ({ page }) => {
  const title = 'A configuration change that breaks';
  await open(page, title);
  const since = Date.now();
  await steps(page).nth(0).getByRole('link', { name: 'Go to Stage' }).click();
  await pick(page, 'Proxy').check();
  await expect(panel(page)).toContainText('Configuration only');
  await approve(page);
  await expect(panel(page)).toContainText('/pay leads to payments-v2, which does not exist', { timeout: 20_000 });
  await steps(page).nth(1).getByRole('link', { name: 'Proxy on Stage' }).click();
  await expect(card(page)).toContainText('step 2 of 6'); // on the page of the app stands only what is next
  await panel(page).getByRole('button', { name: /^Put back/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Configuration only');
  await dialog.getByRole('checkbox', { name: /^Block v3\.2\.0/ }).check();
  await dialog.getByRole('button', { name: 'Roll back to v3.1.0' }).click();
  await expect(card(page)).toContainText('step 4 of 6', { timeout: 20_000 });
  await card(page).getByRole('button', { name: 'New commit in Proxy' }).click();
  await expect(card(page)).toContainText('step 5 of 6');
  await card(page).getByRole('link', { name: 'Go to Test' }).click();
  await deploy(page, 5, ['Proxy']);
  await expect(done(page)).toHaveCount(5, { timeout: 20_000 });
  await deploy(page, 6, ['Proxy']);
  await finished(page, title, since);
  await expect(card(page)).toContainText('Stage has the fix as v3.2.1. The number v3.2.0 stays used.');
});

test('first the topic, then the service. Side by side the service fails, and says why', async ({ page }) => {
  const title = 'First the topic, then the service';
  await open(page, title);
  const since = Date.now();
  await deploy(page, 1, ['Kafka', 'Checkout']);
  await expect(panel(page)).toContainText('the topic order-refunds does not exist', { timeout: 20_000 });
  await expect(done(page)).toHaveCount(1);
  await page.reload();
  await card(page).getByText(title, { exact: true }).click();
  // The list has them by name, so the topic has to move up first.
  for (const name of ['Kafka', 'Checkout']) await pick(page, name).check();
  if (await panel(page).locator('[data-app]').first().getAttribute('data-app') !== 'kafka') await panel(page).getByRole('button', { name: 'Move Kafka up' }).click();
  await panel(page).getByRole('button', { name: 'In this order' }).click();
  await approve(page);
  await finished(page, title, since);
});

test('a migration that stays', async ({ page }) => {
  const title = 'A migration that stays';
  await open(page, title);
  const since = Date.now();
  await deploy(page, 1, ['Postgres']);
  await expect(done(page)).toHaveCount(1, { timeout: 20_000 });
  await steps(page).nth(1).getByRole('link', { name: 'Postgres on Production' }).click();
  await page.getByRole('button', { name: 'Roll back Postgres to v1.4.0' }).click();
  await expect(page.getByRole('dialog')).toContainText('The migration from v1.5.0 is not undone');
  await page.getByRole('dialog').getByRole('button', { name: 'Roll back to v1.4.0' }).click();
  await expect(card(page)).toContainText('You finished this one.', { timeout: 20_000 });
  await card(page).getByRole('link', { name: 'Try another one' }).click();
  await finished(page, title, since);
});

test('stopped before it spreads', async ({ page }) => {
  const title = 'Stopped before it spreads';
  await open(page, title);
  const since = Date.now();
  await steps(page).nth(1).getByRole('link', { name: 'Go to Test' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Search' })).toContainText('is not healthy on Dev');
  await expect(pick(page, 'Search')).toHaveCount(0);
  await steps(page).nth(0).getByRole('button', { name: 'New commit in Search' }).click();
  await deploy(page, 2, ['Search']);
  await finished(page, title, since);
});

test('without the card: a commit from the side bar gives the same tick, for the app that was chosen', async ({ page }) => {
  await page.goto('#/deployments');
  await expect(card(page)).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Where the new commit goes' }).selectOption('Payments');
  await page.getByRole('button', { name: 'New commit', exact: true }).click();
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(done(page)).toHaveCount(1);
  await expect(page.getByRole('row').filter({ hasText: 'Payments' })).toContainText('2d9e7b4');
  const apps = await page.getByRole('combobox', { name: 'Where the new commit goes' }).getByRole('option').allInnerTexts();
  expect(apps).not.toContain('Reports'); // no pipeline deploys it
  expect(apps).not.toContain('Website');
});

test('with the keyboard: a story opens and closes, one at a time, and the focus goes on to the next step', async ({ page }) => {
  await page.goto('#/');
  const summary = (title: string) => story(page, title).locator('summary');
  await summary('A migration that stays').focus();
  await page.keyboard.press('Enter');
  await expect(card(page).locator('details[open]')).toHaveCount(1);
  await expect(card(page)).toContainText('It brings a table for refunds.');
  await page.keyboard.press('Enter');
  await expect(card(page).locator('details[open]')).toHaveCount(0);
  await summary('From a commit to production').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(steps(page).nth(0).getByRole('button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(steps(page).nth(1).getByRole('link', { name: 'Go to Test' })).toBeFocused();
});

test('"Hide" until the page is loaded again, and "Start again" begins from the start', async ({ page }) => {
  await page.goto('#/');
  await steps(page).nth(0).getByRole('button').click();
  await expect(done(page)).toHaveCount(1);
  await card(page).getByRole('button', { name: 'Start again' }).click();
  await expect(steps(page)).toHaveCount(4);
  await expect(done(page)).toHaveCount(0);
  await card(page).getByRole('button', { name: 'Hide' }).click();
  await expect(card(page)).toHaveCount(0);
  await page.getByRole('navigation').getByRole('link', { name: /^Payments/ }).click();
  await expect(card(page)).toHaveCount(0);
  await page.reload();
  await expect(card(page)).toHaveCount(1);
});

test('every story fits: the head of the matrix is on the screen at 1280 × 800, and nothing sticks out at 360', async ({ page }) => {
  for (const [width, height] of [[1280, 800], [360, 740]] as const) for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height });
    await page.goto('about:blank');
    await page.goto('#/?to=stage');
    for (const title of ['From a commit to production', 'A configuration change that breaks', 'First the topic, then the service', 'A migration that stays', 'Stopped before it spreads']) {
      if (!title.startsWith('From')) await card(page).getByText(title, { exact: true }).click();
      await expect(steps(page).first()).toBeVisible();
      const out = await card(page).evaluate((el) => { const { right } = el.getBoundingClientRect(); return [...el.querySelectorAll('span, a, button, p')].filter((x) => x.getBoundingClientRect().right > right).map((x) => x.textContent); });
      expect(out, `${title} at ${width}`).toEqual([]);
      if (width === 1280) expect(await page.locator('.matrix thead').evaluate((el) => el.getBoundingClientRect().bottom), title).toBeLessThanOrEqual(height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});
