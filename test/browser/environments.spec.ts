// The demo releases to three of its four environments. What a click changes has to be the environment that the screen names.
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

const main = (page: Page) => page.getByRole('main');
const appLink = (within: Page | Locator, name: string) => within.getByRole('link', { name, exact: true });
const appRow = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
const releaseRow = (page: Page, version: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(`^(Released as v)?${version.replaceAll('.', '\\.')} `) }) });
/** What an app has on each environment, in the matrix. */
const versions = (page: Page, name: string) => appRow(page, name).locator('td[data-label] .top').allInnerTexts();
const panel = (page: Page) => page.getByRole('complementary', { name: /^To deploy to/ });
const pick = (page: Page, name: string) => page.getByRole('checkbox', { name: new RegExp(`^Add ${name} [\\w.]+ to the list$`) });
const approve = (page: Page) => panel(page).getByRole('button', { name: /^Approve and deploy/ });
/** The line of one app in what was approved, for one environment. */
const approved = (page: Page, name: string, env: string) => panel(page).getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) }).filter({ hasText: `on ${env}` });
const choice = (page: Page, name: string) => page.getByRole('group', { name: 'Deploy to' }).getByRole('radio', { name, exact: true });
/** A person clicks on what stands around the radio button. The address changes first, and then the page. */
const choose = async (page: Page, name: string) => { await choice(page, name).locator('..').click(); await expect(choice(page, name)).toBeChecked(); };
const chosen = (page: Page) => page.getByRole('group', { name: 'Deploy to' }).getByRole('radio', { checked: true });
const order = (page: Page) => panel(page).locator('[data-app]').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.app));
const failNext = (page: Page) => page.getByRole('checkbox', { name: 'Make the next deployment fail' }).check();

test('one app goes to Test, then Stage, then Production, and after each step only that environment has changed', async ({ page }) => {
  await page.goto('#/');
  await page.getByRole('combobox', { name: 'Order of the apps' }).selectOption('status');
  await expect.poll(() => versions(page, 'Catalog')).toEqual(['4c1e8b7', 'v1.14.1', 'v1.14.1', 'v1.13.0']);
  const others = () => Promise.all(['Checkout', 'Storefront', 'Search'].map((name) => versions(page, name)));
  const before = await others();
  for (const [env, now] of [
    ['Test', ['4c1e8b7', '4c1e8b7', 'v1.14.1', 'v1.13.0']], // without a number
    ['Stage', ['v1.15.0', 'v1.15.0', 'v1.15.0', 'v1.13.0']], // the same image has it everywhere
    ['Production', ['v1.15.0', 'v1.15.0', 'v1.15.0', 'v1.15.0']],
  ] as const) {
    await choose(page, env);
    await expect(page.getByRole('columnheader', { name: env, exact: true })).toHaveText(new RegExp(`^${env}Deploy here`));
    await expect(page.getByRole('columnheader', { name: `Waiting for ${env}` })).toBeVisible();
    await expect(page.getByRole('rowheader', { name: new RegExp(`^Ready for ${env}`) })).toBeVisible();
    await pick(page, 'Catalog').check();
    await expect(panel(page).getByRole('heading', { name: `To deploy to ${env}` })).toBeVisible();
    await expect(approve(page)).toHaveText(`Approve and deploy 1 app to ${env}`);
    await approve(page).click();
    await expect(approved(page, 'Catalog', env)).toContainText(`Runs on ${env}`);
    expect(await versions(page, 'Catalog')).toEqual(now);
    expect(await others()).toEqual(before);
  }
});

test('each environment has a list and an order of its own, and choosing another one loses nothing', async ({ page }) => {
  await page.goto('#/?to=stage');
  await pick(page, 'Checkout').check();
  await pick(page, 'Storefront').check();
  await panel(page).getByRole('button', { name: 'Move Storefront up' }).click();
  await choose(page, 'Production');
  await expect(panel(page)).toContainText('Nothing goes to Production before that.');
  await expect(pick(page, 'Checkout')).not.toBeChecked();
  await pick(page, 'Checkout').check();
  await pick(page, 'Catalog').check();
  await expect(panel(page).getByRole('button', { name: 'All at once' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel(page)).toContainText('v2.8.1');
  await choose(page, 'Stage');
  await expect.poll(() => order(page)).toEqual(['storefront', 'checkout']);
  await expect(panel(page).getByRole('button', { name: 'In this order' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel(page)).toContainText('e61a0c4');
  await approve(page).click();
  await choose(page, 'Production');
  await expect.poll(() => order(page)).toEqual(['checkout', 'catalog']);
  await expect(approve(page)).toHaveText('Approve and deploy 2 apps to Production');
});

test('a run to Stage that stops while Production is on the screen gives the rest back to the list of Stage', async ({ page }) => {
  await page.goto('#/?to=stage');
  await pick(page, 'Checkout').check();
  await pick(page, 'Storefront').check();
  await panel(page).getByRole('button', { name: 'In this order' }).click();
  await failNext(page);
  await approve(page).click();
  await choose(page, 'Production');
  await pick(page, 'Catalog').check();
  // The run is in the column of Stage, and the app waits for Production as before.
  await expect(appRow(page, 'Checkout').locator('td[data-label="Stage"]').getByRole('img', { name: /^Part / })).toBeVisible();
  await expect(appRow(page, 'Checkout').locator('td[data-label="Production"]')).toContainText('v2.6.0');
  await expect(pick(page, 'Checkout')).toBeEnabled();
  await expect(approved(page, 'Checkout', 'Stage')).toContainText('Failed. v2.8.1 still runs.');
  await expect(page.locator('#live')).toContainText('Checkout v2.9.0 failed on Stage');
  await expect(panel(page)).toContainText('1 app after it did not start and is back in the list for Stage.');
  expect(await order(page)).toEqual(['catalog']);
  // The button beside the line of that run is for that environment too.
  await panel(page).getByRole('button', { name: 'Put back… Checkout on Stage' }).click();
  await page.getByRole('dialog', { name: 'Roll back Checkout on Stage' }).getByRole('button', { name: 'Cancel' }).click();
  await choose(page, 'Stage');
  await expect.poll(() => order(page)).toEqual(['storefront']);
});

test('one app in two runs to two environments: each has its bar, and only its own environment is busy', async ({ page }) => {
  await page.goto('#/?to=stage');
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(pick(page, 'Checkout')).toHaveCount(0);
  await choose(page, 'Production');
  await pick(page, 'Checkout').check();
  await approve(page).click();
  for (const env of ['Stage', 'Production']) await expect(appRow(page, 'Checkout').locator(`td[data-label="${env}"]`).getByRole('img', { name: /^Part / })).toBeVisible();
  await expect(appRow(page, 'Checkout').locator('td[data-label="Test"]').getByRole('img', { name: /^Part / })).toHaveCount(0);
  await expect(approved(page, 'Checkout', 'Stage')).toContainText('Runs on Stage');
  await expect(approved(page, 'Checkout', 'Production')).toContainText('Runs on Production');
  await expect.poll(() => versions(page, 'Checkout')).toEqual(['v2.9.0', 'v2.9.0', 'v2.9.0', 'v2.8.1']);
});

test('a rollback on Stage with a block: the dialog names Stage, and Production refuses the version', async ({ page }) => {
  await page.goto('#/apps/checkout?to=stage');
  await page.getByRole('button', { name: 'Roll back Checkout to v2.8.0' }).click();
  const dialog = page.getByRole('dialog', { name: 'Roll back Checkout on Stage' });
  await expect(dialog).toContainText('Stage nowv2.8.1');
  await expect(dialog).toContainText('Only Checkout on Stage changes.');
  await expect(dialog.getByRole('checkbox', { name: 'Block v2.8.1 for every environment, so nobody deploys it again by accident' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Roll back to v2.8.0' }).click();
  await expect(page.locator('#live')).toContainText('Checkout v2.8.0 runs on Stage');
  await expect(releaseRow(page, '2.8.1')).toContainText('Blocked');
  await choose(page, 'Production');
  await expect(releaseRow(page, '2.8.1')).toContainText('Blocked');
  await expect(releaseRow(page, '2.6.0')).toContainText('Running now');
  await expect(page.getByRole('button', { name: 'Add to the list: Checkout v2.8.1' })).toHaveCount(0);
  await expect(releaseRow(page, '2.8.0').getByRole('button', { name: 'Add to the list: Checkout v2.8.0' })).toBeEnabled();
});

test('a dialog stays with its environment while the choice changes behind it', async ({ page }) => {
  await page.goto('#/apps/checkout');
  await choose(page, 'Stage');
  await page.getByRole('button', { name: 'Roll back Checkout to v2.7.0' }).click();
  const dialog = page.getByRole('dialog');
  await page.goBack();
  await expect(chosen(page)).toHaveAccessibleName('Production');
  await expect(dialog).toHaveAccessibleName('Roll back Checkout on Stage');
  await expect(dialog).toContainText('Stage nowv2.8.1');
  await dialog.getByRole('button', { name: 'Roll back to v2.7.0' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#live')).toContainText('Checkout v2.7.0 runs on Stage');
  await expect(releaseRow(page, '2.6.0')).toContainText('Running now'); // Production
  await choose(page, 'Stage');
  await expect(releaseRow(page, '2.7.0')).toContainText('Running now');
});

test('the address: every link keeps the choice, Back undoes it, and one that cannot be released to is the last', async ({ page }) => {
  await page.goto('#/');
  await expect(chosen(page)).toHaveAccessibleName('Production');
  await choose(page, 'Stage');
  await expect(page).toHaveURL(/#\/\?to=stage$/);
  await expect(choice(page, 'Stage')).toBeFocused();
  await pick(page, 'Checkout').check();
  const links = await page.locator('a[href^="#"]:not(.skip)').evaluateAll((all) => all.map((a) => a.getAttribute('href')!));
  expect(links.length).toBeGreaterThan(20);
  expect(links.filter((href) => !href.endsWith('?to=stage'))).toEqual([]);
  await appLink(appRow(page, 'Checkout'), 'Checkout').click();
  await expect(page).toHaveURL(/#\/apps\/checkout\?to=stage$/);
  await expect(chosen(page)).toHaveAccessibleName('Stage');
  await choose(page, 'Test');
  await expect(choice(page, 'Test')).toBeFocused();
  await expect(page.getByRole('columnheader')).toHaveText(['Release', 'Dev', 'Test']);
  await page.goBack();
  await expect(chosen(page)).toHaveAccessibleName('Stage');
  await expect(page.getByRole('columnheader')).toHaveText(['Release', 'Test', 'Stage']);
  await page.getByRole('link', { name: 'Deployments' }).click();
  await expect(main(page)).toContainText('What went to Stage, and who sent it');
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Checkout v2.8.1' })).toContainText('Running now');
  await choose(page, 'Production');
  await expect(page).toHaveURL(/#\/deployments$/);
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Checkout v2.6.0' })).toContainText('Running now');
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Checkout v2.8.1' })).toHaveCount(0);
  for (const wrong of ['dev', 'nowhere', '', '%', 'STAGE']) {
    await page.goto('about:blank');
    await page.goto(`#/apps/checkout?to=${wrong}`);
    await expect(chosen(page), wrong).toHaveAccessibleName('Production');
    await expect(page.getByRole('columnheader').last(), wrong).toHaveText('Production');
  }
});

test('the way of an app: the pipeline, then what waits for a person before each environment', async ({ page }) => {
  await page.goto('#/apps/checkout?to=stage');
  const way = page.getByRole('list', { name: 'The way to Production' });
  await expect(way.getByRole('listitem')).toHaveText(['Builde61a0c4No number yet', 'Automatic', /^Deve61a0c4/, 'Manual', /^Teste61a0c4/, 'Releasee61a0c4No number yetRelease', 'Manual, 1 waiting', /^Stagev2\.8\.1.*Roll back…Deploy here$/, 'Manual, 4 waiting', /^Productionv2\.6\.0.*Deploy here$/]);
  const boxes = async () => (await Promise.all((await way.locator('.stage').all()).map((s) => s.boundingBox()))).map((b) => b!);
  const wide = await boxes();
  expect(new Set(wide.map((b) => Math.round(b.y))).size, 'one row at 1280 px').toBe(1);
  await page.setViewportSize({ width: 360, height: 740 });
  const narrow = await boxes();
  expect(new Set(narrow.map((b) => Math.round(b.x))).size, 'below each other at 360 px').toBe(1);
  expect(narrow.map((b) => b.y)).toEqual(narrow.map((b) => b.y).sort((a, b) => a - b));
  await page.goto('#/apps/website?to=stage');
  await expect(releaseRow(page, '2.8.0').getByRole('button')).toHaveCount(0);
  await page.goto('#/?to=stage');
  await page.getByRole('combobox', { name: 'Order of the apps' }).selectOption('status');
  await expect(appRow(page, 'Website')).toContainText('Deployed to Stage by the pipeline');
  await expect(page.getByRole('rowheader', { name: /^Not released from this board/ })).toBeVisible();
});

test('no version and no bar is wider than its cell, and the page does not scroll sideways', async ({ page }) => {
  for (const width of [1280, 1100, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('about:blank');
    await page.goto('#/?to=stage');
    /** What sticks out of its cell, or into the padding at its end. */
    const out = () => page.locator('.matrix td[data-label]').evaluateAll((cells) => cells.flatMap((cell) => {
      const end = cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).paddingRight);
      return [...cell.querySelectorAll('.top, .sub, .progress')].flatMap((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const right = Math.max(range.getBoundingClientRect().right, el.classList.contains('progress') ? el.getBoundingClientRect().right : 0);
        return right > end + .5 ? [`${el.textContent || 'the bar'} by ${right - end}`] : [];
      });
    }));
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    for (const env of ['Test', 'Stage', 'Production']) {
      await choose(page, env);
      expect(await out(), `${env} at ${width} px`).toEqual([]);
      expect(await sideways(), `${env} at ${width} px`).toBeLessThanOrEqual(0);
    }
    await choose(page, 'Stage');
    await pick(page, 'Checkout').check();
    if (width <= 1260) await panel(page).getByRole('button', { name: 'Review' }).click();
    await approve(page).click();
    await expect(page.locator('.matrix .progress')).toBeVisible();
    expect(await out(), `with a run at ${width} px`).toEqual([]);
    await expect(page.locator('.matrix .progress')).toHaveCount(0);
    for (const path of ['#/apps/checkout?to=stage', '#/deployments?to=stage']) {
      await page.goto(path);
      await expect(chosen(page)).toHaveAccessibleName('Stage');
      expect(await sideways(), `${path} at ${width} px`).toBeLessThanOrEqual(0);
    }
  }
});

test('with the keyboard alone: choose Stage, tick an app, approve. The screen reader hears Stage', async ({ page }) => {
  await page.goto('#/');
  await expect(page.getByRole('table')).toBeVisible();
  const tabTo = async (goal: Locator) => {
    for (let i = 0; i < 80 && !(await goal.evaluate((el) => el === document.activeElement).catch(() => false)); i += 1) await page.keyboard.press('Tab');
    await expect(goal).toBeFocused();
  };
  await tabTo(choice(page, 'Production')); // one stop for all of them, and the arrow keys choose
  await page.keyboard.press('ArrowLeft');
  await expect(choice(page, 'Stage')).toBeChecked();
  await expect(choice(page, 'Stage')).toBeFocused();
  await tabTo(pick(page, 'Checkout'));
  await page.keyboard.press('Space');
  await expect(page.locator('#live')).toHaveText('Checkout e61a0c4 added to the list for Stage');
  await tabTo(approve(page));
  await page.keyboard.press('Enter');
  await expect(page.locator('#live')).toContainText('Deploying Checkout e61a0c4 on Stage: Waits for its release');
  await expect(page.locator('#live')).toContainText('Checkout v2.9.0 runs on Stage');
});

test('by hand in GitHub: the workflow is told the environment', async ({ page }) => {
  await page.goto('#/?to=stage');
  await pick(page, 'Checkout').check();
  await panel(page).getByText('Do it in GitHub instead').click();
  await expect(panel(page)).toContainText('harbor-shop/shop, Actions, release.yml, Run workflowe61a0c4as the commit, for the app checkout. This is the releaseharbor-shop/infra, Actions, promote.yml, Run workflowcheckout@e61a0c4with the environment stage');
});

test('an app that is not on the chosen environment is not a choice on Deployments, and comes back with the other one', async ({ page }) => {
  await page.goto('#/deployments');
  await page.getByRole('combobox', { name: 'App' }).selectOption('Reports');
  await choose(page, 'Stage');
  await expect(page.getByRole('combobox', { name: 'App' })).toHaveValue('');
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Checkout v2.8.1' })).toBeVisible();
  await choose(page, 'Production');
  await expect(page.getByRole('combobox', { name: 'App' })).toHaveValue('reports');
});
