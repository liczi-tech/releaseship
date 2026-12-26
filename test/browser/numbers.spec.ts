// The release workflow of an app between Test and Stage: a small tile, and on the way of a deployment. Task 22, part 1, seen from outside.
import { test as base, expect, type Locator, type Page } from '@playwright/test';

const test = base.extend<{ quiet: void }>({
  quiet: [async ({ page }, use) => {
    const said: string[] = [];
    page.on('console', (m) => said.push(`${m.type()}: ${m.text()}`));
    page.on('pageerror', (e) => said.push(`error: ${e.message}`));
    await use();
    expect(said).toEqual([]);
  }, { auto: true }],
});

const panel = (page: Page) => page.getByRole('complementary', { name: /^To deploy to/ });
const pick = (page: Page, name: string) => page.getByRole('checkbox', { name: new RegExp(`^Add ${name} [\\w.]+ to the list$`) });
const approve = (page: Page) => panel(page).getByRole('button', { name: /^Approve and deploy/ });
const line = (page: Page, id: string) => panel(page).locator(`ol [data-app="${id}"]`);
const card = (page: Page, name: string) => page.getByRole('list', { name: /^The way to/ }).getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
const releaseRow = (page: Page, title: string) => page.getByRole('row').filter({ hasText: title });
const failNext = (page: Page) => page.getByRole('checkbox', { name: 'Make the next deployment fail' }).check();
const live = (page: Page) => page.locator('#live');

test('the tile stands between Test and Stage. It gives the version on Test a number, beside its commit, and deploys nothing', async ({ page }) => {
  await page.goto('#/apps/storefront?to=stage');
  const names = page.getByRole('list', { name: /^The way to/ }).getByRole('heading');
  await expect(names).toHaveText(['Build', 'Dev', 'Test', 'Release', 'Stage', 'Production']);
  await expect(card(page, 'Release')).toContainText('No number yet');
  await page.getByRole('button', { name: 'Release Storefront e61a0c4' }).click();
  await expect(card(page, 'Release')).toContainText('Running…');
  await expect(live(page)).toContainText('The release of Storefront e61a0c4 is running');
  await expect(card(page, 'Release')).toContainText('v6.4.0Released');
  await expect(live(page)).toContainText('Storefront e61a0c4 is now v6.4.0');
  await expect(card(page, 'Release').getByRole('button')).toHaveCount(0);
  for (const env of ['Dev', 'Test']) await expect(card(page, env)).toContainText(/v6\.4\.0\s*e61a0c4/);
  await expect(card(page, 'Stage')).toContainText(/v6\.3\.1\s*9f31c2e/);
  const row = releaseRow(page, 'Choose a delivery for each item').getByRole('rowheader');
  for (const text of ['Released as v6.4.0', 'e61a0c4', 'Released, not on Stage yet']) await expect(row).toContainText(text);
});

test('a deployment to Stage starts the release on the way, and the next one to Production does not', async ({ page }) => {
  await page.goto('#/?to=stage');
  await pick(page, 'Storefront').check();
  await expect(line(page, 'storefront')).toContainText('Its release runs first in harbor-shop/shop and gives it a number');
  await approve(page).click();
  await expect(panel(page)).toContainText('Waits for its release');
  await expect(live(page)).toContainText('Storefront v6.4.0 runs on Stage');
  await page.goto('#/?to=prod');
  await pick(page, 'Storefront').check();
  await expect(line(page, 'storefront')).toContainText('v6.4.0');
  await expect(line(page, 'storefront')).not.toContainText('Its release runs first');
  await page.goto('#/?to=test');
  await pick(page, 'Checkout').check();
  await expect(line(page, 'checkout')).not.toContainText('Its release runs first');
});

test('a release that fails holds the deployment, says so, and can be tried again', async ({ page }) => {
  await page.goto('#/apps/storefront?to=stage');
  await failNext(page);
  await page.getByRole('row').getByRole('button', { name: 'Add to the list: Storefront e61a0c4' }).click();
  await page.getByRole('button', { name: 'Release Storefront e61a0c4' }).click();
  await approve(page).click();
  await expect(panel(page)).toContainText('Its release failed, so nothing was deployed.');
  await expect(card(page, 'Release')).toContainText('Failed');
  await expect(card(page, 'Stage')).toContainText('v6.3.1');
  await expect(page.getByRole('checkbox', { name: 'Make the next deployment fail' })).not.toBeChecked();
  await page.getByRole('button', { name: 'Release Storefront e61a0c4' }).click();
  await expect(card(page, 'Release')).toContainText('v6.4.0Released');
});

test('a version that fails on Stage keeps its number', async ({ page }) => {
  await page.goto('#/apps/storefront?to=stage');
  await failNext(page);
  await page.getByRole('row').getByRole('button', { name: 'Add to the list: Storefront e61a0c4' }).click();
  await approve(page).click();
  await expect(live(page)).toContainText('Storefront v6.4.0 failed on Stage');
  await expect(releaseRow(page, 'Choose a delivery for each item').getByRole('rowheader')).toContainText('Released as v6.4.0');
});

test('one code in two places: one release, and by hand in GitHub it is one step', async ({ page }) => {
  await page.goto('#/?to=stage');
  for (const name of ['Outlet', 'Storefront']) await pick(page, name).check();
  await panel(page).getByText('Do it in GitHub instead').click();
  await expect(panel(page).getByText('harbor-shop/shop, Actions, release.yml, Run workflow')).toHaveCount(1);
  await approve(page).click();
  await expect(panel(page).getByText('Runs on Stage')).toHaveCount(2);
  await page.goto('#/apps/outlet?to=stage');
  await expect(card(page, 'Release')).toContainText('v6.4.0');
});

test('a rollback can block the version for the other place too, and nothing is ticked beforehand', async ({ page }) => {
  await page.goto('#/apps/storefront?to=stage');
  await page.getByRole('button', { name: 'Roll back Storefront', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('v6.3.1 9f31c2e');
  const also = dialog.getByRole('checkbox', { name: 'Block it for Outlet too, which is the same code' });
  await expect(also).toHaveCount(0); // it belongs to "Block"
  await dialog.getByRole('checkbox', { name: /^Block v6\.3\.1/ }).check();
  await expect(also).not.toBeChecked();
  await also.check();
  await dialog.getByRole('button', { name: /^Roll back to v6\.3\.0/ }).click();
  await expect(live(page)).toContainText('Storefront v6.3.0 runs on Stage');
  await page.goto('#/apps/outlet'); // Production, where it does not run yet
  await expect(releaseRow(page, 'Update the base image')).toContainText('Blocked');
});

test('an app without a release goes to Production with its commit alone', async ({ page }) => {
  for (const [env, name] of [['test', 'Test'], ['stage', 'Stage'], ['prod', 'Production']] as const) {
    await page.goto(`#/apps/kafka?to=${env}`);
    await expect(card(page, 'Release')).toHaveCount(0);
    await page.getByRole('row').getByRole('button', { name: 'Add to the list: Kafka e09d13b' }).click();
    await expect(line(page, 'kafka')).not.toContainText('Its release runs first');
    await approve(page).click();
    await expect(live(page)).toContainText(`Kafka e09d13b runs on ${name}`);
    await expect(card(page, name)).toContainText('e09d13b');
  }
});

test('no tile where there is no release: the website is released by its tag, and what waits on Dev is not offered', async ({ page }) => {
  await page.goto('#/apps/website');
  await expect(page.getByRole('list', { name: /^The way to/ })).toBeVisible();
  await expect(card(page, 'Release')).toHaveCount(0);
  await page.goto('#/apps/checkout?to=stage');
  await expect(card(page, 'Release')).toContainText('v2.8.1Released'); // of Test, and not e61a0c4 of Dev
  await expect(card(page, 'Release').getByRole('button')).toHaveCount(0);
});

test('with the keyboard alone: the button of the tile', async ({ page }) => {
  await page.goto('#/apps/storefront?to=stage');
  const goal = page.getByRole('button', { name: 'Release Storefront e61a0c4' });
  await expect(goal).toBeVisible();
  const isAt = (at: Locator) => at.evaluate((el) => el === document.activeElement);
  for (let i = 0; i < 60 && !(await isAt(goal)); i += 1) await page.keyboard.press('Tab');
  await expect(goal).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(live(page)).toContainText('Storefront e61a0c4 is now v6.4.0');
});

for (const [width, app] of [[360, 'storefront'], [700, 'storefront'], [960, 'storefront'], [1280, 'storefront'], [1280, 'reports'], [360, 'reports']] as const) {
  test(`every card holds what is in it: ${app} at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`#/apps/${app}`);
    const way = page.getByRole('list', { name: /^The way to/ });
    await expect(way).toBeVisible();
    const out = () => way.locator('.stage').evaluateAll((all) => all.flatMap((el) => { const at = el.getBoundingClientRect(); return [...el.querySelectorAll('h2, .version, code, .sub, button, label')].flatMap((x) => { const range = document.createRange(); range.selectNodeContents(x); const own = range.getBoundingClientRect(); return own.width && (own.right > at.right - 3 || own.left < at.left + 3) ? [`${x.textContent}: ${own.right - at.right}`] : []; }); }));
    expect(await out()).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await card(page, 'Release').getByRole('button').click();
    await expect(card(page, 'Release')).toContainText('Released');
    expect(await out(), 'with the number').toEqual([]);
  });
}
